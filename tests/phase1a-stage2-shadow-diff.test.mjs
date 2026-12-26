// Stage 2 shadow diff: coordinator L37 RPC contract, v1 vs v2, offline local PostgreSQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const externalCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => { externalCalls.push(String(input)); throw new Error("EXTERNAL_NETWORK_FORBIDDEN_IN_TEST"); };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB = "phase1a_stage2_shadow_test";

export function selectCapabilityRpc(version) {
  return String(version ?? "").trim().toLowerCase() === "v2"
    ? "darkstar_normalize_compute_capability_v2"
    : "darkstar_normalize_compute_capability";
}

function psql(db, args, input) {
  return execFileSync("sudo", ["-n", "-u", "postgres", "psql", "-X", "-v", "ON_ERROR_STOP=1", "-d", db, ...args], {
    encoding: "utf8",
    input,
  });
}

function q(sql) {
  return psql(DB, ["-At", "-c", sql]).trim();
}

function lit(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

const ANDROID_UA = "Mozilla/5.0 (Linux; Android 8.1.0; Tablet Build/O11019) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/66.0 Mobile Safari/537.36 MicroMessenger/7.0";

function setup() {
  execFileSync("sudo", ["-n", "-u", "postgres", "dropdb", "--if-exists", DB]);
  execFileSync("sudo", ["-n", "-u", "postgres", "createdb", DB]);
  psql(DB, [], `
    create table public.compute_mesh_nodes (
      id uuid primary key default gen_random_uuid(),
      node_id text not null unique,
      status text not null default 'READY',
      available boolean not null default false,
      last_seen timestamptz,
      gpu jsonb,
      capability jsonb not null default '{}'::jsonb
    );
  `);
  const v1 = execFileSync("git", ["show", "origin/main:supabase/migrations/20261007_darkstar_compute_capability_v1.sql"], { cwd: root, encoding: "utf8" });
  psql(DB, [], v1);
  psql(DB, ["-f", path.join(root, "modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft.sql")]);
  psql(DB, ["-f", path.join(root, "modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql")]);
}

function teardown() {
  execFileSync("sudo", ["-n", "-u", "postgres", "dropdb", "--if-exists", DB]);
}

function normalize(fn, platform, gpu, capability, accelerator, memory) {
  const sql = "select public." + fn + "(" + lit(platform) + ", " + lit(JSON.stringify(gpu)) + "::jsonb, " + lit(JSON.stringify(capability)) + "::jsonb, " + lit(JSON.stringify(accelerator)) + "::jsonb, " + (memory == null ? "null" : Number(memory)) + ")";
  return JSON.parse(q(sql));
}

test("COMPUTE_CAPABILITY_RPC_VERSION selector defaults safely to v1", () => {
  assert.equal(selectCapabilityRpc("v1"), "darkstar_normalize_compute_capability");
  assert.equal(selectCapabilityRpc("v2"), "darkstar_normalize_compute_capability_v2");
  assert.equal(selectCapabilityRpc("V2"), "darkstar_normalize_compute_capability_v2");
  assert.equal(selectCapabilityRpc(undefined), "darkstar_normalize_compute_capability");
  assert.equal(selectCapabilityRpc(""), "darkstar_normalize_compute_capability");
  assert.equal(selectCapabilityRpc("v3"), "darkstar_normalize_compute_capability");
  const coordinator = execFileSync("git", ["show", "origin/main:supabase/functions/aivault-compute-coordinator/index.ts"], { cwd: root, encoding: "utf8" });
  assert.match(coordinator, /db\.rpc\("darkstar_normalize_compute_capability"/);
});

test("five representative nodes: v1 vs v2 shadow diff", () => {
  setup();
  try {
    const polluted = { aivault_compute_capability: { platform_family: "apple_silicon", accelerators: ["metal_mlx"] } };
    const androidV1 = normalize(selectCapabilityRpc("v1"), ANDROID_UA, {}, polluted, {}, 8);
    const androidV2 = normalize(selectCapabilityRpc("v2"), ANDROID_UA, {}, polluted, {}, 8);
    assert.equal(androidV1.platform_family, "apple_silicon");
    assert.deepEqual(androidV1.accelerators, ["metal_mlx"]);
    assert.equal(androidV2.platform_family, "android");
    assert.deepEqual(androidV2.accelerators, []);
    assert.equal(androidV2.runtime_environment, "wechat_webview");

    const macV1 = normalize("darkstar_normalize_compute_capability", "macOS Apple Silicon M2", { name: "Apple M2", memory_gb: 16 }, {}, { metal: true }, 16);
    const macV2 = normalize("darkstar_normalize_compute_capability_v2", "macOS Apple Silicon M2", { name: "Apple M2", memory_gb: 16 }, {}, { metal: true }, 16);
    assert.equal(macV1.platform_family, "apple_silicon");
    assert.equal(macV2.platform_family, "apple_silicon");
    assert.deepEqual(macV1.accelerators, ["metal_mlx"]);
    assert.deepEqual(macV2.accelerators, ["metal_mlx"]);

    const negV1 = normalize("darkstar_normalize_compute_capability", "linux desktop", { webgpu: false }, {}, {}, 16);
    const negV2 = normalize("darkstar_normalize_compute_capability_v2", "linux desktop", { webgpu: false }, {}, {}, 16);
    assert.deepEqual(negV1.accelerators, ["webgpu"]);
    assert.deepEqual(negV2.accelerators, []);

    const deskV1 = normalize("darkstar_normalize_compute_capability", "windows desktop", { name: "NVIDIA RTX", memory_gb: 12 }, {}, { cuda: true }, 32);
    const deskV2 = normalize("darkstar_normalize_compute_capability_v2", "windows desktop", { name: "NVIDIA RTX", memory_gb: 12 }, {}, { cuda: true }, 32);
    assert.deepEqual(deskV1.accelerators, ["cuda_tensor"]);
    assert.deepEqual(deskV2.accelerators, ["cuda_tensor"]);
    assert.equal(deskV1.ai_role, deskV2.ai_role);

    psql(DB, [], `
      insert into public.compute_mesh_nodes (node_id, status, available, last_seen, platform, gpu, capability, accelerator, memory_gb) values
      ('ANDROID', 'READY', true, now(), ${lit(ANDROID_UA)}, '{}', ${lit(JSON.stringify(polluted))}, '{}', 8),
      ('MAC', 'READY', true, now(), 'macOS Apple Silicon M2', '{"name":"Apple M2","memory_gb":16}', '{}', '{"metal":true}', 16),
      ('NEG', 'READY', true, now(), 'linux desktop', '{"webgpu": false}', '{}', '{}', 16),
      ('STALE', 'READY', true, now() - interval '30 minutes', 'windows desktop', '{"name":"NVIDIA RTX"}', '{}', '{"cuda":true}', 32),
      ('DESK', 'READY', true, now(), 'windows desktop', '{"name":"NVIDIA RTX","memory_gb":12}', '{}', '{"cuda":true}', 32);
    `);
    const v1Rank = JSON.parse(q("select coalesce(json_agg(node_id order by node_id), '[]'::json) from public.darkstar_rank_compute_nodes('{}')"));
    const v2Rank = JSON.parse(q("select coalesce(json_agg(node_id order by node_id), '[]'::json) from public.darkstar_rank_compute_nodes_v2('{}')"));
    assert.equal(v1Rank.includes("STALE"), true);
    assert.equal(v2Rank.includes("STALE"), false);
    assert.equal(v2Rank.includes("MAC"), true);
    assert.equal(v2Rank.includes("DESK"), true);
    const negAcc = JSON.parse(q("select accelerators from public.darkstar_rank_compute_nodes_v2('{}') where node_id = 'NEG'"));
    assert.deepEqual(negAcc, []);
  } finally {
    teardown();
  }
});

test("offline: zero external network calls", () => {
  assert.equal(externalCalls.length, 0);
  globalThis.fetch = realFetch;
});

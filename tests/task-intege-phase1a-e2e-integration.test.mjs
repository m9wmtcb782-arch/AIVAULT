// TASK-INTEG-E end-to-end cross-module integration test (offline).
// Chain: browser User-JWT adapter -> capability normalization / device identity guard
// -> Compute Mesh admission -> rank v2 contract -> Bridge v38 isolation -> Gateway fail-closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

import { coordinatorRequestWithUserJwt } from '../modules/compute-mesh-client-migration/coordinator-jwt-adapter.mjs';
import { NODE_STATES, classifyPlatformFamily } from '../modules/compute-mesh-admission/admission-core.mjs';
import { createAdmissionService, createMemoryStore } from '../modules/compute-mesh-admission/admission-service.mjs';
import { createBridgeV38, sha256Hex } from '../modules/ai-bridge-isolation/bridge-v38-isolation.mjs';
import { evaluateRoute, zeroSpendDecision } from '../modules/gateway-bridge-security/route-tier-gatekeeper.mjs';
import { verifyInternalCredential } from '../modules/gateway-bridge-security/internal-auth.mjs';

const externalCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => { externalCalls.push(String(input)); throw new Error('EXTERNAL_NETWORK_FORBIDDEN_IN_TEST'); };

const NOW = Date.parse('2026-12-26T02:00:00Z');
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (p) => b64url({ alg: 'HS256', typ: 'JWT' }) + '.' + b64url(p) + '.' + Buffer.from('sig').toString('base64url');
const userJwt = jwt({ role: 'authenticated', sub: 'user-1', exp: Math.floor(NOW / 1000) + 3600 });

function spyFetch() {
  const seen = [];
  const fn = async (url, init) => { seen.push({ url: String(url), init }); return { ok: true, status: 200, text: async () => '{"success":true}' }; };
  fn.seen = seen;
  return fn;
}

const ANDROID_WECHAT_UA = 'Mozilla/5.0 (Linux; Android 8.1.0; Tablet Build/O11019) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/66.0 Mobile Safari/537.36 MicroMessenger/7.0';
const POLLUTED = { aivault_compute_capability: { platform_family: 'apple_silicon', accelerators: ['metal_mlx'] } };

// Optional local PostgreSQL cross-check. Enabled only when TASK_INTEGE_PG_DB is set by the rehearsal.
function pgJson(sql) {
  const db = process.env.TASK_INTEGE_PG_DB;
  if (!db) return null;
  const out = execFileSync('sudo', ['-n', '-u', 'postgres', 'psql', '-X', '-At', '-d', db, '-c', sql], { encoding: 'utf8' });
  return JSON.parse(out.trim());
}
const lit = (s) => "'" + String(s).replace(/'/g, "''") + "'";

test('1 browser adapter: missing/expired/anon JWT blocked with 0 calls; markers stripped; valid JWT assembled', async () => {
  const f = spyFetch();
  const expired = jwt({ role: 'authenticated', sub: 'user-1', exp: Math.floor(NOW / 1000) - 5 });
  const anon = jwt({ role: 'anon', exp: Math.floor(NOW / 1000) + 3600 });
  for (const [tok, reason] of [[null, 'JWT_MISSING'], [expired, 'JWT_EXPIRED'], [anon, 'JWT_NOT_USER'], ['bad.token', 'JWT_MALFORMED']]) {
    const r = await coordinatorRequestWithUserJwt({ type: 'task.create' }, { getAccessToken: async () => tok, fetchImpl: f, nowMs: NOW });
    assert.equal(r.error, 'LOGIN_REQUIRED');
    assert.equal(r.reason, reason);
  }
  assert.equal(f.seen.length, 0);
  const ok = await coordinatorRequestWithUserJwt({ type: 'task.create', task: { id: 'e2e-1' } }, {
    getAccessToken: async () => userJwt, fetchImpl: f, nowMs: NOW,
    extraHeaders: { 'x-aivault-internal': '1', 'x-darkstar-key': 'k', 'x-aivault-compute-worker': 'webgpu-v2' },
  });
  assert.equal(ok.ok, true);
  assert.equal(f.seen.length, 1);
  const h = f.seen[0].init.headers;
  assert.equal(h.authorization, 'Bearer ' + userJwt);
  assert.equal(h['x-aivault-internal'], undefined);
  assert.equal(h['x-darkstar-key'], undefined);
  assert.equal(h['x-aivault-compute-worker'], undefined);
});

test('2 normalization: Android WeChat AppleWebKit + polluted nested output is android with no metal_mlx (JS guard and SQL v2)', () => {
  assert.equal(classifyPlatformFamily({ platform: ANDROID_WECHAT_UA, capability: POLLUTED }), 'android');
  assert.notEqual(classifyPlatformFamily({ platform: ANDROID_WECHAT_UA }), 'apple_silicon');
  const row = pgJson(`select public.darkstar_normalize_compute_capability_v2(${lit(ANDROID_WECHAT_UA)}, '{}', ${lit(JSON.stringify(POLLUTED))}, '{}', null)`);
  if (row) {
    assert.equal(row.platform_family, 'android');
    assert.deepEqual(row.accelerators, []);
  }
});

test('3 admission: SHA-256 credential auth, replay rejection, three-state liveness', async () => {
  let now = NOW;
  const store = createMemoryStore();
  const svc = createAdmissionService({ store, clock: () => now });
  let seq = 0;
  const req = (cred, body = {}, nonce) => ({
    headers: { authorization: 'Bearer ' + cred, 'x-aivault-node-timestamp': String(now), 'x-aivault-node-nonce': nonce ?? ('e2e-nonce-' + String(++seq).padStart(6, '0')) },
    body,
  });
  const e = await svc.enrollNode({ nodeId: 'E2E-NODE', deviceFingerprint: 'fingerprint-e2e-0001', approvedBy: 'owner-server-side', nodeRow: { platform: ANDROID_WECHAT_UA } });
  assert.equal(e.status, 200);
  const cred = e.body.credential;
  const d = (c) => c.repeat(64);
  svc.recordCapabilityEvidence('E2E-NODE', { evidence_version: 'capability-evidence-v1', node_id: 'E2E-NODE', provenance: 'server_challenge_probe', observed_at: new Date(now).toISOString(), probe_digest: d('e'), memory: { ram_gb: 16, provenance: 'server_challenge_probe' }, runtime: { name: 'webgpu', available: true, provenance: 'runtime_benchmark' }, gpu: { present: true, vram_gb: 8, provenance: 'server_challenge_probe', probe_digest: d('f') } });
  assert.ok(!JSON.stringify([...store.credentials]).includes(cred), 'plaintext credential not stored');
  const bad = await svc.heartbeat(req('Z'.repeat(43)));
  assert.notEqual(bad.status, 200);
  const nonce = 'e2e-replay-nonce-0001';
  const hb = await svc.heartbeat(req(cred, {}, nonce));
  assert.equal(hb.status, 200);
  assert.equal(svc.classify('E2E-NODE').state, NODE_STATES.ONLINE_VERIFIED);
  const replay = await svc.heartbeat(req(cred, {}, nonce));
  assert.equal(replay.body.error, 'REPLAY_DETECTED');
  const tasks = [{ task_id: 'E2E-T1', status: 'WAITING' }];
  const assigned = await svc.requestTask(req(cred), { tasks, profile: {} });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.body.type, 'task.assigned');
  now += 10 * 60_000;
  assert.equal(svc.classify('E2E-NODE').state, NODE_STATES.STALE_EXPIRED);
  const staleReq = await svc.requestTask(req(cred), { tasks: [{ task_id: 'E2E-T2', status: 'WAITING' }], profile: {} });
  assert.equal(staleReq.body.error, 'NODE_NOT_SCHEDULABLE');
  const rebind = await svc.enrollNode({ nodeId: 'E2E-NODE', deviceFingerprint: 'fingerprint-other-9999', approvedBy: 'owner-server-side' });
  assert.equal(rebind.body.error, 'DEVICE_IDENTITY_POLLUTION');
});

test('4 rank v2 contract: 11 stale READY + memory NULL excluded; fresh sufficient nodes ranked', () => {
  const sql = readFileSync(new URL('../modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql', import.meta.url), 'utf8');
  assert.match(sql, /darkstar_compute_node_is_fresh_v2/);
  assert.match(sql, /stored_memory_gb is not null/i);
  assert.match(sql, /public\.darkstar_normalize_compute_capability_v2\(/);
  assert.doesNotMatch(sql, /public\.darkstar_normalize_compute_capability\(/);
  const rows = pgJson(`select coalesce(json_agg(node_id order by score desc, node_id), '[]'::json) from public.darkstar_rank_compute_nodes_v2('{"min_memory_gb":1}')`);
  if (rows) {
    assert.equal(rows.filter((n) => n.startsWith('GPU-NODE-STALE-')).length, 0);
    assert.ok(rows.includes('FRESH-MEM-16'));
    assert.ok(!rows.includes('FRESH-MEM-NULL'));
    assert.ok(!rows.includes('FUTURE-10MIN'));
    const old = pgJson(`select count(*) from public.darkstar_rank_compute_nodes('{"min_memory_gb":1}') where node_id like 'GPU-NODE-STALE-%'`);
    assert.equal(old, 11);
  }
  const labels = pgJson(`select coalesce(json_agg(json_build_object('node_id', node_id, 'platform_family', platform_family, 'accelerators', accelerators)), '[]'::json) from public.darkstar_rank_compute_nodes_v2('{}')`);
  if (labels) {
    const android = labels.find((r) => r.node_id === 'FRESH-ANDROID-WECHAT-POLLUTED');
    assert.ok(android, 'fresh polluted Android node present');
    assert.equal(android.platform_family, 'android');
    assert.ok(!android.accelerators.includes('metal_mlx'));
    assert.equal(labels.filter((r) => r.platform_family === 'apple_silicon' && r.node_id !== 'FRESH-MEM-16').length, 0);
    for (const r of labels) if (r.node_id !== 'FRESH-MEM-16') assert.ok(!r.accelerators.includes('metal_mlx'), r.node_id);
  }
});

test('5 Bridge v38: spoof, privilege escalation, cross-agent, compute permission', async () => {
  const tok = { A: 'tok-A-' + 'a'.repeat(20), B: 'tok-B-' + 'b'.repeat(20) };
  const bridge = createBridgeV38({
    agents: [
      { id: 'A', agent_key: 'agent-a', permissions: { compute_request: true } },
      { id: 'B', agent_key: 'agent-b', permissions: { compute_request: false } },
      { id: 'D', agent_key: 'technical-dark-star', permissions: { compute_request: true } },
    ],
    privateCredentials: [
      { agent_id: 'A', token_hash: await sha256Hex(tok.A), credential_version: 1, revoked_at: null },
      { agent_id: 'B', token_hash: await sha256Hex(tok.B), credential_version: 1, revoked_at: null },
    ],
    serviceIdentities: [{ service_id: 'svc', credential_hash: await sha256Hex('svc-secret-test-only'), bound_agent_id: 'D', allowed_routes: ['compute/request'], revoked_at: null }],
    tasks: [{ task_id: 'task-of-B', requesting_agent_id: 'B', status: 'WAITING' }],
    clock: () => NOW,
  });
  const spoof = await bridge.computeRequest({ internalCredential: 'svc-secret-test-only', body: { agent_key: 'agent-a' } });
  assert.equal(spoof.status, 403); assert.equal(spoof.body.error, 'AGENT_KEY_SPOOF_FORBIDDEN');
  const esc = await bridge.register({ joinCodeMatches: true, body: { display_name: 'x', role: 'owner' } });
  assert.equal(esc.status, 403); assert.equal(esc.body.error, 'PRIVILEGE_ESCALATION_FORBIDDEN');
  const cross = await bridge.computeStatus({ token: tok.A }, 'task-of-B');
  assert.ok([403, 404].includes(cross.status)); assert.equal(cross.body.error, 'CROSS_AGENT_ACCESS_FORBIDDEN');
  const before = bridge.store.tasks.length;
  const denied = await bridge.computeRequest({ token: tok.B, body: {} });
  assert.equal(denied.status, 403); assert.equal(denied.body.error, 'COMPUTE_PERMISSION_DENIED');
  assert.equal(bridge.store.tasks.length, before);
});

test('6 Gateway: dual missing secret fail-closed, service-role header rejected, zero-spend blocked', async () => {
  const missing = await verifyInternalCredential({ presented: 'anything', configuredSecrets: [] });
  assert.equal(missing.ok, false); assert.equal(missing.code, 'INTERNAL_AUTH_MISCONFIGURED');
  const route = await evaluateRoute({ service: 'ai-gateway', routeKey: 'POST', method: 'POST', headers: { 'x-aivault-internal': 'anything' }, mode: 'enforce', configuredInternalSecrets: [] });
  assert.equal(route.allowed, false);
  assert.equal(route.code, 'INTERNAL_AUTH_MISCONFIGURED');
  const sr = b64url({ role: 'service_role' });
  const srTok = b64url({ alg: 'HS256' }) + '.' + sr + '.sig';
  const srRes = await verifyInternalCredential({ presented: srTok, configuredSecrets: ['dedicated-internal-test-only'] });
  assert.equal(srRes.ok, false); assert.equal(srRes.code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
  const zs = zeroSpendDecision({ provider: 'paid-provider', zeroCostAllowlist: '' });
  assert.equal(zs.allowed, false); assert.equal(zs.error, 'ZERO_SPEND_POLICY_BLOCKED');
});


test('7 TASK-PATCH-H: negative accelerator flags are not evidence (static SQL + optional PG)', () => {
  const sql = readFileSync(new URL('../modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft.sql', import.meta.url), 'utf8');
  assert.match(sql, /darkstar_compute_drop_negative_flags_v2/);
  assert.match(sql, /grant execute on function public\.darkstar_compute_strip_prior_output_v2\(jsonb\) to authenticated;/i);
  assert.match(sql, /grant execute on function public\.darkstar_compute_drop_negative_flags_v2\(jsonb\) to authenticated;/i);
  const rank = readFileSync(new URL('../modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql', import.meta.url), 'utf8');
  assert.match(rank, /GRANT EXECUTE ON FUNCTION public\.darkstar_compute_node_is_fresh_v2[^;]* TO authenticated;/i);
  const ua = lit(ANDROID_WECHAT_UA);
  for (const flag of ['false', '"false"', 'null', '0']) {
    const cap = lit('{"webgpu": ' + flag + ', "aivault_compute_capability": {"platform_family": "apple_silicon", "accelerators": ["metal_mlx"]}}');
    const row = pgJson('select public.darkstar_normalize_compute_capability_v2(' + ua + ', \'{}\', ' + cap + ', \'{}\', null)');
    if (row) {
      assert.equal(row.platform_family, 'android', flag);
      assert.deepEqual(row.accelerators, [], flag);
    }
  }
  const yes = pgJson('select public.darkstar_normalize_compute_capability_v2(' + ua + ', \'{"webgpu": true}\', \'{}\', \'{}\', null)');
  if (yes) {
    assert.equal(yes.platform_family, 'android');
    assert.deepEqual(yes.accelerators, ['webgpu']);
  }
});

function pgRole(role, sql) {
  const db = process.env.TASK_INTEGE_PG_DB;
  if (!db) return null;
  try {
    const out = execFileSync('sudo', ['-n', '-u', 'postgres', 'psql', '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', 'set role ' + role, '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, err: String(e.stderr || e.message) };
  }
}

test('8 TASK-PATCH-H: authenticated can execute v2 functions; anon is denied', () => {
  if (!process.env.TASK_INTEGE_PG_DB) return;
  const norm = "select public.darkstar_normalize_compute_capability_v2('android', '{}', '{}', '{}', null)";
  const rank = "select count(*) from public.darkstar_rank_compute_nodes_v2('{}')";
  const a1 = pgRole('authenticated', norm);
  assert.equal(a1.ok, true, a1.err);
  const a2 = pgRole('authenticated', rank);
  assert.equal(a2.ok, true, a2.err);
  for (const sql of [norm, rank, "select public.darkstar_compute_strip_prior_output_v2('{}')", "select public.darkstar_compute_drop_negative_flags_v2('{}')", "select public.darkstar_compute_node_is_fresh_v2(now())"]) {
    const r = pgRole('anon', sql);
    assert.equal(r.ok, false, sql);
    assert.match(r.err, /permission denied/i, sql);
  }
});

test('offline: zero external network calls', () => {
  assert.equal(externalCalls.length, 0);
  globalThis.fetch = realFetch;
});

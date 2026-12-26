// TASK-POOL-C offline tests: Bridge v38 credential isolation (PR #487 rollout §7 matrix) + SQL draft guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBridgeV38, sha256Hex, timingSafeEqualHex } from '../modules/ai-bridge-isolation/bridge-v38-isolation.mjs';

const networkCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (i) => { networkCalls.push(String(i)); throw new Error('EXTERNAL_NETWORK_FORBIDDEN_IN_TEST'); };

const T0 = Date.parse('2026-12-26T02:00:00Z');

async function fixture({ overlap = { enabled: false, startsAt: null, endsAt: null } } = {}) {
  const agents = [
    { id: 'A', agent_key: 'agent-a', display_name: 'A', agent_type: 'ai', status: 'online', permissions: { compute_request: true, message_write: true }, endpoint_url: 'https://private' },
    { id: 'B', agent_key: 'agent-b', display_name: 'B', agent_type: 'ai', status: 'online', permissions: { compute_request: false } },
    { id: 'R', agent_key: 'agent-r', display_name: 'R', agent_type: 'ai', status: 'online', permissions: { review_write: true }, reviewer_approved: true },
    { id: 'D', agent_key: 'technical-dark-star', display_name: 'DS', agent_type: 'ai', status: 'online', permissions: { compute_request: true } },
  ];
  const tok = { A: 'token-A-' + 'x'.repeat(20), B: 'token-B-' + 'y'.repeat(20), R: 'token-R-' + 'z'.repeat(20), LEGACY: 'legacy-A-' + 'l'.repeat(20), REVOKED: 'revoked-' + 'r'.repeat(20) };
  const priv = [
    { agent_id: 'A', token_hash: await sha256Hex(tok.A), credential_version: 1, revoked_at: null },
    { agent_id: 'B', token_hash: await sha256Hex(tok.B), credential_version: 1, revoked_at: null },
    { agent_id: 'R', token_hash: await sha256Hex(tok.R), credential_version: 1, revoked_at: null },
    { agent_id: 'B', token_hash: await sha256Hex(tok.REVOKED), credential_version: 0, revoked_at: '2026-12-01T00:00:00Z' },
  ];
  const legacy = [{ agent_id: 'A', token_hash: await sha256Hex(tok.LEGACY) }];
  const services = [{ service_id: 'dark-star-service', credential_hash: await sha256Hex('svc-secret-test-only'), bound_agent_id: 'D', allowed_routes: ['compute/request'], revoked_at: null }];
  const tasks = [{ task_id: 'task-of-A', requesting_agent_id: 'A', status: 'WAITING' }, { task_id: 'task-of-B', requesting_agent_id: 'B', status: 'WAITING' }];
  let now = T0;
  const bridge = createBridgeV38({ agents, privateCredentials: priv, legacyCredentials: legacy, serviceIdentities: services, tasks, overlap, clock: () => now });
  return { bridge, tok, setNow: (t) => { now = t; } };
}

test('§7 existing active agent token authenticates (private store)', async () => {
  const f = await fixture();
  const r = await f.bridge.heartbeat({ token: f.tok.A });
  assert.equal(r.status, 200); assert.equal(r.body.agent_id, 'A');
});

test('§7 new registration with approved template stores only hash privately and returns token once', async () => {
  const f = await fixture();
  const r = await f.bridge.register({ joinCodeMatches: true, body: { display_name: 'New', permissions: { message_write: true } } });
  assert.equal(r.status, 200);
  const token = r.body.agent_token;
  assert.ok(token.startsWith('aiva_'));
  assert.ok(!JSON.stringify(f.bridge.store.priv).includes(token));
  assert.equal(f.bridge.store.priv.at(-1).token_hash, await sha256Hex(token));
  assert.equal(f.bridge.store.legacy.length, 1, 'legacy public column not written');
  assert.equal((await f.bridge.heartbeat({ token })).status, 200);
  assert.equal((await f.bridge.register({ joinCodeMatches: false, body: { display_name: 'x' } })).status, 403);
});

test('§7 registration requesting owner/reviewer bits is rejected with PRIVILEGE_ESCALATION_FORBIDDEN', async () => {
  const f = await fixture();
  for (const body of [{ display_name: 'x', permissions: { owner_control: true } }, { display_name: 'x', permissions: { review_write: true } }, { display_name: 'x', role: 'owner' }, { display_name: 'x', role: 'Reviewer' }, { display_name: 'x', owner: true }]) {
    const r = await f.bridge.register({ joinCodeMatches: true, body });
    assert.equal(r.status, 403, JSON.stringify(body)); assert.equal(r.body.error, 'PRIVILEGE_ESCALATION_FORBIDDEN');
  }
  assert.equal(f.bridge.store.agents.length, 4);
});

test('§7 invalid or revoked token => 401, no fallback to arbitrary agent identity', async () => {
  const f = await fixture();
  assert.equal((await f.bridge.heartbeat({ token: 'nope' })).status, 401);
  const r = await f.bridge.heartbeat({ token: f.tok.REVOKED, body: { agent_key: 'agent-a' } });
  assert.equal(r.status, 401); assert.equal(r.body.error, 'AGENT_CREDENTIAL_REVOKED');
  assert.equal((await f.bridge.heartbeat({})).status, 401);
});

test('§7 internal service credential + mismatched body agent_key rejected (AGENT_KEY_SPOOF_FORBIDDEN)', async () => {
  const f = await fixture();
  const spoof = await f.bridge.computeRequest({ internalCredential: 'svc-secret-test-only', body: { agent_key: 'agent-a' } });
  assert.equal(spoof.status, 403); assert.equal(spoof.body.error, 'AGENT_KEY_SPOOF_FORBIDDEN');
  const ok = await f.bridge.computeRequest({ internalCredential: 'svc-secret-test-only', body: { agent_key: 'technical-dark-star' } });
  assert.equal(ok.status, 200);
  const task = f.bridge.store.tasks.find((t) => t.task_id === ok.body.task_id);
  assert.equal(task.requesting_agent_id, 'D');
  assert.equal((await f.bridge.heartbeat({ internalCredential: 'wrong' })).status, 401);
});

test('agent token + mismatched body agent_key rejected', async () => {
  const f = await fixture();
  const r = await f.bridge.computeRequest({ token: f.tok.B, body: { agent_key: 'agent-a' } });
  assert.equal(r.status, 403); assert.equal(r.body.error, 'AGENT_KEY_SPOOF_FORBIDDEN');
});

test('§7 Agent A requests Agent B task status => 403, no leakage; reviewer approved may read', async () => {
  const f = await fixture();
  const r = await f.bridge.computeStatus({ token: f.tok.A }, 'task-of-B');
  assert.equal(r.status, 403); assert.equal(r.body.error, 'CROSS_AGENT_ACCESS_FORBIDDEN');
  assert.ok(!JSON.stringify(r.body).includes('WAITING'));
  assert.equal((await f.bridge.computeStatus({ token: f.tok.B }, 'task-of-B')).status, 200);
  assert.equal((await f.bridge.computeStatus({ token: f.tok.R }, 'task-of-B')).status, 200);
  assert.equal((await f.bridge.computeStatus({ token: f.tok.A }, 'missing')).status, 404);
});

test('§7 agent without compute permission => 403 COMPUTE_PERMISSION_DENIED, no task created', async () => {
  const f = await fixture();
  const before = f.bridge.store.tasks.length;
  const r = await f.bridge.computeRequest({ token: f.tok.B, body: {} });
  assert.equal(r.status, 403); assert.equal(r.body.error, 'COMPUTE_PERMISSION_DENIED');
  assert.equal(f.bridge.store.tasks.length, before);
  assert.equal((await f.bridge.computeRequest({ token: f.tok.A, body: {} })).status, 200);
});

test('§7 roster read returns only approved fields', async () => {
  const f = await fixture();
  const r = await f.bridge.roster({ token: f.tok.A });
  assert.equal(r.status, 200);
  for (const row of r.body.agents) assert.deepEqual(Object.keys(row).sort(), ['agent_key', 'agent_type', 'display_name', 'id', 'last_seen_at', 'status']);
  const s = JSON.stringify(r.body);
  assert.ok(!s.includes('permissions') && !s.includes('endpoint_url') && !s.includes('token_hash'));
});

test('legacy overlap: disabled by default; enabled only inside explicit time box; revoked private credential never falls back', async () => {
  const off = await fixture();
  assert.equal((await off.bridge.heartbeat({ token: off.tok.LEGACY })).status, 401);
  const on = await fixture({ overlap: { enabled: true, startsAt: T0 - 1000, endsAt: T0 + 60_000 } });
  const r = await on.bridge.heartbeat({ token: on.tok.LEGACY });
  assert.equal(r.status, 200); assert.equal(r.body.agent_id, 'A');
  assert.ok(on.bridge.store.audit.some((e) => e.event === 'legacy_credential_fallback'));
  on.setNow(T0 + 60_000);
  assert.equal((await on.bridge.heartbeat({ token: on.tok.LEGACY })).status, 401);
  const unbounded = await fixture({ overlap: { enabled: true, startsAt: null, endsAt: null } });
  assert.equal((await unbounded.bridge.heartbeat({ token: unbounded.tok.LEGACY })).status, 401);
});

test('revocation in private store blocks immediately; history rows retained', async () => {
  const f = await fixture();
  const before = { agents: f.bridge.store.agents.length, priv: f.bridge.store.priv.length, tasks: f.bridge.store.tasks.length };
  assert.equal(f.bridge.revokePrivateCredential('A'), 1);
  assert.equal((await f.bridge.heartbeat({ token: f.tok.A })).body.error, 'AGENT_CREDENTIAL_REVOKED');
  assert.deepEqual({ agents: f.bridge.store.agents.length, priv: f.bridge.store.priv.length, tasks: f.bridge.store.tasks.length }, before);
});

test('constant-time hex compare correctness', () => {
  assert.equal(timingSafeEqualHex('ab', 'ab'), true);
  assert.equal(timingSafeEqualHex('ab', 'ac'), false);
  assert.equal(timingSafeEqualHex('ab', 'abc'), false);
});

test('SQL drafts: no DELETE/TRUNCATE, no RLS disable, nothing under supabase/migrations, down files retain data', () => {
  const files = [
    'modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql',
    'modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft_down.sql',
    'modules/ai-bridge-isolation/sql/001_bridge_agent_credentials_draft.sql',
    'modules/ai-bridge-isolation/sql/001_bridge_agent_credentials_draft_down.sql',
  ];
  for (const f of files) {
    const s = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.ok(!/^\s*DELETE\s+FROM/im.test(s), f);
    assert.ok(!/^\s*TRUNCATE/im.test(s), f);
    assert.ok(!/^\s*DROP\s+(TABLE|SCHEMA|FUNCTION)/im.test(s) || f.includes('rank_compute_nodes_patch_draft_down'), f);
    assert.ok(!/DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(s), f);
    assert.ok(!/^\s*(UPDATE|ALTER)\s+(TABLE\s+)?(public\.)?(compute_mesh_|aivault_ai_agents)/im.test(s), f);
  }
  const rank = readFileSync(new URL('../modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql', import.meta.url), 'utf8');
  assert.ok(!/FUNCTION\s+public\.darkstar_rank_compute_nodes\s*\(/i.test(rank), 'original rank function must not be replaced');
});

test('offline: zero external network calls', () => {
  assert.equal(networkCalls.length, 0);
  globalThis.fetch = realFetch;
});

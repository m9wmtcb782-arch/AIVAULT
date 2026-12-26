import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coordinatorRequestWithUserJwt, inspectUserJwt, sanitizeHeaders } from '../modules/compute-mesh-client-migration/coordinator-jwt-adapter.mjs';

const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => { calls.push(String(input)); throw new Error('EXTERNAL_NETWORK_FORBIDDEN_IN_TEST'); };

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}
function jwt(payload, header = { alg: 'HS256', typ: 'JWT' }) {
  return b64url(header) + '.' + b64url(payload) + '.' + Buffer.from('sig').toString('base64url');
}
const NOW = Date.parse('2026-12-26T02:00:00Z');
const valid = jwt({ role: 'authenticated', sub: 'user-1', exp: Math.floor(NOW / 1000) + 3600 });

function spyFetch() {
  const seen = [];
  const fn = async (url, init) => {
    seen.push({ url, init });
    return { ok: true, status: 200, text: async () => JSON.stringify({ success: true }) };
  };
  fn.seen = seen;
  return fn;
}

test('missing JWT fails closed with zero network calls', async () => {
  const f = spyFetch();
  for (const t of [null, undefined, '']) {
    const r = await coordinatorRequestWithUserJwt({ type: 'task.request' }, { getAccessToken: async () => t, fetchImpl: f, nowMs: NOW });
    assert.equal(r.error, 'LOGIN_REQUIRED');
    assert.equal(r.reason, 'JWT_MISSING');
    assert.equal(r.network_calls, 0);
  }
  assert.equal(f.seen.length, 0);
});

test('malformed JWT fails closed with zero network calls', async () => {
  const f = spyFetch();
  for (const t of ['abc', 'a.b', 'a.b.c.d', '!!.??.$$', b64url({ alg: 'none' }) + '.' + b64url({ role: 'authenticated', sub: 'u', exp: 9999999999 }) + '.x']) {
    const r = await coordinatorRequestWithUserJwt({ type: 'node.register' }, { getAccessToken: async () => t, fetchImpl: f, nowMs: NOW });
    assert.equal(r.error, 'LOGIN_REQUIRED', t);
    assert.equal(r.reason, 'JWT_MALFORMED', t);
  }
  assert.equal(f.seen.length, 0);
});

test('expired JWT fails closed', async () => {
  const f = spyFetch();
  const expired = jwt({ role: 'authenticated', sub: 'user-1', exp: Math.floor(NOW / 1000) - 1 });
  const r = await coordinatorRequestWithUserJwt({ type: 'task.request' }, { getAccessToken: async () => expired, fetchImpl: f, nowMs: NOW });
  assert.equal(r.reason, 'JWT_EXPIRED');
  assert.equal(f.seen.length, 0);
});

test('anon-role token is not a user JWT', async () => {
  const f = spyFetch();
  const anon = jwt({ role: 'anon', exp: Math.floor(NOW / 1000) + 3600 });
  const r = await coordinatorRequestWithUserJwt({ type: 'task.request' }, { getAccessToken: async () => anon, fetchImpl: f, nowMs: NOW });
  assert.equal(r.reason, 'JWT_NOT_USER');
  assert.equal(f.seen.length, 0);
});

test('static marker headers and caller authorization are stripped; user JWT is attached', async () => {
  const f = spyFetch();
  const r = await coordinatorRequestWithUserJwt(
    { type: 'task.request', nodeId: 'n1' },
    {
      getAccessToken: async () => valid,
      fetchImpl: f,
      nowMs: NOW,
      extraHeaders: {
        'x-aivault-internal': 'spoof',
        'X-Darkstar-Key': 'spoof',
        'x-aivault-compute-worker': 'webgpu-v2',
        apikey: 'spoof',
        authorization: 'Bearer attacker',
        accept: 'application/json',
      },
    },
  );
  assert.equal(r.ok, true);
  assert.equal(f.seen.length, 1);
  const h = f.seen[0].init.headers;
  assert.equal(h.authorization, 'Bearer ' + valid);
  for (const k of ['x-aivault-internal', 'x-darkstar-key', 'x-aivault-compute-worker', 'apikey']) assert.equal(h[k], undefined, k);
  assert.deepEqual(JSON.parse(f.seen[0].init.body), { type: 'task.request', nodeId: 'n1' });
  assert.ok(r.stripped_headers.includes('x-aivault-internal'));
});

test('valid user JWT assembles requests for coordinator actions used by the 5 callers', async () => {
  const actions = ['task.create', 'mesh.evidence', 'node.register', 'node.heartbeat', 'task.request', 'task.progress', 'task.result', 'task.failure'];
  const f = spyFetch();
  for (const type of actions) {
    const r = await coordinatorRequestWithUserJwt({ type }, { getAccessToken: async () => 'Bearer ' + valid, fetchImpl: f, nowMs: NOW });
    assert.equal(r.ok, true, type);
  }
  assert.equal(f.seen.length, actions.length);
  for (const s of f.seen) assert.match(s.url, /aivault-compute-coordinator$/);
});

test('inspectUserJwt and sanitizeHeaders basics', () => {
  assert.equal(inspectUserJwt(valid, NOW).ok, true);
  const s = sanitizeHeaders({ 'x-aivault-internal': '1', accept: 'application/json' });
  assert.deepEqual(s.stripped, ['x-aivault-internal']);
  assert.equal(s.headers.accept, 'application/json');
});

test('manifest covers all 5 HTML callers and cited lines still match origin files', () => {
  const m = JSON.parse(readFileSync(new URL('../modules/compute-mesh-client-migration/browser-caller-migration-manifest.json', import.meta.url), 'utf8'));
  const files = m.callers.map((c) => c.file).sort();
  assert.deepEqual(files, [
    'aivault-compute-nn-dispatch.html',
    'aivault-compute-nn-node.html',
    'compute-mesh-gpu-test.html',
    'compute-mesh-gpu-worker-v2-test.html',
    'compute-mesh-worker-test.html',
  ]);
  for (const c of m.callers) {
    const src = readFileSync(new URL('../' + c.file, import.meta.url), 'utf8');
    assert.ok(src.includes('aivault-compute-coordinator'), c.file);
    assert.ok(c.call_sites.length > 0, c.file);
    if (c.file !== 'compute-mesh-gpu-worker-v2-test.html') {
      const lines = src.split('\n');
      for (const site of c.call_sites) {
        const windowText = lines.slice(site.line - 1, site.line + 3).join(' ');
        assert.ok(/fetch|coordinatorRequest|api\(/.test(windowText) || /type/.test(windowText), c.file + ':' + site.line);
      }
    }
  }
});

test('SQL draft is additive and does not replace the original normalizer', () => {
  const up = readFileSync(new URL('../modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft.sql', import.meta.url), 'utf8');
  const down = readFileSync(new URL('../modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft_down.sql', import.meta.url), 'utf8');
  assert.ok(up.includes('darkstar_normalize_compute_capability_v2'));
  assert.ok(!/function\s+public\.darkstar_normalize_compute_capability\s*\(/i.test(up));
  assert.ok(!/^\s*(delete|truncate|update)\s/im.test(up + '\n' + down));
  assert.ok(!/disable\s+row\s+level\s+security/i.test(up + down));
  const drops = down.match(/drop function[^;]+/gi) || [];
  assert.equal(drops.length, 3); // TASK-PATCH-H adds the negative-flag helper
  for (const d of drops) assert.ok(d.includes('_v2'));
});

test('offline: zero external network calls', () => {
  assert.equal(calls.length, 0);
  globalThis.fetch = realFetch;
});

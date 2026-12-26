import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  guardDarkStarComputeRequest, verifyUserJwt, verifyNodeCredential, sha256Hex,
} from '../modules/compute-mesh-admission/dark-star-compute-auth-guard.mjs';

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (i) => { external.push(String(i)); throw new Error('EXTERNAL_NETWORK_FORBIDDEN_IN_TEST'); };

const NOW = Date.parse('2026-12-26T02:00:00Z');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const makeJwt = (payload, header = { alg: 'HS256', typ: 'JWT' }) => b64(header) + '.' + b64(payload) + '.' + Buffer.from('sig').toString('base64url');
const userPayload = { role: 'authenticated', sub: 'user-1', exp: Math.floor(NOW / 1000) + 3600 };
// Test-only verifier hook: accepts tokens whose signature segment equals "sig".
const verifier = async (token, header, payload) => (token.split('.')[2] === Buffer.from('sig').toString('base64url') ? payload : null);

test('user JWT: valid verified token accepted', async () => {
  const r = await verifyUserJwt({ authorization: 'Bearer ' + makeJwt(userPayload), verifySignature: verifier, nowMs: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.principal.user_id, 'user-1');
});

test('user JWT: missing, malformed, expired, anon rejected', async () => {
  assert.equal((await verifyUserJwt({ authorization: null, verifySignature: verifier, nowMs: NOW })).code, 'USER_JWT_MISSING');
  assert.equal((await verifyUserJwt({ authorization: 'Bearer abc', verifySignature: verifier, nowMs: NOW })).code, 'USER_JWT_MALFORMED');
  assert.equal((await verifyUserJwt({ authorization: 'Bearer ' + makeJwt(userPayload, { alg: 'none' }), verifySignature: verifier, nowMs: NOW })).code, 'USER_JWT_MALFORMED');
  const expired = makeJwt({ ...userPayload, exp: Math.floor(NOW / 1000) - 120 });
  assert.equal((await verifyUserJwt({ authorization: 'Bearer ' + expired, verifySignature: verifier, nowMs: NOW })).code, 'USER_JWT_EXPIRED');
  const anon = makeJwt({ role: 'anon', exp: Math.floor(NOW / 1000) + 3600 });
  assert.equal((await verifyUserJwt({ authorization: 'Bearer ' + anon, verifySignature: verifier, nowMs: NOW })).code, 'ANON_ROLE_REJECTED');
});

test('user JWT: bad signature rejected; missing verifier fails closed', async () => {
  const forged = b64({ alg: 'HS256' }) + '.' + b64(userPayload) + '.' + Buffer.from('forged').toString('base64url');
  assert.equal((await verifyUserJwt({ authorization: 'Bearer ' + forged, verifySignature: verifier, nowMs: NOW })).code, 'USER_JWT_SIGNATURE_INVALID');
  const noVerifier = await verifyUserJwt({ authorization: 'Bearer ' + makeJwt(userPayload), nowMs: NOW });
  assert.equal(noVerifier.ok, false);
  assert.equal(noVerifier.code, 'JWT_VERIFIER_NOT_CONFIGURED');
});

async function nodeFixture() {
  const secret = 'node-credential-' + 'n'.repeat(32);
  const hash = await sha256Hex(secret);
  const records = new Map([[hash, { node_id: 'NODE-1', credential_hash: hash, status: 'ACTIVE', revoked_at: null, expires_at: null }]]);
  const nonces = new Set();
  return {
    secret,
    records,
    lookup: async (h) => records.get(h) || null,
    recordNonce: async (node, nonce) => { const k = node + ':' + nonce; if (nonces.has(k)) return false; nonces.add(k); return true; },
  };
}
const nodeHeaders = (secret, extra = {}) => ({ authorization: 'Bearer ' + secret, 'x-aivault-node-timestamp': String(NOW), 'x-aivault-node-nonce': 'nonce-0000000000001', ...extra });

test('node credential: valid accepted, replay rejected', async () => {
  const f = await nodeFixture();
  const ok = await verifyNodeCredential({ headers: nodeHeaders(f.secret), lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW });
  assert.equal(ok.ok, true);
  assert.equal(ok.principal.node_id, 'NODE-1');
  const replay = await verifyNodeCredential({ headers: nodeHeaders(f.secret), lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW });
  assert.equal(replay.code, 'REPLAY_DETECTED');
});

test('node credential: forged, revoked, stale timestamp rejected', async () => {
  const f = await nodeFixture();
  const forged = await verifyNodeCredential({ headers: nodeHeaders('forged-' + 'f'.repeat(40)), lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW });
  assert.equal(forged.status, 401);
  const rec = [...f.records.values()][0];
  rec.status = 'REVOKED';
  const revoked = await verifyNodeCredential({ headers: nodeHeaders(f.secret), lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW });
  assert.equal(revoked.status, 403);
  assert.equal(revoked.code, 'NODE_CREDENTIAL_REVOKED');
  rec.status = 'ACTIVE';
  const stale = await verifyNodeCredential({ headers: nodeHeaders(f.secret, { 'x-aivault-node-timestamp': String(NOW - 3_600_000), 'x-aivault-node-nonce': 'nonce-0000000000002' }), lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW });
  assert.equal(stale.code, 'TIMESTAMP_OUT_OF_WINDOW');
  const future = await verifyNodeCredential({ headers: nodeHeaders(f.secret, { 'x-aivault-node-timestamp': String(NOW + 3_600_000), 'x-aivault-node-nonce': 'nonce-0000000000003' }), lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW });
  assert.equal(future.code, 'TIMESTAMP_OUT_OF_WINDOW');
});

test('entrypoint: anonymous and static marker spoofing rejected', async () => {
  const f = await nodeFixture();
  const opts = { verifySignature: verifier, lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW };
  const anon = await guardDarkStarComputeRequest({ headers: {}, ...opts });
  assert.equal(anon.status, 401);
  assert.equal(anon.code, 'AUTHENTICATION_REQUIRED');
  for (const h of ['x-aivault-compute-worker', 'x-aivault-internal', 'x-darkstar-key']) {
    const r = await guardDarkStarComputeRequest({ headers: { [h]: 'webgpu-v2' }, ...opts });
    assert.equal(r.status, 401, h);
    assert.equal(r.code, 'STATIC_MARKER_SPOOF_REJECTED', h);
  }
  const markerBearer = await guardDarkStarComputeRequest({ headers: { authorization: 'Bearer internal' }, ...opts });
  assert.equal(markerBearer.ok, false);
});

test('entrypoint: valid user JWT and valid node credential accepted', async () => {
  const f = await nodeFixture();
  const opts = { verifySignature: verifier, lookupCredentialByHash: f.lookup, recordNonce: f.recordNonce, nowMs: NOW };
  const u = await guardDarkStarComputeRequest({ headers: { authorization: 'Bearer ' + makeJwt(userPayload), 'x-aivault-compute-worker': 'webgpu-v2' }, ...opts });
  assert.equal(u.ok, true);
  assert.equal(u.principal.type, 'user');
  const n = await guardDarkStarComputeRequest({ headers: nodeHeaders(f.secret), mode: 'node', ...opts });
  assert.equal(n.ok, true);
  assert.equal(n.principal.type, 'node');
  const anonJwt = await guardDarkStarComputeRequest({ headers: { authorization: 'Bearer ' + makeJwt({ role: 'anon', exp: Math.floor(NOW / 1000) + 99 }) }, ...opts });
  assert.equal(anonJwt.ok, false);
});

test('offline: zero external network calls', () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});

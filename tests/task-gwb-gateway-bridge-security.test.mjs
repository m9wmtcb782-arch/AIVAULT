// TASK-GW-B offline security test matrix (Gateway / Bridge / Coordinator / course-creator).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  verifyInternalCredential, looksLikeServiceRoleCredential, constantTimeEqual, signInternalEnvelope, verifyInternalEnvelope,
} from '../modules/gateway-bridge-security/internal-auth.mjs';
import { evaluateRoute, TIERS, resolveTier, minimalHealth, zeroSpendDecision } from '../modules/gateway-bridge-security/route-tier-gatekeeper.mjs';
import { buildInternalHeaders, callGatewayInternal } from '../modules/gateway-bridge-security/internal-caller-adapter.mjs';
import { createCourseCreatorGuard, createDownstreamCourseCreatorAiModel } from '../modules/gateway-bridge-security/draft/course-creator-guard-draft.mjs';

// Network spy: any external fetch fails the test.
const networkCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => { networkCalls.push(String(input?.url ?? input)); throw new Error('EXTERNAL_NETWORK_FORBIDDEN_IN_TEST'); };

// Synthetic test-only values (not real secrets).
const INTERNAL = 'test-only-internal-' + 'a'.repeat(24);
const SR_JWT = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase' })).toString('base64url'), 'sig'].join('.');
const USER_JWT = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role: 'authenticated', sub: 'u1' })).toString('base64url'), 'sig'].join('.');

// ---------- Gateway fail-closed ----------
test('gateway: both internal secrets missing => 503 INTERNAL_AUTH_MISCONFIGURED (never fail-open)', async () => {
  for (const secrets of [[], ['', ''], [undefined, null], ['   ']]) {
    const r = await verifyInternalCredential({ presented: 'anything', configuredSecrets: secrets });
    assert.equal(r.ok, false); assert.equal(r.status, 503); assert.equal(r.code, 'INTERNAL_AUTH_MISCONFIGURED');
    const none = await verifyInternalCredential({ presented: null, configuredSecrets: secrets });
    assert.equal(none.ok, false);
  }
});

test('gateway: configured secret accepts exact match, rejects wrong/missing with 401', async () => {
  assert.equal((await verifyInternalCredential({ presented: INTERNAL, configuredSecrets: [INTERNAL] })).ok, true);
  assert.equal((await verifyInternalCredential({ presented: INTERNAL, configuredSecrets: ['', INTERNAL] })).ok, true);
  const wrong = await verifyInternalCredential({ presented: INTERNAL + 'x', configuredSecrets: [INTERNAL] });
  assert.equal(wrong.status, 401); assert.equal(wrong.code, 'UNAUTHORIZED');
  assert.equal((await verifyInternalCredential({ presented: '', configuredSecrets: [INTERNAL] })).status, 401);
});

test('gateway: service-role key as internal header rejected even if it equalled a configured secret', async () => {
  assert.equal(looksLikeServiceRoleCredential(SR_JWT), true);
  assert.equal(looksLikeServiceRoleCredential('sb_secret_example'), true);
  assert.equal(looksLikeServiceRoleCredential(USER_JWT), false);
  const r = await verifyInternalCredential({ presented: SR_JWT, configuredSecrets: [INTERNAL] });
  assert.equal(r.status, 403); assert.equal(r.code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
  const eq = await verifyInternalCredential({ presented: SR_JWT, configuredSecrets: [SR_JWT] });
  assert.equal(eq.code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
  const opaque = await verifyInternalCredential({ presented: 'opaque-service-key', configuredSecrets: [INTERNAL], serviceRoleKeys: ['opaque-service-key'] });
  assert.equal(opaque.code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
});

test('gateway: static marker spoof rejected', async () => {
  for (const m of ['1', 'true', 'internal', 'dark-star-sandbox', 'nn-infer-v1', 'webgpu-v2']) {
    const r = await verifyInternalCredential({ presented: m, configuredSecrets: [INTERNAL] });
    assert.equal(r.status, 403, m); assert.equal(r.code, 'STATIC_MARKER_SPOOF_REJECTED', m);
  }
});

test('constant-time compare correctness', async () => {
  assert.equal(await constantTimeEqual('abc', 'abc'), true);
  assert.equal(await constantTimeEqual('abc', 'abd'), false);
  assert.equal(await constantTimeEqual('abc', 'abcd'), false);
});

test('signed envelope: valid, tampered, expired, replay, unknown service, no keys', async () => {
  const now = 1_800_000_000_000;
  const keys = { 'academic-originality-image-ocr': 'test-only-signing-key' };
  const env = await signInternalEnvelope({ signingKey: keys['academic-originality-image-ocr'], serviceId: 'academic-originality-image-ocr', nowMs: now, nonce: 'nonce-0123456789abcdef' });
  const seen = new Set();
  assert.equal((await verifyInternalEnvelope({ envelope: env, signingKeys: keys, nowMs: now, seenNonces: seen })).ok, true);
  assert.equal((await verifyInternalEnvelope({ envelope: env, signingKeys: keys, nowMs: now, seenNonces: seen })).code, 'REPLAY_DETECTED');
  assert.equal((await verifyInternalEnvelope({ envelope: env.slice(0, -1) + (env.endsWith('0') ? '1' : '0'), signingKeys: keys, nowMs: now })).status, 401);
  assert.equal((await verifyInternalEnvelope({ envelope: env, signingKeys: keys, nowMs: now + 300_001 })).code, 'TIMESTAMP_OUT_OF_WINDOW');
  assert.equal((await verifyInternalEnvelope({ envelope: env, signingKeys: { other: 'k' }, nowMs: now })).status, 401);
  assert.equal((await verifyInternalEnvelope({ envelope: env, signingKeys: {}, nowMs: now })).code, 'INTERNAL_AUTH_MISCONFIGURED');
  assert.equal((await verifyInternalEnvelope({ envelope: env, signingKeys: keys, allowedServices: ['x'], nowMs: now })).code, 'SERVICE_NOT_ALLOWED');
});

// ---------- Route tiering ----------
const verifyUserJwt = async (t) => (t === USER_JWT ? { id: 'user-1' } : null);

test('tiers: route tables map health/public, internal and hybrid routes', () => {
  assert.equal(resolveTier('ai-gateway', 'GET'), TIERS.PUBLIC_HEALTH);
  assert.equal(resolveTier('ai-gateway', 'POST'), TIERS.INTERNAL_SERVICE_ONLY);
  assert.equal(resolveTier('aivault-compute-coordinator', 'task.request'), TIERS.INTERNAL_SERVICE_ONLY);
  assert.equal(resolveTier('aivault-compute-coordinator', 'task.create'), TIERS.HYBRID_USER_OR_INTERNAL);
  assert.equal(resolveTier('aivault-ai-bridge', 'GET:health'), TIERS.PUBLIC_HEALTH);
  const h = minimalHealth('ai-gateway', 'v');
  assert.deepEqual(Object.keys(h).sort(), ['service', 'status', 'success', 'version']);
});

test('tiers: shadow mode reports but does not block; enforce blocks', async () => {
  const shadow = await evaluateRoute({ service: 'ai-gateway', routeKey: 'POST', method: 'POST', headers: {}, configuredInternalSecrets: [] });
  assert.equal(shadow.allowed, true); assert.equal(shadow.would_allow, false); assert.equal(shadow.would_status, 503); assert.equal(shadow.code, 'INTERNAL_AUTH_MISCONFIGURED');
  const enforce = await evaluateRoute({ service: 'ai-gateway', routeKey: 'POST', method: 'POST', headers: {}, configuredInternalSecrets: [], mode: 'enforce' });
  assert.equal(enforce.allowed, false); assert.equal(enforce.status, 503);
});

test('tiers: anonymous, static marker, service-role header rejected on internal routes', async () => {
  const base = { service: 'ai-gateway', routeKey: 'POST', method: 'POST', configuredInternalSecrets: [INTERNAL], mode: 'enforce' };
  assert.equal((await evaluateRoute({ ...base, headers: {} })).code, 'UNAUTHORIZED');
  assert.equal((await evaluateRoute({ ...base, headers: { 'x-aivault-internal': 'true' } })).code, 'STATIC_MARKER_SPOOF_REJECTED');
  assert.equal((await evaluateRoute({ ...base, headers: { 'x-aivault-internal': SR_JWT } })).code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
  assert.equal((await evaluateRoute({ ...base, headers: { authorization: 'Bearer ' + SR_JWT } })).code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
  const ok = await evaluateRoute({ ...base, headers: { 'x-aivault-internal': INTERNAL } });
  assert.equal(ok.allowed, true); assert.equal(ok.principal.type, 'internal_service');
  const bearerOk = await evaluateRoute({ ...base, headers: { authorization: 'Bearer ' + INTERNAL } });
  assert.equal(bearerOk.allowed, true);
});

test('tiers: user JWT cannot act as internal credential; internal credential cannot act as user', async () => {
  const r = await evaluateRoute({ service: 'ai-gateway', routeKey: 'POST', method: 'POST', headers: { authorization: 'Bearer ' + USER_JWT }, configuredInternalSecrets: [INTERNAL], verifyUserJwt, mode: 'enforce' });
  assert.equal(r.status, 403); assert.equal(r.code, 'USER_JWT_NOT_INTERNAL_CREDENTIAL');
  const hy = await evaluateRoute({ service: 'aivault-compute-coordinator', routeKey: 'task.create', method: 'POST', headers: { authorization: 'Bearer ' + USER_JWT }, configuredInternalSecrets: [INTERNAL], verifyUserJwt, mode: 'enforce' });
  assert.equal(hy.allowed, true); assert.equal(hy.principal.type, 'user');
  const hyAnon = await evaluateRoute({ service: 'aivault-compute-coordinator', routeKey: 'task.create', method: 'POST', headers: {}, configuredInternalSecrets: [INTERNAL], verifyUserJwt, mode: 'enforce' });
  assert.equal(hyAnon.status, 401);
});

test('tiers: coordinator node routes reject browser requests without node credential; OPTIONS always allowed', async () => {
  const r = await evaluateRoute({ service: 'aivault-compute-coordinator', routeKey: 'node.heartbeat', method: 'POST', headers: { 'x-aivault-compute-worker': 'webgpu-v2' }, configuredInternalSecrets: [INTERNAL], mode: 'enforce' });
  assert.equal(r.allowed, false);
  const live = await evaluateRoute({ service: 'aivault-compute-coordinator', routeKey: 'task.create', method: 'POST', headers: { 'x-aivault-internal': 'dark-star-sandbox' }, configuredInternalSecrets: [INTERNAL], mode: 'enforce' });
  assert.equal(live.code, 'STATIC_MARKER_SPOOF_REJECTED');
  const o = await evaluateRoute({ service: 'aivault-compute-coordinator', routeKey: 'node.register', method: 'OPTIONS', mode: 'enforce' });
  assert.equal(o.allowed, true); assert.equal(o.status, 204);
  const unknown = await evaluateRoute({ service: 'ai-gateway', routeKey: 'DELETE', method: 'DELETE', mode: 'enforce' });
  assert.equal(unknown.status, 404);
});

test('tiers: signed envelope authenticates internal service route', async () => {
  const now = Date.now();
  const env = await signInternalEnvelope({ signingKey: 'k-test', serviceId: 'svc-a', nowMs: now, nonce: 'nonce-abcdefghijklmnop' });
  const r = await evaluateRoute({ service: 'ai-gateway', routeKey: 'POST', method: 'POST', headers: { 'x-aivault-internal-envelope': env }, envelopeSigningKeys: { 'svc-a': 'k-test' }, nowMs: now, mode: 'enforce' });
  assert.equal(r.allowed, true); assert.equal(r.principal.service_id, 'svc-a');
});

// ---------- zero spend ----------
test('zero-spend: missing allowlist denies; auth success cannot bypass', () => {
  assert.equal(zeroSpendDecision({ provider: 'gemini', zeroCostAllowlist: '' }).error, 'ZERO_SPEND_POLICY_BLOCKED');
  assert.equal(zeroSpendDecision({ provider: 'gemini', zeroCostAllowlist: undefined }).allowed, false);
  assert.equal(zeroSpendDecision({ provider: 'groq', zeroCostAllowlist: 'gemini' }).provider_called, false);
  assert.equal(zeroSpendDecision({ provider: 'gemini', zeroCostAllowlist: 'gemini' }).allowed, true);
});

test('zero-spend: repository gateway keeps paid-provider denial; deployed ZERO_SPEND guard checked read-only when mirror ref exists', () => {
  const src = readFileSync(new URL('../supabase/functions/ai-gateway/index.ts', import.meta.url), 'utf8');
  assert.ok(src.includes('PAID_DENIED'), 'origin/main gateway paid denial guard');
  let deployed = null;
  try { deployed = execFileSync('git', ['show', 'origin/reconcile/deployed-edge-source-20261226:supabase/functions/ai-gateway/index.ts'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { deployed = null; }
  if (deployed !== null) {
    assert.ok(deployed.includes('ZERO_SPEND_POLICY_BLOCKED'));
    assert.ok(deployed.includes('function zeroCostProviderAllowed'));
  }
});

// ---------- caller adapter ----------
test('adapter: never forwards service-role key; refuses when no dedicated credential', async () => {
  assert.equal((await buildInternalHeaders({ serviceId: 'ocr', serviceRoleKey: SR_JWT })).code, 'DEDICATED_INTERNAL_CREDENTIAL_NOT_CONFIGURED');
  assert.equal((await buildInternalHeaders({ serviceId: 'ocr', dedicatedInternalSecret: SR_JWT })).code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
  assert.equal((await buildInternalHeaders({ serviceId: 'ocr', dedicatedInternalSecret: 'same', serviceRoleKey: 'same' })).code, 'SERVICE_ROLE_AS_INTERNAL_FORBIDDEN');
  const ok = await buildInternalHeaders({ serviceId: 'ocr', dedicatedInternalSecret: INTERNAL, serviceRoleKey: SR_JWT });
  assert.equal(ok.headers['x-aivault-internal'], INTERNAL);
  const env = await buildInternalHeaders({ serviceId: 'academic-originality-image-ocr', envelopeSigningKey: 'k', serviceRoleKey: SR_JWT });
  assert.ok(env.headers['x-aivault-internal-envelope'].startsWith('v1.academic-originality-image-ocr.'));
});

test('adapter: callGatewayInternal uses stub fetch only and does not call when unconfigured', async () => {
  const calls = [];
  const stub = async (url, init) => { calls.push({ url, headers: init.headers }); return { ok: true, status: 200 }; };
  const refused = await callGatewayInternal({ fetchImpl: stub, supabaseUrl: 'https://stub.invalid', payload: {}, serviceId: 'ocr', serviceRoleKey: SR_JWT });
  assert.equal(refused.called, false); assert.equal(calls.length, 0);
  const sent = await callGatewayInternal({ fetchImpl: stub, supabaseUrl: 'https://stub.invalid', payload: {}, serviceId: 'ocr', dedicatedInternalSecret: INTERNAL, serviceRoleKey: SR_JWT });
  assert.equal(sent.called, true); assert.equal(calls.length, 1);
  assert.ok(!JSON.stringify(calls[0].headers).includes(SR_JWT));
});

test('manifest: every listed caller path exists in the repository and course-creator inventory recorded', () => {
  const m = JSON.parse(readFileSync(new URL('../modules/gateway-bridge-security/caller-migration-manifest.json', import.meta.url), 'utf8'));
  assert.equal(m.coordinator_browser_callers.length, 5);
  for (const c of m.coordinator_browser_callers) assert.ok(readFileSync(new URL('../' + c.path, import.meta.url)));
  for (const p of m.ai_gateway_browser_callers_origin_main) assert.ok(readFileSync(new URL('../' + p.split(':')[0], import.meta.url)));
  assert.equal(m.course_creator_callers.status, 'NOT VERIFIED');
});

// ---------- course-creator guard (PR #493 matrix) ----------
const ORIGIN = 'https://m9wmtcb782-arch.github.io';
function guardFixture({ secret = 'cc-internal-test', authorized = true, quota = true, users = {} } = {}) {
  const downstreamCalls = [];
  const providerSpy = { calls: 0 };
  const downstream = createDownstreamCourseCreatorAiModel({ internalSecret: secret, providerSpy });
  const audit = [];
  const handle = createCourseCreatorGuard({
    verifyUser: async (t) => users[t] ?? null,
    isProductAuthorized: async () => authorized,
    checkQuota: async () => ({ allowed: quota }),
    wrapperInternalSecret: secret,
    callDownstream: async (args) => { downstreamCalls.push(args); return downstream(args); },
    verifyServiceIdentity: async (hd) => (hd['x-aivault-service-envelope'] === 'svc-ok' ? { service_id: 'batch', operations: ['course.create'] } : hd['x-aivault-service-envelope'] === 'svc-readonly' ? { service_id: 'ro', operations: [] } : null),
    allowedOrigins: [ORIGIN],
    audit,
  });
  return { handle, downstreamCalls, providerSpy, audit };
}
const users = { 'valid.user.jwt': { id: 'user-1' }, 'expired.user.jwt': null, 'revoked.user.jwt': { id: 'user-2', revoked: true }, 'anon.user.jwt': { id: 'anon', is_anonymous: true } };
const post = (headers, body) => ({ method: 'POST', headers: { origin: ORIGIN, ...headers }, rawBody: typeof body === 'string' ? body : JSON.stringify(body) });

test('course-creator: missing / malformed / expired / revoked user token => 401, downstream not called', async () => {
  const f = guardFixture({ users });
  for (const hd of [{}, { authorization: 'Token abc' }, { authorization: 'Bearer not-a-jwt' }, { authorization: 'Bearer expired.user.jwt' }, { authorization: 'Bearer revoked.user.jwt' }]) {
    const r = await f.handle(post(hd, { idea: 'x' }));
    assert.equal(r.status, 401, JSON.stringify(hd));
  }
  assert.equal(f.downstreamCalls.length, 0);
});

test('course-creator: valid authorized user proceeds; downstream ZERO_SPEND_POLICY_BLOCKED preserved; 0 provider calls', async () => {
  const f = guardFixture({ users });
  const r = await f.handle(post({ authorization: 'Bearer valid.user.jwt' }, { idea: '教我微積分', user_id: 'someone-else', role: 'owner' }));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'ZERO_SPEND_POLICY_BLOCKED');
  assert.equal(r.body.provider_called, false);
  assert.equal(f.downstreamCalls.length, 1);
  assert.equal(f.downstreamCalls[0].principal.id, 'user-1');
  assert.ok(!('user_id' in f.downstreamCalls[0].body) && !('role' in f.downstreamCalls[0].body));
  assert.equal(f.providerSpy.calls, 0);
});

test('course-creator: anonymous auth user, product unauthorized, quota exceeded rejected before downstream', async () => {
  const f = guardFixture({ users });
  assert.equal((await f.handle(post({ authorization: 'Bearer anon.user.jwt' }, { idea: 'x' }))).status, 403);
  const g = guardFixture({ users, authorized: false });
  assert.equal((await g.handle(post({ authorization: 'Bearer valid.user.jwt' }, { idea: 'x' }))).body.error, 'COURSE_CREATION_NOT_AUTHORIZED');
  const q = guardFixture({ users, quota: false });
  assert.equal((await q.handle(post({ authorization: 'Bearer valid.user.jwt' }, { idea: 'x' }))).status, 429);
  assert.equal(f.downstreamCalls.length + g.downstreamCalls.length + q.downstreamCalls.length, 0);
});

test('course-creator: browser sending internal secret or service-role token gains no authority', async () => {
  const f = guardFixture({ users });
  const a = await f.handle(post({ authorization: 'Bearer cc-internal-test' }, { idea: 'x' }));
  assert.equal(a.status, 403); assert.equal(a.body.error, 'INTERNAL_SECRET_NOT_USER_IDENTITY');
  const b = await f.handle(post({ authorization: 'Bearer ' + SR_JWT }, { idea: 'x' }));
  assert.equal(b.status, 403); assert.equal(b.body.error, 'SERVICE_ROLE_AS_USER_FORBIDDEN');
  const c = await f.handle(post({ 'x-course-creator-internal': 'cc-internal-test' }, { idea: 'x' }));
  assert.equal(c.status, 401);
  assert.equal(f.downstreamCalls.length, 0);
});

test('course-creator: M2M service identity separate from user JWT', async () => {
  const f = guardFixture({ users });
  const ok = await f.handle(post({ 'x-aivault-service-envelope': 'svc-ok' }, { idea: 'x' }));
  assert.equal(ok.body.error, 'ZERO_SPEND_POLICY_BLOCKED');
  assert.equal(f.downstreamCalls[0].principal.type, 'service');
  assert.equal((await f.handle(post({ 'x-aivault-service-envelope': 'svc-readonly' }, { idea: 'x' }))).status, 403);
  assert.equal((await f.handle(post({ 'x-aivault-service-envelope': 'bad' }, { idea: 'x' }))).status, 401);
});

test('course-creator: missing wrapper secret fails closed with 503, no downstream call', async () => {
  const f = guardFixture({ users, secret: '' });
  const r = await f.handle(post({ authorization: 'Bearer valid.user.jwt' }, { idea: 'x' }));
  assert.equal(r.status, 503); assert.equal(r.body.error, 'INTERNAL_AUTH_MISCONFIGURED');
  assert.equal(f.downstreamCalls.length, 0);
});

test('course-creator: oversized payload => 413 PAYLOAD_TOO_LARGE; excessive idea => 413; missing idea => 400', async () => {
  const f = guardFixture({ users });
  const big = JSON.stringify({ idea: 'a'.repeat(40 * 1024) });
  const r = await f.handle(post({ authorization: 'Bearer valid.user.jwt' }, big));
  assert.equal(r.status, 413); assert.equal(r.body.error, 'PAYLOAD_TOO_LARGE');
  const field = await f.handle(post({ authorization: 'Bearer valid.user.jwt' }, { idea: 'b'.repeat(2001) }));
  assert.equal(field.status, 413); assert.equal(field.body.error, 'FIELD_TOO_LARGE');
  assert.equal((await f.handle(post({ authorization: 'Bearer valid.user.jwt' }, { }))).status, 400);
  assert.equal((await f.handle(post({ authorization: 'Bearer valid.user.jwt' }, '{bad'))).status, 400);
  assert.equal(f.downstreamCalls.length, 0);
});

test('course-creator: OPTIONS preflight, unapproved origin, public health minimal, unsupported method', async () => {
  const f = guardFixture({ users });
  const pre = await f.handle({ method: 'OPTIONS', headers: { origin: ORIGIN } });
  assert.equal(pre.status, 204); assert.equal(pre.headers['Access-Control-Allow-Origin'], ORIGIN);
  const bad = await f.handle({ method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(bad.status, 403); assert.equal(bad.headers['Access-Control-Allow-Origin'], undefined);
  const badPost = await f.handle({ method: 'POST', headers: { origin: 'https://evil.example', authorization: 'Bearer valid.user.jwt' }, rawBody: '{"idea":"x"}' });
  assert.equal(badPost.status, 403); assert.equal(badPost.headers['Access-Control-Allow-Origin'], undefined);
  const health = await f.handle({ method: 'GET', headers: {} });
  assert.equal(health.status, 200);
  assert.deepEqual(Object.keys(health.body).sort(), ['service', 'status', 'success', 'version']);
  assert.ok(!JSON.stringify(health.body).includes('functions/v1'));
  assert.equal((await f.handle({ method: 'PUT', headers: {} })).status, 405);
  assert.equal(f.downstreamCalls.length, 0);
});

test('offline: zero external network calls during the whole suite', () => {
  assert.equal(networkCalls.length, 0);
  globalThis.fetch = realFetch;
});

// TASK-487-A offline test matrix for Compute Mesh admission control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  NODE_STATES, classifyNode, classifyPlatformFamily, evaluateTaskEligibility, selectSchedulableNodes,
  timingSafeEqualHex, sha256Hex, verifyCapabilityEvidence, issueAssignmentLease, reclaimExpiredLeases,
  verifyLeaseForMutation,
} from '../modules/compute-mesh-admission/admission-core.mjs';
import { createAdmissionService, createMemoryStore } from '../modules/compute-mesh-admission/admission-service.mjs';
import { evaluateCoordinatorAdmission } from '../modules/compute-mesh-admission/draft/coordinator-admission-gate-draft.ts';

const T0 = Date.parse('2026-12-26T01:00:00Z');
const digest = (c) => c.repeat(64);

function harness(start = T0) {
  let now = start;
  const store = createMemoryStore();
  const svc = createAdmissionService({ store, clock: () => now });
  return { store, svc, now: () => now, advance: (ms) => { now += ms; } };
}

let nonceSeq = 0;
function req(credential, body = {}, { ts = T0, nonce } = {}) {
  nonceSeq += 1;
  const headers = {};
  if (credential) headers.authorization = `Bearer ${credential}`;
  headers['x-aivault-node-timestamp'] = String(ts);
  headers['x-aivault-node-nonce'] = nonce ?? `nonce-${String(nonceSeq).padStart(6, '0')}-${'x'.repeat(8)}`;
  return { headers, body };
}

function trustedEvidence(nodeId, at, extra = {}) {
  return {
    evidence_version: 'capability-evidence-v1', node_id: nodeId, provenance: 'server_challenge_probe',
    observed_at: new Date(at).toISOString(), probe_digest: digest('e'),
    memory: { ram_gb: 16, provenance: 'server_challenge_probe' },
    runtime: { name: 'webgpu', available: true, provenance: 'runtime_benchmark' },
    gpu: { present: true, vram_gb: 8, provenance: 'server_challenge_probe', probe_digest: digest('f') },
    ...extra,
  };
}

async function enrollLive(h, nodeId, fp = `fingerprint-${nodeId}-0001`, nodeRow = {}) {
  const e = await h.svc.enrollNode({ nodeId, deviceFingerprint: fp, approvedBy: 'owner-server-side', nodeRow });
  assert.equal(e.status, 200);
  h.svc.recordCapabilityEvidence(nodeId, trustedEvidence(nodeId, h.now()));
  const hb = await h.svc.heartbeat(req(e.body.credential, {}, { ts: h.now() }));
  assert.equal(hb.status, 200);
  return e.body.credential;
}

// 1. Positive path
test('positive: approved enrollment returns credential once and stores only its hash', async () => {
  const h = harness();
  const e = await h.svc.enrollNode({ nodeId: 'NODE-A', deviceFingerprint: 'fingerprint-A-0001', approvedBy: 'owner' });
  assert.equal(e.status, 200);
  const cred = e.body.credential;
  assert.ok(cred.length >= 40);
  const stored = JSON.stringify(h.store.credentials);
  assert.ok(!stored.includes(cred), 'plaintext credential must not be stored');
  assert.equal(h.store.credentials[0].credential_hash, await sha256Hex(cred));
});

test('positive: enrollment without owner approval is rejected', async () => {
  const h = harness();
  const e = await h.svc.enrollNode({ nodeId: 'NODE-A', deviceFingerprint: 'fingerprint-A-0001' });
  assert.equal(e.status, 403);
  assert.equal(e.body.error, 'ENROLLMENT_APPROVAL_REQUIRED');
  assert.equal(h.store.credentials.length, 0);
});

test('positive: verified node heartbeat -> ONLINE_VERIFIED, lease assignment, high-spec scheduling', async () => {
  const h = harness();
  await enrollLive(h, 'NODE-A');
  const c = h.svc.classify('NODE-A');
  assert.equal(c.state, NODE_STATES.ONLINE_VERIFIED);
  assert.equal(c.schedulable, true);
  const sched = h.svc.schedule({ high_spec: true, min_memory_gb: 8, min_vram_gb: 4 });
  assert.deepEqual(sched.eligible.map((n) => n.node_id), ['NODE-A']);
  const cred = null; void cred;
});

test('positive: task.request issues server lease; progress and result accepted with matching lease', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  const tasks = [{ task_id: 'T1', status: 'WAITING' }];
  const r = await h.svc.requestTask(req(cred, { nodeId: 'NODE-A' }, { ts: h.now() }), { tasks, profile: { min_memory_gb: 4 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.lease_generation, 1);
  const p = await h.svc.mutateAssignment(req(cred, { task_id: 'T1', lease_id: r.body.lease_id, lease_generation: 1, progress: 50 }, { ts: h.now() }), 'progress', { tasks });
  assert.equal(p.status, 200);
  const done = await h.svc.mutateAssignment(req(cred, { task_id: 'T1', lease_id: r.body.lease_id, lease_generation: 1, result: { checksum: 1 } }, { ts: h.now() }), 'result', { tasks });
  assert.equal(done.status, 200);
  assert.equal(tasks[0].status, 'COMPLETED');
  const again = await h.svc.mutateAssignment(req(cred, { task_id: 'T1', lease_id: r.body.lease_id, lease_generation: 1, result: { checksum: 1 } }, { ts: h.now() }), 'result', { tasks });
  assert.equal(again.body.idempotent, true);
  const overwrite = await h.svc.mutateAssignment(req(cred, { task_id: 'T1', lease_id: r.body.lease_id, lease_generation: 1, result: { checksum: 2 } }, { ts: h.now() }), 'result', { tasks });
  assert.equal(overwrite.status, 409);
  assert.equal(overwrite.body.error, 'RESULT_ALREADY_VERIFIED');
});

// 2. Stale node rejection
test('stale: heartbeat older than TTL -> STALE_EXPIRED and not scheduled', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  h.advance(120_001);
  const c = h.svc.classify('NODE-A');
  assert.equal(c.state, NODE_STATES.STALE_EXPIRED);
  assert.ok(c.reasons.includes('HEARTBEAT_TTL_EXPIRED'));
  const r = await h.svc.requestTask(req(cred, {}, { ts: h.now() }), { tasks: [{ task_id: 'T1', status: 'WAITING' }] });
  assert.equal(r.status, 409);
  assert.equal(r.body.admission_state, 'STALE_EXPIRED');
});

test('stale: TTL boundary is inclusive at exactly TTL, stale just beyond', async () => {
  const h = harness();
  await enrollLive(h, 'NODE-A');
  h.advance(120_000);
  assert.equal(h.svc.classify('NODE-A').state, NODE_STATES.ONLINE_VERIFIED);
  h.advance(1);
  assert.equal(h.svc.classify('NODE-A').state, NODE_STATES.STALE_EXPIRED);
});

test('stale: null, malformed and future heartbeats are STALE_EXPIRED', () => {
  const base = { credential: { node_id: 'N', status: 'ACTIVE' }, capabilityEvidence: trustedEvidence('N', T0), nowMs: T0 };
  for (const [hb, reason] of [[null, 'HEARTBEAT_MISSING'], ['not-a-date', 'HEARTBEAT_MALFORMED'], ['12345', 'HEARTBEAT_MALFORMED'], [new Date(T0 + 31_000).toISOString(), 'HEARTBEAT_FROM_FUTURE']]) {
    const c = classifyNode({ node_id: 'N', status: 'READY' }, { ...base, registration: { enrollment_state: 'APPROVED', last_authenticated_heartbeat_at: hb } });
    assert.equal(c.state, NODE_STATES.STALE_EXPIRED, String(hb));
    assert.ok(c.reasons.includes(reason), reason);
  }
});

test('stale: expired active lease marks node STALE_EXPIRED until reclaimed; reclaim deletes nothing', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  const tasks = [{ task_id: 'T1', status: 'WAITING' }];
  const r = await h.svc.requestTask(req(cred, {}, { ts: h.now() }), { tasks });
  assert.equal(r.status, 200);
  h.advance(60_000);
  await h.svc.heartbeat(req(cred, {}, { ts: h.now() }));
  h.advance(120_001);
  await h.svc.heartbeat(req(cred, {}, { ts: h.now() }));
  const c = h.svc.classify('NODE-A');
  assert.equal(c.state, NODE_STATES.STALE_EXPIRED);
  assert.ok(c.reasons.includes('LEASE_EXPIRED'));
  const before = h.store.counts();
  const rc = h.svc.reclaimExpiredLeases();
  assert.equal(rc.reclaimed.length, 1);
  assert.equal(h.store.leases[0].status, 'EXPIRED');
  assert.deepEqual(h.store.counts(), before);
});

// 3. Device identity pollution
test('pollution: body nodeId of another node is rejected with DEVICE_IDENTITY_POLLUTION', async () => {
  const h = harness();
  const credA = await enrollLive(h, 'NODE-A');
  await enrollLive(h, 'NODE-B');
  const bBefore = h.store.bindings.get('NODE-B').last_authenticated_heartbeat_at;
  for (const body of [{ nodeId: 'NODE-B' }, { node_id: 'NODE-B' }, { node: { id: 'NODE-B' } }, { node: { node_id: 'NODE-B' } }]) {
    const r = await h.svc.heartbeat(req(credA, body, { ts: h.now() }));
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'DEVICE_IDENTITY_POLLUTION');
  }
  assert.equal(h.store.bindings.get('NODE-B').last_authenticated_heartbeat_at, bBefore);
});

test('pollution: mismatched device fingerprint is rejected (409)', async () => {
  const h = harness();
  const credA = await enrollLive(h, 'NODE-A');
  const r = await h.svc.heartbeat(req(credA, { device_fingerprint: 'fingerprint-NODE-B-0001' }, { ts: h.now() }));
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'DEVICE_IDENTITY_POLLUTION');
});

test('pollution: enrollment cannot rebind an existing node id to a different device or reuse a device', async () => {
  const h = harness();
  await h.svc.enrollNode({ nodeId: 'NODE-A', deviceFingerprint: 'fingerprint-A-0001', approvedBy: 'owner' });
  const rebind = await h.svc.enrollNode({ nodeId: 'NODE-A', deviceFingerprint: 'fingerprint-Z-9999', approvedBy: 'owner' });
  assert.equal(rebind.status, 409);
  assert.equal(rebind.body.error, 'DEVICE_IDENTITY_POLLUTION');
  const reuse = await h.svc.enrollNode({ nodeId: 'NODE-NEW', deviceFingerprint: 'fingerprint-A-0001', approvedBy: 'owner' });
  assert.equal(reuse.status, 409);
  assert.equal(h.store.bindings.get('NODE-A').device_fingerprint_hash, await sha256Hex('fingerprint-A-0001'));
});

test('pollution: anonymous frontend node.register cannot create or overwrite a node', async () => {
  const h = harness();
  await enrollLive(h, 'NODE-A');
  const before = JSON.stringify([...h.store.nodes.values()]);
  const r = await h.svc.register({ headers: {}, body: { type: 'node.register', node: { id: 'NODE-A', status: 'READY', gpu: true } } });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'ENROLLMENT_APPROVAL_REQUIRED');
  assert.equal(JSON.stringify([...h.store.nodes.values()]), before);
});

test('pollution: node A cannot progress or complete node B assignment', async () => {
  const h = harness();
  const credA = await enrollLive(h, 'NODE-A');
  const credB = await enrollLive(h, 'NODE-B');
  const tasks = [{ task_id: 'T1', status: 'WAITING' }];
  const r = await h.svc.requestTask(req(credB, {}, { ts: h.now() }), { tasks });
  assert.equal(r.status, 200);
  const p = await h.svc.mutateAssignment(req(credA, { task_id: 'T1', lease_id: r.body.lease_id, lease_generation: 1 }, { ts: h.now() }), 'progress', { tasks });
  assert.equal(p.status, 403);
  assert.equal(p.body.error, 'ASSIGNMENT_NODE_MISMATCH');
  const d = await h.svc.mutateAssignment(req(credA, { task_id: 'T1', lease_id: r.body.lease_id, lease_generation: 1, result: {} }, { ts: h.now() }), 'result', { tasks });
  assert.equal(d.status, 403);
  assert.equal(h.store.assignments[0].status, 'ASSIGNED');
});

test('pollution: classifier ignores previous normalized output (Android stays android)', () => {
  const poisoned = { platform: 'Mozilla/5.0 (Linux; Android 13; Xiaomi) AppleWebKit', capability: { aivault_compute_capability: { platform_family: 'apple_silicon' } } };
  assert.equal(classifyPlatformFamily(poisoned), 'android');
  assert.equal(classifyPlatformFamily({ platform: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), 'apple_mobile');
  assert.equal(classifyPlatformFamily({ platform: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }), 'apple_desktop');
  assert.equal(classifyPlatformFamily({ platform: 'Mozilla/5.0 (X11; Linux x86_64)' }), 'linux');
  assert.equal(classifyPlatformFamily({ platform: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), 'windows');
  assert.equal(classifyPlatformFamily({}), 'unknown');
  assert.equal(classifyPlatformFamily({ capability: { aivault_compute_capability: { platform_family: 'apple_silicon' } } }), 'unknown');
});

// 4. Replay and revocation
test('replay: duplicate nonce rejected with REPLAY_DETECTED', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  const nonce = 'replay-nonce-000000001';
  const first = await h.svc.heartbeat(req(cred, {}, { ts: h.now(), nonce }));
  assert.equal(first.status, 200);
  const second = await h.svc.heartbeat(req(cred, {}, { ts: h.now(), nonce }));
  assert.equal(second.status, 409);
  assert.equal(second.body.error, 'REPLAY_DETECTED');
});

test('replay: stale or future timestamp rejected with TIMESTAMP_OUT_OF_WINDOW; missing nonce rejected', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  for (const ts of [h.now() - 300_001, h.now() + 300_001]) {
    const r = await h.svc.heartbeat(req(cred, {}, { ts }));
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'TIMESTAMP_OUT_OF_WINDOW');
  }
  const noNonce = req(cred, {}, { ts: h.now() });
  delete noNonce.headers['x-aivault-node-nonce'];
  const r = await h.svc.heartbeat(noNonce);
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'NONCE_REQUIRED');
});

test('auth: missing, malformed, unknown credentials rejected 401', async () => {
  const h = harness();
  await enrollLive(h, 'NODE-A');
  assert.equal((await h.svc.heartbeat({ headers: {}, body: {} })).body.error, 'NODE_CREDENTIAL_REQUIRED');
  assert.equal((await h.svc.heartbeat(req('short', {}, { ts: h.now() }))).body.error, 'NODE_CREDENTIAL_REQUIRED');
  const unknown = await h.svc.heartbeat(req('A'.repeat(43), {}, { ts: h.now() }));
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.error, 'NODE_CREDENTIAL_INVALID');
});

test('auth: revoked credential blocks heartbeat, task.request and result even if DB says READY', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  const tasks = [{ task_id: 'T1', status: 'WAITING' }];
  const lease = await h.svc.requestTask(req(cred, {}, { ts: h.now() }), { tasks });
  h.svc.revokeNode({ nodeId: 'NODE-A', reason: 'test' });
  assert.equal(h.store.nodes.get('NODE-A').status, 'READY');
  for (const r of [
    await h.svc.heartbeat(req(cred, {}, { ts: h.now() })),
    await h.svc.requestTask(req(cred, {}, { ts: h.now() }), { tasks }),
    await h.svc.mutateAssignment(req(cred, { task_id: 'T1', lease_id: lease.body.lease_id, lease_generation: 1 }, { ts: h.now() }), 'result', { tasks }),
  ]) {
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'NODE_CREDENTIAL_REVOKED');
  }
  assert.equal(h.svc.classify('NODE-A').state, NODE_STATES.UNVERIFIABLE);
});

test('auth: expired credential rejected; rotation revokes old version and keeps binding', async () => {
  const h = harness();
  const e = await h.svc.enrollNode({ nodeId: 'NODE-A', deviceFingerprint: 'fingerprint-A-0001', approvedBy: 'owner', expiresAt: new Date(T0 + 1000).toISOString() });
  h.advance(1001);
  const r = await h.svc.heartbeat(req(e.body.credential, {}, { ts: h.now() }));
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'NODE_CREDENTIAL_EXPIRED');

  const h2 = harness();
  const first = await h2.svc.enrollNode({ nodeId: 'NODE-A', deviceFingerprint: 'fingerprint-A-0001', approvedBy: 'owner' });
  const rot = await h2.svc.rotateCredential({ nodeId: 'NODE-A', approvedBy: 'owner' });
  assert.equal(rot.status, 200);
  assert.equal(rot.body.credential_version, 2);
  assert.equal((await h2.svc.heartbeat(req(first.body.credential, {}, { ts: h2.now() }))).body.error, 'NODE_CREDENTIAL_REVOKED');
  assert.equal((await h2.svc.heartbeat(req(rot.body.credential, {}, { ts: h2.now() }))).status, 200);
  assert.equal(h2.store.bindings.get('NODE-A').device_fingerprint_hash, await sha256Hex('fingerprint-A-0001'));
});

test('auth: constant-time hex comparison behaves correctly', () => {
  assert.equal(timingSafeEqualHex('a'.repeat(64), 'a'.repeat(64)), true);
  assert.equal(timingSafeEqualHex('a'.repeat(64), 'a'.repeat(63) + 'b'), false);
  assert.equal(timingSafeEqualHex('a'.repeat(64), 'a'.repeat(10)), false);
  assert.equal(timingSafeEqualHex(null, 'a'), false);
});

test('lease: stale generation, missing generation, fenced older lease and expired lease rejected', () => {
  const lease = { lease_id: 'L1', task_id: 'T1', node_id: 'N', lease_generation: 1, status: 'ACTIVE', lease_expires_at: new Date(T0 + 1000).toISOString() };
  assert.equal(verifyLeaseForMutation({ lease, nodeId: 'N', presentedGeneration: 1, nowMs: T0 }).ok, true);
  assert.equal(verifyLeaseForMutation({ lease, nodeId: 'N', presentedGeneration: undefined, nowMs: T0 }).code, 'LEASE_GENERATION_STALE');
  assert.equal(verifyLeaseForMutation({ lease, nodeId: 'N', presentedGeneration: 2, nowMs: T0 }).code, 'LEASE_GENERATION_STALE');
  const newer = { ...lease, lease_id: 'L2', lease_generation: 2 };
  assert.equal(verifyLeaseForMutation({ lease, taskLeases: [lease, newer], nodeId: 'N', presentedGeneration: 1, nowMs: T0 }).code, 'LEASE_GENERATION_FENCED');
  assert.equal(verifyLeaseForMutation({ lease, nodeId: 'N', presentedGeneration: 1, nowMs: T0 + 1000 }).code, 'LEASE_EXPIRED');
  assert.equal(verifyLeaseForMutation({ lease, nodeId: 'N', presentedGeneration: 1, taskStatus: 'CANCELLED', nowMs: T0 }).code, 'TASK_NOT_ACTIVE');
});

test('lease: single active lease per task and per node; reissue after expiry bumps generation', () => {
  const a = issueAssignmentLease({ taskId: 'T1', nodeId: 'N1', existingLeases: [], nowMs: T0 });
  assert.equal(a.ok, true);
  assert.equal(issueAssignmentLease({ taskId: 'T1', nodeId: 'N2', existingLeases: [a.lease], nowMs: T0 }).code, 'LEASE_ALREADY_ACTIVE');
  assert.equal(issueAssignmentLease({ taskId: 'T2', nodeId: 'N1', existingLeases: [a.lease], nowMs: T0 }).code, 'NODE_HAS_ACTIVE_LEASE');
  const later = T0 + 180_001;
  const rc = reclaimExpiredLeases([a.lease], later);
  assert.equal(rc.leases.length, 1);
  const b = issueAssignmentLease({ taskId: 'T1', nodeId: 'N2', existingLeases: rc.leases, nowMs: later });
  assert.equal(b.lease.lease_generation, 2);
});

// 5. Forged capability claims
test('capability: bare self-declared gpu/ram claims are UNVERIFIABLE and excluded from high-spec', async () => {
  const h = harness();
  const e = await h.svc.enrollNode({ nodeId: 'NODE-A', deviceFingerprint: 'fingerprint-A-0001', approvedBy: 'owner', nodeRow: { gpu: true, memory_gb: 64 } });
  const cred = e.body.credential;
  await h.svc.heartbeat(req(cred, { capability_evidence: { ...trustedEvidence('NODE-A', h.now()), provenance: 'server_challenge_probe' } }, { ts: h.now() }));
  const c = h.svc.classify('NODE-A');
  assert.equal(c.state, NODE_STATES.UNVERIFIABLE);
  assert.ok(c.reasons.includes('CAPABILITY_EVIDENCE_SELF_DECLARED'));
  const sched = h.svc.schedule({ high_spec: true });
  assert.equal(sched.eligible.length, 0);
  assert.equal(sched.no_capacity, true);
});

test('capability: missing, expired, future, malformed, mismatched-node and unknown-digest evidence rejected', () => {
  const ok = trustedEvidence('N', T0);
  const digests = new Set([digest('e')]);
  assert.equal(verifyCapabilityEvidence(ok, { nodeId: 'N', nowMs: T0, storedProbeDigests: digests }).verified, true);
  const cases = [
    [null, 'CAPABILITY_EVIDENCE_MISSING'],
    [{ ...ok, observed_at: new Date(T0 - 86_400_001).toISOString() }, 'CAPABILITY_EVIDENCE_EXPIRED'],
    [{ ...ok, observed_at: new Date(T0 + 60_000).toISOString() }, 'CAPABILITY_EVIDENCE_FROM_FUTURE'],
    [{ ...ok, probe_digest: 'xyz' }, 'CAPABILITY_PROBE_DIGEST_INVALID'],
    [{ ...ok, probe_digest: digest('9') }, 'CAPABILITY_PROBE_DIGEST_UNKNOWN'],
    [{ ...ok, node_id: 'OTHER' }, 'CAPABILITY_EVIDENCE_NODE_MISMATCH'],
    [{ ...ok, memory: { ram_gb: 64, provenance: 'client_reported' } }, 'MEMORY_EVIDENCE_MISSING'],
    [{ ...ok, runtime: { name: 'cuda', available: false, provenance: 'runtime_benchmark' } }, 'RUNTIME_EVIDENCE_MISSING'],
  ];
  for (const [ev, reason] of cases) {
    const v = verifyCapabilityEvidence(ev, { nodeId: 'N', nowMs: T0, storedProbeDigests: digests });
    assert.equal(v.verified, false, reason);
    assert.ok(v.reasons.includes(reason), reason);
  }
});

test('capability: verified CPU evidence is schedulable for normal work but not high-spec GPU work; NULL memory fails min memory', () => {
  const cpu = trustedEvidence('N', T0, { gpu: { present: false }, runtime: { name: 'cpu', available: true, provenance: 'runtime_benchmark' } });
  const ctx = { credential: { node_id: 'N', status: 'ACTIVE' }, registration: { enrollment_state: 'APPROVED', last_authenticated_heartbeat_at: new Date(T0).toISOString() }, capabilityEvidence: cpu, nowMs: T0 };
  const c = classifyNode({ node_id: 'N', status: 'READY' }, ctx);
  assert.equal(c.state, NODE_STATES.ONLINE_VERIFIED);
  assert.equal(evaluateTaskEligibility(c, {}).eligible, true);
  const hi = evaluateTaskEligibility(c, { requires_gpu: true });
  assert.equal(hi.eligible, false);
  assert.ok(hi.reasons.includes('HIGH_SPEC_GPU_EVIDENCE_UNVERIFIED'));
  const noMem = classifyNode({ node_id: 'N' }, { ...ctx, capabilityEvidence: { ...cpu, memory: null } });
  assert.equal(noMem.state, NODE_STATES.UNVERIFIABLE);
});

test('capability: client heartbeat cannot overwrite server-recorded trusted evidence', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  await h.svc.heartbeat(req(cred, { capability_evidence: { gpu: true, provenance: 'client_reported' } }, { ts: h.now() }));
  assert.equal(h.store.evidence.get('NODE-A').provenance, 'server_challenge_probe');
  assert.equal(h.svc.classify('NODE-A').state, NODE_STATES.ONLINE_VERIFIED);
});

// 6. DB READY anti-misclassification
test('READY guard: DB READY + stale heartbeat is STALE_EXPIRED; DB READY + no credential is UNVERIFIABLE', () => {
  const staleReady = classifyNode({ node_id: 'GPU-NODE-FC68AFF7', status: 'READY', available: true, last_seen: '2026-11-22T23:16:13Z' }, {
    credential: { node_id: 'GPU-NODE-FC68AFF7', status: 'ACTIVE' },
    registration: { enrollment_state: 'APPROVED', last_authenticated_heartbeat_at: '2026-11-22T23:16:13Z' },
    capabilityEvidence: trustedEvidence('GPU-NODE-FC68AFF7', T0), nowMs: T0,
  });
  assert.equal(staleReady.state, NODE_STATES.STALE_EXPIRED);
  assert.equal(staleReady.db_ready_but_not_live, true);
  const legacyReady = classifyNode({ node_id: 'LEGACY', status: 'READY', available: true, last_seen: new Date(T0).toISOString() }, { credential: null, registration: null, capabilityEvidence: null, nowMs: T0 });
  assert.equal(legacyReady.state, NODE_STATES.UNVERIFIABLE);
  assert.equal(legacyReady.schedulable, false);
});

test('READY guard: fresh unauthenticated last_seen on legacy row does not make it live', () => {
  const c = classifyNode({ node_id: 'LEGACY', status: 'READY', available: true, last_seen: new Date(T0).toISOString() }, {
    credential: { node_id: 'LEGACY', status: 'ACTIVE' },
    registration: { enrollment_state: 'APPROVED', last_authenticated_heartbeat_at: null },
    capabilityEvidence: trustedEvidence('LEGACY', T0), nowMs: T0,
  });
  assert.equal(c.state, NODE_STATES.STALE_EXPIRED);
  assert.ok(c.reasons.includes('HEARTBEAT_MISSING'));
});

test('READY guard: scheduler filters 11 stale READY legacy nodes and never ranks ineligible nodes', () => {
  const entries = Array.from({ length: 11 }, (_, i) => ({
    node: { node_id: `GPU-NODE-${i}`, status: 'READY', available: true, memory_gb: null },
    credential: null, registration: null, capabilityEvidence: null, score: 100 - i,
  }));
  entries.push({ node: { node_id: 'GOOD', status: 'RUNNING' }, credential: { node_id: 'GOOD', status: 'ACTIVE' }, registration: { enrollment_state: 'APPROVED', last_authenticated_heartbeat_at: new Date(T0).toISOString() }, capabilityEvidence: trustedEvidence('GOOD', T0), score: 1 });
  const out = selectSchedulableNodes(entries, { min_memory_gb: 1 }, { nowMs: T0 });
  assert.deepEqual(out.eligible.map((n) => n.node_id), ['GOOD']);
  assert.equal(out.rejected.length, 11);
  assert.ok(out.rejected.every((r) => r.state === NODE_STATES.UNVERIFIABLE));
  const empty = selectSchedulableNodes(entries.slice(0, 11), {}, { nowMs: T0 });
  assert.equal(empty.no_capacity, true);
});

test('classification: every node gets exactly one of the three states', () => {
  const states = new Set(Object.values(NODE_STATES));
  const samples = [
    classifyNode({ node_id: 'X' }, { nowMs: T0 }),
    classifyNode({ node_id: 'X', status: 'READY' }, { credential: { node_id: 'X', status: 'REVOKED' }, nowMs: T0 }),
  ];
  for (const s of samples) assert.ok(states.has(s.state));
});

// 7. Zero deletion of historical records
test('history: revocation, expiry reclaim and failed requests never remove nodes, assignments or leases', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  await enrollLive(h, 'NODE-B');
  const tasks = [{ task_id: 'T1', status: 'WAITING' }];
  await h.svc.requestTask(req(cred, {}, { ts: h.now() }), { tasks });
  const before = h.store.counts();
  h.advance(200_000);
  h.svc.reclaimExpiredLeases();
  h.svc.revokeNode({ nodeId: 'NODE-B' });
  await h.svc.heartbeat(req(cred, { nodeId: 'NODE-B' }, { ts: h.now() }));
  const after = h.store.counts();
  assert.deepEqual(after, before);
  assert.equal(h.store.assignments.length, 1);
  assert.equal(h.store.leases[0].status, 'EXPIRED');
});

test('history: module sources and SQL drafts contain no DELETE and no DROP of compute_mesh_* tables', () => {
  const dir = new URL('../modules/compute-mesh-admission/', import.meta.url);
  const files = ['admission-core.mjs', 'admission-service.mjs', 'draft/coordinator-admission-gate-draft.ts',
    ...readdirSync(new URL('sql/', dir)).map((f) => `sql/${f}`)];
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    const deletes = src.match(/\b\w+\.delete\s*\(/g) || [];
    assert.ok(deletes.every((d) => d.startsWith('nonces.delete(')), `${f} calls .delete(`);
    assert.ok(!/^\s*DELETE\s+FROM/im.test(src), `${f} has DELETE FROM`);
    assert.ok(!/^\s*TRUNCATE/im.test(src), `${f} has TRUNCATE`);
    assert.ok(!/^\s*DROP\s+(TABLE|SCHEMA)/im.test(src), `${f} has active DROP`);
    assert.ok(!/DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(src), `${f} disables RLS`);
    assert.ok(!/(ALTER|DROP)\s+TABLE\s+(IF\s+EXISTS\s+)?(public\.)?compute_mesh_/i.test(src), `${f} alters compute_mesh_*`);
  }
  // Map.delete on the transient nonce cache is the only removal and is not history.
  const svcSrc = readFileSync(new URL('admission-service.mjs', dir), 'utf8');
  const removals = svcSrc.match(/\b\w+\.delete\(/g) || [];
  assert.deepEqual(removals, ['nonces.delete(']);
});

// Draft gate: shadow mode never blocks; enforce mode applies decisions.
test('draft gate: shadow mode reports would_allow=false but does not block; enforce blocks', async () => {
  const h = harness();
  await enrollLive(h, 'NODE-A');
  const shadow = await evaluateCoordinatorAdmission({ headers: {}, body: { type: 'task.request', nodeId: 'NODE-A' }, store: h.store, nowMs: h.now() });
  assert.equal(shadow.allowed, true);
  assert.equal(shadow.would_allow, false);
  assert.equal(shadow.code, 'NODE_CREDENTIAL_REQUIRED');
  const enforce = await evaluateCoordinatorAdmission({ headers: {}, body: { type: 'task.request', nodeId: 'NODE-A' }, store: h.store, nowMs: h.now(), mode: 'enforce' });
  assert.equal(enforce.allowed, false);
  assert.equal(enforce.status, 401);
  const reg = await evaluateCoordinatorAdmission({ headers: {}, body: { type: 'node.register', node: { id: 'X' } }, store: h.store, nowMs: h.now(), mode: 'enforce' });
  assert.equal(reg.code, 'ENROLLMENT_APPROVAL_REQUIRED');
});

test('draft gate: authenticated fresh verified node would be allowed for task.request', async () => {
  const h = harness();
  const cred = await enrollLive(h, 'NODE-A');
  const r = req(cred, { type: 'task.request' }, { ts: h.now() });
  const d = await evaluateCoordinatorAdmission({ headers: r.headers, body: r.body, store: h.store, node: h.store.nodes.get('NODE-A'), capabilityEvidence: h.store.evidence.get('NODE-A'), nowMs: h.now(), mode: 'enforce' });
  assert.equal(d.allowed, true);
  assert.equal(d.admission_state, 'ONLINE_VERIFIED');
  const pollute = req(cred, { type: 'node.heartbeat', nodeId: 'NODE-B' }, { ts: h.now() });
  const p = await evaluateCoordinatorAdmission({ headers: pollute.headers, body: pollute.body, store: h.store, nowMs: h.now(), mode: 'enforce' });
  assert.equal(p.status, 403);
  assert.equal(p.code, 'DEVICE_IDENTITY_POLLUTION');
});

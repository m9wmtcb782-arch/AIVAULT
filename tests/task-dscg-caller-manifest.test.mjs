import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (i) => { external.push(String(i)); throw new Error('EXTERNAL_NETWORK_FORBIDDEN_IN_TEST'); };

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('modules/compute-mesh-client-migration/dark-star-compute-and-bridge-caller-manifest.json', root), 'utf8'));
const REQUIRED = ['target', 'source_ref', 'file', 'lines', 'caller_type', 'current_headers', 'risk_level', 'migration_action'];
const TOKEN = /dark-star-compute|aivault-ai-bridge|ai-bridge|ai_bridge|BRIDGE/i;

function sourceLines(ref, file) {
  if (ref === 'origin/main') {
    try { return execFileSync('git', ['show', 'origin/main:' + file], { cwd: root, encoding: 'utf8' }).split('\n'); } catch { /* fall through */ }
  }
  if (ref === 'pr-488-mirror') {
    try { return execFileSync('git', ['show', 'origin/reconcile/deployed-edge-source-20261226:' + file], { cwd: root, encoding: 'utf8' }).split('\n'); } catch { return null; }
  }
  const p = new URL(file, root);
  return existsSync(p) ? readFileSync(p, 'utf8').split('\n') : null;
}

test('manifest top-level schema', () => {
  for (const k of ['origin_main_callers', 'pr488_mirror_callers', 'summary', 'external_callers']) assert.ok(k in manifest, k);
  assert.ok(Array.isArray(manifest.origin_main_callers));
  assert.ok(Array.isArray(manifest.pr488_mirror_callers));
  assert.equal(manifest.external_callers.status, 'NOT VERIFIED');
});

test('every caller entry has required fields and valid enums', () => {
  for (const e of [...manifest.origin_main_callers, ...manifest.pr488_mirror_callers]) {
    for (const k of REQUIRED) assert.ok(k in e, e.file + ' missing ' + k);
    assert.ok(['dark-star-compute', 'aivault-ai-bridge', 'ai-bridge'].includes(e.target), e.target);
    assert.ok(['origin/main', 'pr-488-mirror'].includes(e.source_ref));
    assert.ok(Array.isArray(e.lines) && e.lines.length > 0 && e.lines.every((n) => Number.isInteger(n) && n >= 1));
    assert.ok(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].includes(e.risk_level));
  }
});

test('origin/main caller files exist and listed lines contain the target token', () => {
  for (const e of manifest.origin_main_callers) {
    assert.ok(existsSync(new URL(e.file, root)), e.file);
    const lines = sourceLines('origin/main', e.file);
    assert.ok(lines, e.file);
    for (const n of e.lines) {
      assert.ok(n <= lines.length, e.file + ':' + n);
      assert.match(lines[n - 1], TOKEN, e.file + ':' + n + ' => ' + lines[n - 1].slice(0, 120));
    }
  }
});

test('reference lists: listed lines exist and contain the token', () => {
  for (const e of [...(manifest.origin_main_references_not_callers || []), ...(manifest.pr488_mirror_only_references_not_callers || [])]) {
    const lines = sourceLines(e.source_ref, e.file);
    if (!lines) continue; // PR #488 mirror ref may be unavailable in some checkouts
    for (const n of e.lines) assert.match(lines[n - 1] || '', /dark-star-compute|ai-bridge|ai_bridge/i, e.file + ':' + n);
  }
});

test('summary counts match array lengths', () => {
  const s = manifest.summary;
  assert.equal(s.origin_main_callers_total, manifest.origin_main_callers.length);
  assert.equal(s.pr488_mirror_callers_total, manifest.pr488_mirror_callers.length);
  assert.equal(s.origin_main_callers_dark_star_compute, manifest.origin_main_callers.filter((e) => e.target === 'dark-star-compute').length);
  assert.equal(s.origin_main_callers_ai_bridge, manifest.origin_main_callers.filter((e) => e.target !== 'dark-star-compute').length);
  const risk = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const e of [...manifest.origin_main_callers, ...manifest.pr488_mirror_callers]) risk[e.risk_level]++;
  assert.deepEqual(s.by_risk, risk);
});

test('offline: zero external network calls', () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});

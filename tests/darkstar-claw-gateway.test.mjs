import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateConfig, evaluateToolRequest, DEFAULT_CONFIG } from '../modules/darkstar-claw-gateway/config.mjs';
import { ClawGateway, sessionKey } from '../modules/darkstar-claw-gateway/gateway.mjs';
import { MemoryStore } from '../modules/darkstar-claw-gateway/memory-store.mjs';
import { parseSkillMarkdown, executeSkill } from '../modules/darkstar-claw-gateway/skill-loader.mjs';
import { routeModel } from '../modules/darkstar-claw-gateway/model-router.mjs';
import { createChannelRouter } from '../modules/darkstar-claw-gateway/channel-router.mjs';

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (i) => { external.push(String(i)); throw new Error('EXTERNAL_NETWORK_FORBIDDEN_IN_TEST'); };
const here = path.dirname(fileURLToPath(import.meta.url));

test('config: default is valid, loopback, exec ask, darkstar primary', () => {
  const v = validateConfig({});
  assert.equal(v.ok, true, v.errors.join(','));
  assert.equal(v.config.gateway.host, '127.0.0.1');
  assert.equal(v.config.tools.exec.mode, 'ask');
  assert.equal(v.config.agents.list[0].id, 'darkstar');
  assert.equal(DEFAULT_CONFIG.models.ollama.threads, 2);
});

test('config: non-loopback without token refuses startup; with token allowed', () => {
  for (const host of ['0.0.0.0', '192.168.1.20']) {
    const g = new ClawGateway({ gateway: { host } });
    const s = g.start();
    assert.equal(s.ok, false);
    assert.equal(s.code, 'NON_LOOPBACK_TOKEN_REQUIRED');
    const empty = new ClawGateway({ gateway: { host }, auth: { token: '   ' } }).start();
    assert.equal(empty.code, 'NON_LOOPBACK_TOKEN_REQUIRED');
  }
  const ok = new ClawGateway({ gateway: { host: '0.0.0.0' }, authToken: 'local-test-token-not-a-secret' }).start();
  assert.equal(ok.ok, true);
});

test('sessions are isolated per agent/channel/sender; subagent allowlist enforced', () => {
  const g = new ClawGateway({ agents: { list: [
    { id: 'darkstar', subagents: { allowAgents: ['helper'] } },
    { id: 'helper', subagents: { allowAgents: [] } },
    { id: 'other', subagents: { allowAgents: [] } },
  ] } });
  assert.equal(g.start().ok, true);
  const a = g.openSession({ agentId: 'darkstar', channel: 'web-local', senderId: 'u1' });
  const b = g.openSession({ agentId: 'darkstar', channel: 'telegram', senderId: 'u1' });
  const c = g.openSession({ agentId: 'darkstar', channel: 'web-local', senderId: 'u2' });
  assert.notEqual(a.session.key, b.session.key);
  assert.notEqual(a.session.key, c.session.key);
  assert.equal(sessionKey({ agentId: 'darkstar', channel: 'web-local', senderId: 'u1' }), a.session.key);
  assert.equal(g.delegate('darkstar', 'helper').allowed, true);
  assert.equal(g.delegate('darkstar', 'other').code, 'SUBAGENT_NOT_ALLOWED');
  assert.equal(g.delegate('helper', 'darkstar').code, 'SUBAGENT_NOT_ALLOWED');
  assert.equal(g.stop().running, false);
  assert.equal(g.openSession({ agentId: 'darkstar', channel: 'web-local', senderId: 'u1' }).code, 'GATEWAY_NOT_RUNNING');
});

test('tools.exec.mode ask blocks exec and external writes until explicit approval', () => {
  const cfg = validateConfig({}).config;
  for (const kind of ['exec', 'shell', 'command', 'external-write']) {
    const r = evaluateToolRequest(cfg, { kind });
    assert.equal(r.allowed, false, kind);
    assert.equal(r.status, 'APPROVAL_REQUIRED', kind);
  }
  const approved = evaluateToolRequest(cfg, { kind: 'exec' }, { approved: true, decisionId: 'decision-0001' });
  assert.equal(approved.allowed, true);
  const outside = evaluateToolRequest(cfg, { kind: 'external-write', writesOutsideWorkspace: true }, { approved: true, decisionId: 'decision-0001' });
  assert.equal(outside.code, 'SANDBOX_EXTERNAL_WRITE_BLOCKED');
  assert.equal(evaluateToolRequest(cfg, { kind: 'read' }).allowed, true);
});

test('memory store: markdown and jsonl, isolation, traversal blocked', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claw-mem-'));
  try {
    const m = new MemoryStore(root);
    m.writeMemory('darkstar', '# 記憶\n');
    assert.equal(m.readMemory('darkstar'), '# 記憶\n');
    m.writeDailyNote('darkstar', '2026-12-26', 'daily');
    assert.equal(m.readDailyNote('darkstar', '2026-12-26'), 'daily');
    m.appendSession('darkstar', 's1', { role: 'user', text: 'hi' });
    assert.equal(m.readSession('darkstar', 's1').length, 1);
    assert.equal(m.readMemory('helper'), '');
    assert.throws(() => m.resolveAgentPath('darkstar', '../helper/MEMORY.md'), /PATH_TRAVERSAL_BLOCKED/);
    assert.throws(() => m.resolveAgentPath('darkstar', '/etc/passwd'), /PATH_TRAVERSAL_BLOCKED/);
    assert.throws(() => m.appendSession('darkstar', '../../x', {}), /PATH_TRAVERSAL_BLOCKED/);
    assert.throws(() => m.agentDir('../x'), /INVALID_AGENT_ID/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SOUL.md loads and skill loader parses metadata without executing', () => {
  const soul = fs.readFileSync(path.join(here, '../modules/darkstar-claw-gateway/personas/darkstar/SOUL.md'), 'utf8');
  for (const s of ['暗星', 'AIVAULT 開創者', 'CONFIRMED', 'NOT VERIFIED', 'REQUIRES TEST', 'BLOCKED', 'ZERO_SPEND_POLICY']) assert.ok(soul.includes(s), s);
  const skill = ['---', 'name: demo', 'description: demo skill', 'metadata:', '  requiresEnv: [DEMO_TOKEN]', '  permissions: [read]', '---', '# Demo', '```bash', 'echo hi', '```', ''].join('\n');
  const parsed = parseSkillMarkdown(skill);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.skill.name, 'demo');
  assert.equal(parsed.skill.description, 'demo skill');
  assert.deepEqual(parsed.skill.metadata.requiresEnv, ['DEMO_TOKEN']);
  assert.deepEqual(parsed.skill.metadata.permissions, ['read']);
  assert.ok(parsed.skill.flags.includes('EXECUTABLE_BLOCK_UNVERIFIED'));
  assert.equal(parsed.skill.executable, false);
  assert.equal(executeSkill().code, 'SKILL_EXECUTION_DISABLED');
  assert.equal(parseSkillMarkdown('name: x').code, 'FRONTMATTER_MISSING');
  assert.equal(parseSkillMarkdown('---\nname demo\n---\nbody').code, 'FRONTMATTER_MALFORMED');
});

test('model router: free-first order, mac guard, mesh verification, zero spend, quota exhausted', async () => {
  const calls = [];
  const ok = (name) => async () => { calls.push(name); return { ok: true, output: name }; };
  const base = {
    ollama: { enabled: true, infer: ok('ollama') },
    computeMesh: { enabled: true, nodes: [{ id: 'n1', liveness: 'ONLINE_VERIFIED' }], infer: ok('mesh') },
    groq: { enabled: true, freeTier: true, quotaRemaining: 5, infer: ok('groq') },
    gemini: { enabled: true, freeTier: true, quotaRemaining: 5, infer: ok('gemini') },
  };
  const r1 = await routeModel({}, base, { freeMemoryRatio: 0.8, swapUsedMb: 10 });
  assert.equal(r1.provider, 'ollama');
  assert.equal(r1.threads, 2);

  const low = await routeModel({}, base, { freeMemoryRatio: 0.1, swapUsedMb: 10 });
  assert.equal(low.provider, 'compute-mesh');
  assert.ok(low.trace.some((t) => t.result === 'LOCAL_RESOURCE_BACKOFF'));

  const swap = await routeModel({}, { ...base, computeMesh: { enabled: true, nodes: [{ id: 'stale', liveness: 'STALE_EXPIRED' }], infer: ok('mesh') } }, { freeMemoryRatio: 0.9, swapUsedMb: 800 });
  assert.equal(swap.provider, 'groq');
  assert.ok(swap.trace.some((t) => t.provider === 'compute-mesh' && t.result === 'NO_VERIFIED_ONLINE_NODE'));

  const paid = await routeModel({ provider: 'openai', paid: true }, base, {});
  assert.equal(paid.code, 'ZERO_SPEND_POLICY_BLOCKED');

  const exhausted = await routeModel({}, {
    ollama: { enabled: true, infer: async () => ({ ok: false }) },
    computeMesh: { enabled: true, nodes: [{ id: 'u', liveness: 'UNVERIFIABLE' }] },
    groq: { enabled: true, freeTier: true, quotaRemaining: 0, infer: ok('groq') },
    gemini: { enabled: false, paid: true, infer: ok('gemini') },
    openai: { enabled: true, paid: true, infer: ok('openai') },
  }, {});
  assert.equal(exhausted.code, 'QUOTA_EXHAUSTED');
  assert.equal(exhausted.paid_fallback, false);
  assert.ok(!calls.includes('openai'));
  assert.ok(Array.isArray(exhausted.trace) && exhausted.trace.length >= 3);
});

test('channel router: fail-closed allowlist and no secret leakage', () => {
  const secretValue = 'super-secret-value-should-not-leak';
  const router = createChannelRouter({
    channels: {
      'web-local': { enabled: true, allowFrom: ['local-user'] },
      telegram: { enabled: true, allowFrom: ['tg-1'], tokenSecretName: 'TELEGRAM_BOT_TOKEN' },
      discord: { enabled: true, allowFrom: [], tokenSecretName: 'DISCORD_BOT_TOKEN' },
      line: { enabled: true, allowFrom: ['line-1'], tokenSecretName: 'LINE_CHANNEL_ACCESS_TOKEN' },
    },
    resolveSecret: () => secretValue,
  });
  assert.equal(router.route({ channel: 'web-local', senderId: 'stranger', text: 'x' }).code, 'SENDER_NOT_ALLOWLISTED');
  assert.equal(router.route({ channel: 'discord', senderId: 'anyone', text: 'x' }).code, 'SENDER_NOT_ALLOWLISTED');
  assert.equal(router.route({ channel: 'telegram', senderId: '', text: 'x' }).code, 'SENDER_NOT_ALLOWLISTED');
  for (const [channel, senderId] of [['web-local', 'local-user'], ['telegram', 'tg-1'], ['line', 'line-1']]) {
    const r = router.route({ channel, senderId, text: 'hello' });
    assert.equal(r.ok, true, channel);
    assert.equal(r.sessionKey, 'channel:' + channel + ':' + senderId);
  }
  const dump = JSON.stringify(router.diagnostics());
  assert.ok(!dump.includes(secretValue));
});

test('offline: zero external network calls', () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});

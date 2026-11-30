import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const DATA = join(ROOT, 'data/tianheng/indicators-125.json');
const MD = join(ROOT, 'data/tianheng/indicators-125.md');

function load() {
  return JSON.parse(readFileSync(DATA, 'utf8'));
}
function itemsOf(data) {
  return Array.isArray(data) ? data : (data.items || data.indicators);
}

test('125 項基準：八組人數為 15×7＋20，總數 125，代碼不重複', () => {
  const data = load();
  const items = itemsOf(data);
  assert.equal(items.length, 125);
  if (data.total != null) assert.equal(data.total, 125);
  const groups = [];
  for (const it of items) {
    const g = it.group || it.group_name;
    if (!groups.includes(g)) groups.push(g);
  }
  assert.equal(groups.length, 8);
  assert.deepEqual(groups.map((g) => items.filter((it) => (it.group || it.group_name) === g).length), [15, 15, 15, 15, 15, 15, 15, 20]);
  const codes = items.map((x) => x.code);
  assert.equal(new Set(codes).size, 125);
  const expected = [];
  for (const [g, n] of [[1, 15], [2, 15], [3, 15], [4, 15], [5, 15], [6, 15], [7, 15], [8, 20]]) {
    for (let i = 1; i <= n; i++) expected.push(`${String(g).padStart(2, '0')}-${String(i).padStart(2, '0')}`);
  }
  assert.deepEqual(codes, expected);
  assert.notEqual(items.length, 94);
});

test('125 項代碼與名稱與正式清單原文一致，欄位為 code/name/group/status/source/notes，並接受 repo_evidence', () => {
  const data = load();
  const items = itemsOf(data);
  const md = readFileSync(MD, 'utf8');
  assert.match(md, /125項/);
  assert.match(md, /不可用94項取代或混用/);
  const fromMd = [...md.matchAll(/(\d{2}-\d{2})\s+([^|\n]+)/g)]
    .map((m) => [m[1], m[2].trim()])
    .filter(([c]) => /^(0[1-8])-/.test(c));
  assert.equal(fromMd.length, 125);
  assert.deepEqual(items.map((x) => [x.code, x.name]), fromMd);
  const allowed = new Set(['CONNECTED', 'PARTIAL', 'PARTIAL_CONNECTED', 'NOT_CONNECTED', 'HAS_DATA', 'AUDITED', 'SOURCE_CONNECTED', 'HAS_SOURCE']);
  for (const it of items) {
    for (const k of ['code', 'name', 'group', 'status', 'source', 'notes']) {
      assert.ok(k in it, `${it.code} 缺少 ${k}`);
    }
    assert.ok(allowed.has(String(it.status || '').toUpperCase()), `${it.code} 狀態不在允許值：${it.status}`);
    if ('repo_evidence' in it) {
      const ev = it.repo_evidence;
      assert.ok(ev == null || Array.isArray(ev) || (typeof ev === 'object'), `${it.code} 的 repo_evidence 應為陣列、物件或 null`);
    }
    if (String(it.status).toUpperCase() === 'NOT_CONNECTED') {
      assert.equal(it.source, null, `${it.code} 未接項目的 source 應為 null`);
    }
  }
});

test('狀態依資料檔而定，不要求全部未接，亦不寫死金額', () => {
  const items = itemsOf(load());
  assert.ok(items.some((it) => it.status !== 'NOT_CONNECTED') || items.every((it) => it.status === 'NOT_CONNECTED'));
  const statuses = new Set(items.map((it) => it.status));
  assert.ok(statuses.size >= 1);
  const raw = readFileSync(DATA, 'utf8');
  assert.equal(raw.includes('3179601069573'), false);
  assert.equal(/\b\d{10,}\b/.test(raw), false, 'JSON 不應含大額寫死數字');
});

test('網頁從 data/tianheng/indicators-125.json 讀取，可見文字為繁體中文，並區分部分接上', () => {
  const html = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  assert.match(html, /data\/tianheng\/indicators-125\.json/);
  assert.match(html, /未接官方資料/);
  assert.match(html, /已接官方資料/);
  assert.match(html, /部分接上/);
  assert.match(html, /八大資料組/);
  assert.match(html, /repo_evidence|source/);
  assert.equal(html.includes('Em Dias'), false);
  assert.equal(html.includes('Em Atraso'), false);
  assert.equal(html.includes('Ações Rápidas'), false);
  assert.equal(html.includes('Auditoria Contínua'), false);
  assert.equal(html.includes('Quick Actions'), false);
  assert.equal(html.includes('Top 12'), false);
});

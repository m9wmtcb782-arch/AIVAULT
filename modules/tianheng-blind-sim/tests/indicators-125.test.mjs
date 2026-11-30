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

test('125 項代碼與名稱與正式清單原文一致，欄位為 code/name/group/status/source/notes', () => {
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
  for (const it of items) {
    for (const k of ['code', 'name', 'group', 'status', 'source', 'notes']) {
      assert.ok(k in it, `${it.code} 缺少 ${k}`);
    }
  }
});

test('本檔在對應來源完成前全部為 NOT_CONNECTED，不寫死金額', () => {
  const items = itemsOf(load());
  assert.ok(items.every((it) => it.status === 'NOT_CONNECTED'));
  const raw = readFileSync(DATA, 'utf8');
  assert.equal(raw.includes('3179601069573'), false);
  assert.equal(/\b\d{10,}\b/.test(raw), false, 'JSON 不應含大額寫死數字');
});

test('網頁從 data/tianheng/indicators-125.json 讀取，可見文字為繁體中文', () => {
  const html = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  assert.match(html, /data\/tianheng\/indicators-125\.json/);
  assert.match(html, /未接官方資料/);
  assert.match(html, /已接官方資料/);
  assert.match(html, /八大資料組/);
  assert.equal(html.includes('Em Dias'), false);
  assert.equal(html.includes('Em Atraso'), false);
  assert.equal(html.includes('Ações Rápidas'), false);
  assert.equal(html.includes('Auditoria Contínua'), false);
  assert.equal(html.includes('Quick Actions'), false);
  assert.equal(html.includes('Top 12'), false);
});

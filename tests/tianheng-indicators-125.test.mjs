// node --test tests/tianheng-indicators-125.test.mjs
// 天衡 125 項國家財政審計指標：數量、代碼唯一、分組 15x7+20、名稱與正式清單逐字一致、狀態與來源一致性、倉庫證據真實存在。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const doc = JSON.parse(read('data/tianheng/indicators-125.json'));
const items = doc.items;
const EXPECTED = { '01': 15, '02': 15, '03': 15, '04': 15, '05': 15, '06': 15, '07': 15, '08': 20 };
const STATUSES = new Set(['CONNECTED', 'PARTIAL', 'NOT_CONNECTED']);

test('exactly 125 items', () => assert.equal(items.length, 125));

test('codes are unique and well-formed', () => {
  assert.equal(new Set(items.map((i) => i.code)).size, 125);
  for (const i of items) {
    assert.match(i.code, /^\d\d-\d\d$/);
    assert.equal(i.code.slice(0, 2), i.group, `${i.code} group mismatch`);
  }
});

test('group counts are 15 x 7 + 20', () => {
  const c = {};
  for (const i of items) c[i.group] = (c[i.group] || 0) + 1;
  assert.deepEqual(c, EXPECTED);
});

test('codes and names match the official md list verbatim, in order', () => {
  const md = read(doc.source_list);
  const official = [];
  for (const line of md.split('\n')) {
    if (!/^\d\d-\d\d /.test(line)) continue;
    for (const part of line.split('|')) {
      const s = part.trim(); const k = s.indexOf(' ');
      official.push({ code: s.slice(0, k), name: s.slice(k + 1) });
    }
  }
  assert.equal(official.length, 125);
  assert.deepEqual(items.map((i) => ({ code: i.code, name: i.name })), official);
});

test('status/source consistency', () => {
  for (const i of items) {
    assert.ok(STATUSES.has(i.status), `${i.code} bad status ${i.status}`);
    assert.equal(typeof i.notes, 'string');
    if (i.status === 'NOT_CONNECTED') {
      assert.equal(i.source, null, `${i.code} NOT_CONNECTED must not cite a source`);
    } else {
      assert.ok(Array.isArray(i.source) && i.source.length > 0, `${i.code} needs a verified source`);
      for (const s of i.source) {
        assert.match(s.url, /^https:\/\/([a-z0-9-]+\.)*gov\.tw\//, `${i.code} source must be an official gov.tw URL`);
        assert.ok(s.verified_live_at && s.verification, `${i.code} source lacks live verification record`);
      }
    }
    if (i.status === 'CONNECTED') {
      assert.ok(i.source.some((s) => s.ingested && s.repo_path), `${i.code} CONNECTED needs an ingested source`);
      assert.ok(i.repo_evidence && i.repo_evidence.length, `${i.code} CONNECTED needs repo evidence`);
    }
  }
});

test('every cited source has a VERIFIED live check in the verification log', () => {
  const log = JSON.parse(read(doc.verification_log)).checks;
  for (const i of items) for (const s of i.source || []) {
    const hits = log.filter((c) => c.key === s.verification_key && c.verdict === 'VERIFIED');
    assert.ok(hits.length, `${i.code} source ${s.id} lacks a VERIFIED check`);
  }
  assert.ok(!JSON.stringify(log).match(/api_key=[0-9a-f]{8}/i), 'verification log must not store api keys');
});

test('status_counts summary matches items', () => {
  const t = { CONNECTED: 0, PARTIAL: 0, NOT_CONNECTED: 0 };
  for (const i of items) t[i.status]++;
  assert.deepEqual(doc.status_counts.total, t);
});

test('repo evidence points at real rows / findings in the repo', () => {
  const st = JSON.parse(read('data/national-audit/parsed/AUDITREPORT-114-CENTRAL-SIMPLE-TABLES.json')).records;
  const findings = new Set(JSON.parse(read('data/national-audit/baseline/findings.json')).cases.map((c) => c.subject_key));
  for (const i of items) {
    for (const s of i.source || []) if (s.repo_path) assert.ok(fs.existsSync(path.join(root, s.repo_path)), `${i.code} missing ${s.repo_path}`);
    for (const ev of i.repo_evidence || []) {
      if (ev.source === 'ST114') {
        const rows = st.filter((r) => r.source_document.split('/').pop().startsWith(ev.source_document));
        assert.ok(rows.length, `${i.code} no rows for ${ev.source_document}`);
        for (const label of ev.rows) assert.ok(rows.some((r) => r.row_label === label || r.agency === label), `${i.code} row "${label}" not in ${ev.source_document}`);
      } else if (ev.source === 'NAO_ODS') {
        for (const f of ev.parsed_files) {
          const recs = JSON.parse(read(f)).records;
          for (const a of ev.accounts) assert.ok(recs.some((r) => r.account === a), `${i.code} account ${a} not in ${f}`);
        }
      } else if (ev.parsed_file) {
        assert.ok(JSON.parse(read(ev.parsed_file)).records.length > 0, `${i.code} empty ${ev.parsed_file}`);
      } else {
        for (const f of ev.finding_ids) assert.ok(findings.has(f), `${i.code} finding ${f} not in baseline`);
      }
    }
  }
});

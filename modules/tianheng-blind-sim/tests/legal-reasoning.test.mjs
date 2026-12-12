import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLegalAnalysis,
  createAuditLawArticle10Test
} from '../src/legal-reasoning.mjs';

test('Article 10 starter is explicitly unresolved without verified legal materials', () => {
  const result = createAuditLawArticle10Test();
  assert.equal(result.status, 'INSUFFICIENT_LEGAL_MATERIALS');
  assert.equal(result.conclusion, 'NOT_DETERMINED');
  assert.equal(result.human_review_required, true);
  assert.equal(result.engine.model_status, 'BLOCKED');
});

test('complete source plus linked fact and evidence is only ready for human review', () => {
  const result = createLegalAnalysis({
    question: '測試法律涵攝',
    laws: [{
      title: '測試法規',
      article: '第1條',
      version: '測試版本',
      effective_from: '2026-01-01',
      official_url: 'https://law.example.test/law',
      text: '測試條文原文',
      elements: [{
        description: '測試構成要件',
        fact_ids: ['F1'],
        evidence_ids: ['E1']
      }]
    }],
    facts: [{ id: 'F1', statement: '待核驗事實', evidence_ids: ['E1'] }],
    evidence: [{ id: 'E1', title: '測試證據', source_url: 'https://data.example.test/evidence', status: 'verified' }]
  });
  assert.equal(result.status, 'REQUIRES_HUMAN_REVIEW');
  assert.equal(result.syllogism.application[0].status, 'READY_FOR_HUMAN_REVIEW');
  assert.equal(result.conclusion, 'NOT_DETERMINED');
});

test('missing evidence leaves the legal element unresolved', () => {
  const result = createLegalAnalysis({
    laws: [{
      title: '測試法規',
      article: '第2條',
      version: '測試版本',
      official_url: 'https://law.example.test/law',
      text: '測試條文原文',
      elements: [{ description: '要件', fact_ids: ['F1'], evidence_ids: ['E-MISSING'] }]
    }],
    facts: [{ id: 'F1', statement: '事實' }]
  });
  assert.equal(result.status, 'INSUFFICIENT_LEGAL_MATERIALS');
  assert.equal(result.syllogism.application[0].status, 'UNRESOLVED');
  assert.deepEqual(result.review_gaps.facts_without_linked_evidence, ['F1']);
});

test('HTML-sensitive input remains data and is escaped by the report renderer', async () => {
  const { buildReportHtml } = await import('../src/pdf-report.mjs');
  const html = buildReportHtml({
    generated_at: 'test',
    report_no: 'TEST',
    sha256: 'abc',
    legal_analysis: createLegalAnalysis({
      question: '<script>alert(1)</script>'
    })
  });
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  assert.equal(html.includes('十八、法律問題、法規來源與法律涵攝工作底稿'), true);
});

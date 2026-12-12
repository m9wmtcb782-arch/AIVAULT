/**
 * Tianheng Legal Reasoning v1 — evidence-first legal analysis scaffold.
 * This module does NOT autonomously determine legality. It structures traceable
 * legal materials, facts, evidence, element mapping and review gaps.
 */
export const LEGAL_ENGINE = Object.freeze({
  name: 'tianheng-legal-reasoning-scaffold',
  version: 'tianheng-legal-v1',
  status: 'RULE_SCAFFOLD',
  model_status: 'BLOCKED',
  note: '本模組建立可追溯法律分析結構；未接入法規／裁判資料庫或付費模型，不自行生成法條內容或法律結論。'
});

const text = (v) => typeof v === 'string' ? v.trim() : '';
const arr = (v) => Array.isArray(v) ? v : [];
const unique = (xs) => [...new Set(xs)];

function sourceComplete(source) {
  return !!(text(source?.title) && text(source?.article) &&
    text(source?.version) && text(source?.official_url) &&
    text(source?.text));
}

export function createLegalAnalysis({
  question = '',
  facts = [],
  evidence = [],
  laws = [],
  cases = [],
  interpretations = [],
  arguments: counterArguments = []
} = {}) {
  const normalizedFacts = arr(facts).map((f, i) => ({
    id: text(f.id) || 'FACT-' + String(i + 1).padStart(3, '0'),
    statement: text(f.statement || f.text),
    status: f.status === 'verified' ? 'verified' : 'unverified_candidate',
    evidence_ids: unique(arr(f.evidence_ids).map(text).filter(Boolean)),
    source_ref: text(f.source_ref) || null
  })).filter((f) => f.statement);

  const normalizedEvidence = arr(evidence).map((e, i) => ({
    id: text(e.id) || 'EV-' + String(i + 1).padStart(3, '0'),
    title: text(e.title),
    source_url: text(e.source_url) || null,
    sha256: text(e.sha256) || null,
    page_or_location: text(e.page_or_location) || null,
    status: e.status === 'verified' ? 'verified' : 'not_verified'
  }));

  const normalizedLaws = arr(laws).map((law, i) => ({
    id: text(law.id) || 'LAW-' + String(i + 1).padStart(3, '0'),
    title: text(law.title),
    article: text(law.article),
    version: text(law.version),
    effective_from: text(law.effective_from) || null,
    effective_to: text(law.effective_to) || null,
    official_url: text(law.official_url),
    text: text(law.text),
    elements: arr(law.elements).map((el, j) => ({
      id: text(el.id) || 'EL-' + String(j + 1).padStart(2, '0'),
      description: text(el.description),
      fact_ids: unique(arr(el.fact_ids).map(text).filter(Boolean)),
      evidence_ids: unique(arr(el.evidence_ids).map(text).filter(Boolean))
    }))
  }));

  const lawGaps = normalizedLaws.filter((law) => !sourceComplete(law)).map((law) => ({
    law_id: law.id,
    missing: [
      !law.title && '法規名稱',
      !law.article && '條文',
      !law.version && '版本／修正日期',
      !law.official_url && '官方來源網址',
      !law.text && '條文原文'
    ].filter(Boolean)
  }));

  const evidenceIds = new Set(normalizedEvidence.map((e) => e.id));
  const factIds = new Set(normalizedFacts.map((f) => f.id));
  const elementReview = normalizedLaws.flatMap((law) => law.elements.map((el) => {
    const missingFacts = el.fact_ids.filter((id) => !factIds.has(id));
    const missingEvidence = el.evidence_ids.filter((id) => !evidenceIds.has(id));
    const linkedFacts = el.fact_ids.filter((id) => factIds.has(id));
    const linkedEvidence = el.evidence_ids.filter((id) => evidenceIds.has(id));
    return {
      law_id: law.id,
      article: law.article,
      element_id: el.id,
      element: el.description,
      fact_ids: linkedFacts,
      evidence_ids: linkedEvidence,
      missing_fact_ids: missingFacts,
      missing_evidence_ids: missingEvidence,
      status: !el.description || missingFacts.length || missingEvidence.length ||
        !linkedFacts.length || !linkedEvidence.length ? 'UNRESOLVED' : 'READY_FOR_HUMAN_REVIEW'
    };
  }));

  const missingSourceFacts = normalizedFacts.filter((f) =>
    f.evidence_ids.some((id) => !evidenceIds.has(id)) || !f.evidence_ids.length
  ).map((f) => f.id);

  const allSourcesComplete = normalizedLaws.length > 0 &&
    normalizedLaws.every(sourceComplete) &&
    normalizedLaws.every((law) => law.elements.length > 0);
  const readyElements = elementReview.filter((x) => x.status === 'READY_FOR_HUMAN_REVIEW').length;

  return {
    engine: LEGAL_ENGINE,
    status: allSourcesComplete && readyElements > 0 ? 'REQUIRES_HUMAN_REVIEW' : 'INSUFFICIENT_LEGAL_MATERIALS',
    question: text(question),
    issue: {
      legal_question: text(question),
      scope: '僅限本次提供之事實、證據、法規及裁判資料；不推定未提供的法律內容。'
    },
    legal_sources: normalizedLaws,
    case_sources: arr(cases).map((c) => ({
      title: text(c.title),
      court: text(c.court),
      case_number: text(c.case_number),
      date: text(c.date),
      official_url: text(c.official_url),
      holding: text(c.holding),
      status: text(c.official_url) && text(c.case_number) ? 'SOURCE_LINKED' : 'SOURCE_INCOMPLETE'
    })),
    facts: normalizedFacts,
    evidence: normalizedEvidence,
    interpretation: arr(interpretations).map((x) => ({
      method: text(x.method),
      position: text(x.position),
      source_ids: unique(arr(x.source_ids).map(text).filter(Boolean)),
      status: arr(x.source_ids).length ? 'USER_SUPPLIED_NEEDS_REVIEW' : 'UNSUPPORTED'
    })),
    syllogism: {
      major_premise: '待依已核驗之法規原文及構成要件建立；不得由模型補寫。',
      minor_premise: '待依已核驗事實與證據建立。',
      application: elementReview,
      legal_effect: '尚未形成法律效果結論；須先完成法規版本、要件及證據覆核。'
    },
    counter_arguments: arr(counterArguments).map((x) => ({
      position: text(x.position || x.text),
      source_ids: unique(arr(x.source_ids).map(text).filter(Boolean)),
      status: arr(x.source_ids).length ? 'USER_SUPPLIED_NEEDS_REVIEW' : 'UNSUPPORTED'
    })),
    review_gaps: {
      incomplete_law_sources: lawGaps,
      facts_without_linked_evidence: missingSourceFacts,
      unresolved_elements: elementReview.filter((x) => x.status === 'UNRESOLVED').map((x) => ({
        law_id: x.law_id, element_id: x.element_id,
        missing_fact_ids: x.missing_fact_ids,
        missing_evidence_ids: x.missing_evidence_ids
      })),
      cases_without_official_trace: arr(cases).filter((c) => !text(c.official_url) || !text(c.case_number)).length
    },
    conclusion: 'NOT_DETERMINED',
    conclusion_note: '本輸出是法律分析工作底稿，不是正式法律意見、違法認定或審計結論。',
    human_review_required: true,
    generated_at: new Date().toISOString()
  };
}

/**
 * A first audit-law test prompt. The law text is intentionally not hard-coded:
 * callers must provide the applicable official consolidated version.
 */
export function createAuditLawArticle10Test() {
  return createLegalAnalysis({
    question: '審計人員使用 AI 分析政府財政資料時，如何確保審計人員仍依法獨立行使職權？',
    facts: [],
    evidence: [],
    laws: [],
    interpretations: [],
    arguments: []
  });
}

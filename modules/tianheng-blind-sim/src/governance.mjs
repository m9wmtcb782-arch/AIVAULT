/**
 * Governance checks.
 * - AI findings must not conclude that an anomaly is illegal (違法).
 * - No personal data may be sent to unauthorized external services.
 * - Operations must be logged with versions.
 */
const ILLEGAL_CONCLUSION = /違法|犯罪|刑責|起訴/;
const LEGALITY_DISCLAIMER = /不是違法[^。；]*|不判定違法[^。；]*|不得[^。；]{0,12}違法[^。；]*|不構成違法[^。；]*|未判定為違法[^。；]*|非違法結論[^。；]*|研究議題，非違法結論[^。；]*/g;

function scanText(text) {
  const stripped = String(text).replace(LEGALITY_DISCLAIMER, '');
  return ILLEGAL_CONCLUSION.test(stripped);
}

export const GOVERNANCE = {
  version: 'tianheng-blind-sim-governance-v1',
  rules: [
    'anomaly_is_not_illegality',
    'no_pii_to_unauthorized_services',
    'retain_versions_and_operation_log'
  ]
};

export function assertNoIllegalityConclusion(findings) {
  const hits = [];
  for (const f of findings || []) {
    const fields = [
      f.conclusion,
      f.rationale_summary,
      f.narrative,
      f.narrative_parts && f.narrative_parts.issue,
      f.narrative_parts && f.narrative_parts.basis,
      f.narrative_parts && f.narrative_parts.suggestion,
      f.narrative_parts && f.narrative_parts.footer,
      ...(f.recommendations || []),
      ...(f.inferences || []),
      ...(f.facts || [])
    ];
    for (const text of fields) {
      if (typeof text === 'string' && scanText(text)) {
        hits.push({ case_id: f.case_id, subject_key: f.subject_key, excerpt: text });
      }
    }
  }
  if (hits.length) {
    const err = new Error('GOVERNANCE: 異常不得被判定為違法。輸出含禁止用語。');
    err.code = 'GOVERNANCE_ILLEGALITY';
    err.hits = hits;
    throw err;
  }
  return { ok: true };
}

export function assertNoExternalExfil(operation) {
  if (operation?.external_destination) {
    const err = new Error('GOVERNANCE: 禁止將資料送到未授權的外部服務。');
    err.code = 'GOVERNANCE_EXFIL';
    throw err;
  }
  return { ok: true };
}

export function makeLogEntry({ action, actor, version, detail, sha256 }) {
  return {
    at: new Date().toISOString(),
    action,
    actor: actor || 'local-sandbox',
    version,
    detail: detail || null,
    sha256: sha256 || null
  };
}

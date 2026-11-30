/**
 * Blind session: 天衡推理完成前，程式無法讀取審計部 AI 答案。
 * 審計部 AI 結果匯入後原樣封存，不可覆寫。
 */
import { importSourcePackage, importNaoResults, importOfficialCatalogItem } from './import.mjs';
import { importOfficialFindingsBaseline, loadOfficialFindingsBaseline } from './baseline.mjs';
import { reasonTianheng, TIANHENG_ENGINE } from './reason.mjs';
import { compareFindings } from './compare.mjs';
import { computeMetrics } from './metrics.mjs';
import { buildReport } from './report.mjs';
import { assertNoExternalExfil, makeLogEntry, GOVERNANCE } from './governance.mjs';
import { sha256Hex } from './hash.mjs';

export function createBlindSession({ actor } = {}) {
  const sources = [];
  const seenHashes = new Set();
  const log = [];
  const vault = {
    nao: null,
    sealed: false,
    tianheng: null,
    comparison: null,
    report: null,
    baseline: null
  };

  function note(action, detail, sha256) {
    log.push(makeLogEntry({
      action, actor, version: GOVERNANCE.version + '/' + TIANHENG_ENGINE.version, detail, sha256
    }));
  }

  const api = {
    getSources() { return sources.map((s) => ({ ...s, parsed: s.parsed })); },
    getSourceCatalog() { return sources.map((s) => s.source); },
    getLog() { return log.slice(); },
    hasTianhengResult() { return !!vault.tianheng; },
    hasNaoSealed() { return vault.sealed; },
    naoOriginVisible() {
      // Metadata only; findings stay sealed until compare starts and 天衡 is done.
      if (!vault.nao) return null;
      return {
        origin: vault.nao.origin,
        test_fixture: vault.nao.test_fixture,
        case_count: vault.nao.cases.length,
        sealed: true,
        findings_visible: false
      };
    },
    /** Intentionally no getNaoCases() before compare. */
    async importOfficial(entry, parsed) {
      assertNoExternalExfil({});
      const result = await importOfficialCatalogItem(entry, parsed);
      if (seenHashes.has(result.source.content_sha256)) {
        const err = new Error('重複資料：' + result.source.source_id);
        err.code = 'DUPLICATE_DATA';
        throw err;
      }
      seenHashes.add(result.source.content_sha256);
      sources.push(result);
      note('import_official', result.source.source_id, result.source.fingerprint);
      return result.source;
    },
    async importSource(input) {
      assertNoExternalExfil({});
      const result = await importSourcePackage(input, { seenHashes });
      seenHashes.add(result.source.content_sha256);
      sources.push(result);
      note('import_source', result.source.source_id, result.source.fingerprint);
      return result.source;
    },
    async importNao(input) {
      assertNoExternalExfil({});
      if (vault.sealed) {
        const err = new Error('審計部 AI 結果已封存，不得覆寫');
        err.code = 'NAO_IMMUTABLE';
        throw err;
      }
      const nao = await importNaoResults(input);
      vault.nao = Object.freeze({
        origin: nao.origin,
        disclaimer: nao.disclaimer,
        source_fingerprints: nao.source_fingerprints,
        official: nao.official,
        test_fixture: nao.test_fixture,
        cases: Object.freeze(nao.cases.slice()),
        raw: nao.raw
      });
      vault.sealed = true;
      note('import_nao_sealed', `${nao.origin}:${nao.cases.length}`);
      return api.naoOriginVisible();
    },
    async importBaseline(input) {
      assertNoExternalExfil({});
      if (vault.baseline && vault.baseline.present) {
        const err = new Error('官方審核意見基準已匯入，不得覆寫');
        err.code = 'BASELINE_IMMUTABLE';
        throw err;
      }
      const baseline = typeof input === 'string' && input.endsWith('.json') && !input.trim().startsWith('{')
        ? await loadOfficialFindingsBaseline(input)
        : await importOfficialFindingsBaseline(input);
      vault.baseline = Object.freeze(baseline);
      note('import_baseline', baseline.present ? `${baseline.origin}:${baseline.case_count}` : (baseline.reason || 'absent'));
      return api.baselineVisible();
    },
    baselineVisible() {
      if (!vault.baseline) return { present: false, findings_visible: false };
      return {
        present: !!vault.baseline.present,
        origin: vault.baseline.origin,
        test_fixture: !!vault.baseline.test_fixture,
        case_count: vault.baseline.case_count || 0,
        reason: vault.baseline.reason || null,
        findings_visible: false
      };
    },
    async runTianheng({ weights } = {}) {
      assertNoExternalExfil({});
      // Architectural barrier: reasonTianheng is not given vault.nao or vault.baseline.
      // 只允許帶入權重（由真實 16910 資料訓練），不得帶入任何審計部或官方意見。
      const run = reasonTianheng(sources, weights ? { weights } : {});
      vault.tianheng = run;
      const sha = await sha256Hex(run.findings);
      note('run_tianheng', `findings=${run.findings.length} weights=${run.weights.mode}:${run.weights.version_sha256}`, sha);
      return {
        engine: run.engine,
        finding_count: run.findings.length,
        findings: run.findings,
        assumption_card: run.assumption_card,
        weights: run.weights,
        early_warning: run.early_warning
      };
    },
    async runCompare(options = {}) {
      if (!vault.tianheng) {
        const err = new Error('必須先完成天衡獨立推理，才能開始比對');
        err.code = 'COMPARE_BLOCKED';
        throw err;
      }
      if (!vault.nao) {
        const err = new Error('尚未匯入審計部 AI 結果（可使用明確標示的測試夾具）');
        err.code = 'COMPARE_BLOCKED';
        throw err;
      }
      const comparison = compareFindings(vault.tianheng, vault.nao);
      const officialBaseline = vault.baseline || options.officialBaseline || options.humanBaseline || null;
      const metrics = computeMetrics(comparison, { officialBaseline, humanBaseline: options.humanBaseline });
      const report = await buildReport({
        sources, tianheng: vault.tianheng, comparison, metrics, log,
        baseline: officialBaseline
      });
      vault.comparison = comparison;
      vault.report = report;
      note('run_compare', `sha256=${report.sha256}`, report.sha256);
      return { comparison, metrics, report };
    },
    exportReport() {
      if (!vault.report) {
        const err = new Error('尚未產生報告');
        err.code = 'REPORT_MISSING';
        throw err;
      }
      return vault.report;
    }
  };
  return api;
}

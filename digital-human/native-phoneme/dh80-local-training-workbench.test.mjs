import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

test("DH-80 local workbench module script parses and exposes the intended local-only workflow", async () => {
  const html = await readFile(new URL("./dh80-local-training-workbench.html", import.meta.url), "utf8");
  const marker = '<script type="module">';
  const start = html.indexOf(marker);
  const end = html.indexOf("</script>", start + marker.length);
  assert.ok(start >= 0 && end > start, "DH80_WORKBENCH_MODULE_SCRIPT_MISSING");
  const script = html.slice(start + marker.length, end)
    .split("\n").filter(line => !line.trimStart().startsWith("import ")).join("\n")
    .replaceAll("import.meta.url", '"https://example.invalid/workbench.html"');
  assert.doesNotThrow(() => new vm.Script(script), "DH80_WORKBENCH_MODULE_SYNTAX_INVALID");
  for (const item of [
    "validateCorpusManifest", "decodeDh80VerifiedSourceAudioToPcm",
    "new Worker(", "dh80-training-worker.mjs", "音檔不會上傳或寫入資料庫",
    "singing_model_training", "mixed_speech_singing_model_training",
    "14 位歌者", "28 筆錄音", "匯出 DH-79 checkpoint JSON", "權利與標註聲明整理", "權利證據參照", "匯出已整理的 DH-39 訓練清單"
  ]) assert.ok(html.includes(item), "DH80_WORKBENCH_MARKER_MISSING:" + item);
  assert.equal(script.includes("fetch("), false, "DH80_WORKBENCH_MUST_NOT_UPLOAD_OR_FETCH");
  assert.equal(["localStorage", "sessionStorage", "indexedDB"].some(x => script.includes(x)), false,
    "DH80_WORKBENCH_MUST_NOT_PERSIST_USER_AUDIO_OR_CORPUS");
});

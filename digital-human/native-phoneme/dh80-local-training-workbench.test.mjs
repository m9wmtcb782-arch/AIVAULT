import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

test("DH-80 local workbench module script parses and exposes the intended local-only workflow", async () => {
  const html = await readFile(new URL("./dh80-local-training-workbench.html", import.meta.url), "utf8");
  const match = html.match(/<script type="module">([\\s\\S]*?)<\\/script>/);
  assert.ok(match, "DH80_WORKBENCH_MODULE_SCRIPT_MISSING");
  const script = match[1].replace(/^import .*?;\\s*$/gm, "");
  assert.doesNotThrow(() => new vm.Script(script), "DH80_WORKBENCH_MODULE_SYNTAX_INVALID");
  for (const marker of [
    "validateCorpusManifest", "decodeDh80VerifiedSourceAudioToPcm",
    "new Worker(", "dh80-training-worker.mjs", "audioUploaded",
    "singing_model_training", "mixed_speech_singing_model_training",
    "14 位歌者", "28 筆錄音", "匯出 DH-79 checkpoint JSON"
  ]) assert.ok(html.includes(marker), "DH80_WORKBENCH_MARKER_MISSING:" + marker);
  assert.equal(/\\bfetch\\s*\\(/.test(script), false, "DH80_WORKBENCH_MUST_NOT_UPLOAD_OR_FETCH");
  assert.equal(/localStorage|sessionStorage|indexedDB/.test(script), false,
    "DH80_WORKBENCH_MUST_NOT_PERSIST_USER_AUDIO_OR_CORPUS");
});

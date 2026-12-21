import test from "node:test";
import assert from "node:assert/strict";
import { runDh64SingingAlignment } from "./dh64-singing-alignment-pipeline.mjs";

test("requires a known phoneme sequence and DH-51 duration model", async () => {
  await assert.rejects(() => runDh64SingingAlignment({ phonemes: [] }),
    /KNOWN_PHONEME_SEQUENCE_REQUIRED/);
  await assert.rejects(() => runDh64SingingAlignment({
    phonemes: [{ symbol: "a" }],
    durationModel: {}
  }), /DH51_DURATION_MODEL_REQUIRED/);
});

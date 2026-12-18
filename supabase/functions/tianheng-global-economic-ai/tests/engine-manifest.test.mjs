import test from "node:test";
import assert from "node:assert/strict";
import { ENGINES } from "../engine-manifest.mjs";

test("Edge Function manifest contains 24 unique engines in two 12-engine layers", () => {
  assert.equal(ENGINES.length, 24);
  assert.equal(new Set(ENGINES.map((engine) => engine.id)).size, 24);
  assert.deepEqual(ENGINES.map((engine) => engine.id), Array.from({length:24},(_,i)=>"GE"+String(i+1).padStart(2,"0")));
  assert.equal(ENGINES.filter((engine) => engine.layer === "ANALYSIS").length, 12);
  assert.equal(ENGINES.filter((engine) => engine.layer === "JUDGMENT").length, 12);
  assert.equal(ENGINES[11].id, "GE12");
  assert.equal(ENGINES[23].id, "GE24");
  for (const engine of ENGINES) {
    assert.ok(engine.name.length > 2);
    assert.ok(engine.mission.length > 15);
    assert.ok(engine.requiredEvidence.length > 5);
  }
});

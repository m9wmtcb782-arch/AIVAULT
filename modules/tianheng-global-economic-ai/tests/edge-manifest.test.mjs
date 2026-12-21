import test from "node:test";
import assert from "node:assert/strict";
import { ENGINES } from "../../../supabase/functions/tianheng-global-economic-ai/engine-manifest.mjs";

test("deployed edge-function source manifest mirrors 24 engine architecture", () => {
  assert.equal(ENGINES.length, 24);
  assert.deepEqual(ENGINES.map((x) => x.id), Array.from({length:24},(_,i)=>"GE"+String(i+1).padStart(2,"0")));
  assert.equal(ENGINES.filter((x) => x.layer === "ANALYSIS").length, 12);
  assert.equal(ENGINES.filter((x) => x.layer === "JUDGMENT").length, 12);
  assert.ok(ENGINES[12].mission.includes("政策"));
  assert.ok(ENGINES[23].mission.includes("反方裁決"));
});

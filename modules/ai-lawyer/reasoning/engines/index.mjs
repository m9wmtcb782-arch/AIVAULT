/** 12 個推理引擎的登錄表（藍圖第 5 章編號）。 */
import * as e01 from "./01-legal-retrieval.mjs";
import * as e02 from "./02-precedent-analysis.mjs";
import * as e03 from "./03-fact-investigation.mjs";
import * as e04 from "./04-evidence-analysis.mjs";
import * as e05 from "./05-legal-application.mjs";
import * as e06 from "./06-proponent-advocacy.mjs";
import * as e07 from "./07-opponent-advocacy.mjs";
import * as e08 from "./08-court-perspective.mjs";
import * as e09 from "./09-procedure-limitation-risk.mjs";
import * as e10 from "./10-settlement-negotiation.mjs";
import * as e11 from "./11-legal-documents.mjs";
import * as e12 from "./12-integrated-strategy-review.mjs";

export const ENGINES = Object.freeze(
  Object.fromEntries([e01, e02, e03, e04, e05, e06, e07, e08, e09, e10, e11, e12].map((e) => [e.engineId, e])),
);
export const ENGINE_IDS = Object.freeze(Object.keys(ENGINES));

export function getEngine(id) {
  return ENGINES[id] || null;
}

export async function runEngine(id, input, context = {}) {
  const engine = getEngine(id);
  if (!engine) throw new Error("未知引擎：" + id);
  return engine.run(input, context);
}

export { e01, e02, e03, e04, e05, e06, e07, e08, e09, e10, e11, e12 };

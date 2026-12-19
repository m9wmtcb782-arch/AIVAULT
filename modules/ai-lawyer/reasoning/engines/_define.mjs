/** 引擎定義小工具：載入各引擎獨立的輸入／輸出 schema，組成模組匯出。 */
import { makeRunner, engineSchemas } from "../core/engine-kit.mjs";

export async function defineEngine({ engineId, name, description, analyze }) {
  const { inputSchema, outputSchema } = await engineSchemas(engineId);
  return { engineId, name, description, inputSchema, outputSchema, run: makeRunner({ engineId, name, analyze }) };
}

export const debate = (input) => (input && input.debate_context) || {};
export const priorRound = (input, n) => {
  const rounds = debate(input).rounds || [];
  return rounds.find((r) => r && r.round === n) || null;
};

// Read-only local memory index. CJK bigrams plus lowercase alphanumeric tokens, BM25 scoring.
import fs from "node:fs";
import path from "node:path";

const CJK = /[\u3400-\u9fff]/;

export function tokenize(text) {
  const src = String(text ?? "");
  const tokens = [];
  const cjkRuns = src.match(/[\u3400-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) tokens.push(run);
    for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2));
  }
  const words = src.toLowerCase().match(/[a-z0-9][a-z0-9_-]*/g) ?? [];
  tokens.push(...words);
  return tokens;
}

function queryTokens(query) {
  const q = String(query ?? "").trim();
  const tokens = tokenize(q);
  if (tokens.length === 0 && q.length === 1 && CJK.test(q)) return [q];
  return tokens;
}

function loadDocs(dataDir) {
  const docs = [];
  const memoryPath = path.join(dataDir, "agents", "darkstar", "MEMORY.md");
  if (fs.existsSync(memoryPath)) docs.push({ id: "MEMORY.md", text: fs.readFileSync(memoryPath, "utf8") });
  const lessonsPath = path.join(dataDir, "agents", "darkstar", "LESSONS.md");
  if (fs.existsSync(lessonsPath)) docs.push({ id: "LESSONS.md", text: fs.readFileSync(lessonsPath, "utf8") });
  const notesDir = path.join(dataDir, "workspace", "notes");
  if (fs.existsSync(notesDir)) {
    for (const name of fs.readdirSync(notesDir).sort()) {
      if (!name.endsWith(".md")) continue;
      const p = path.join(notesDir, name);
      if (fs.statSync(p).isFile()) docs.push({ id: "notes/" + name, text: fs.readFileSync(p, "utf8") });
    }
  }
  return docs;
}

export function searchMemory(dataDir, query, limit = 5) {
  const docs = loadDocs(dataDir);
  const qTokens = queryTokens(query);
  if (!qTokens.length || docs.length === 0) return [];
  const prepared = docs.map((d) => {
    const tokens = tokenize(d.text);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { ...d, tokens, tf, len: tokens.length || 1 };
  });
  const avg = prepared.reduce((s, d) => s + d.len, 0) / prepared.length;
  const df = new Map();
  for (const d of prepared) for (const t of new Set(d.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  const N = prepared.length;
  const k1 = 1.2;
  const b = 0.75;
  const scored = prepared.map((d) => {
    let score = 0;
    for (const t of qTokens) {
      const f = d.tf.get(t) ?? 0;
      if (!f) continue;
      const n = df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.len / avg))));
    }
    return { id: d.id, score, snippet: d.text.replace(/\s+/g, " ").trim().slice(0, 240) };
  }).filter((d) => d.score > 0).sort((a, b2) => b2.score - a.score);
  return scored.slice(0, limit);
}

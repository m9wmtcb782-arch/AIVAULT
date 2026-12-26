// Read-only SKILL.md parser. Never executes scripts, shell commands, or eval.
import fs from "node:fs";

const EXEC_FENCE = /^```\s*(bash|sh|zsh|shell|python|py|node|javascript|js|ts|powershell|cmd)\b/i;
const DANGEROUS = /\b(eval|exec|child_process|spawn|execSync|os\.system|subprocess|rm\s+-rf|curl\s+|wget\s+)\b/i;

function parseScalar(v) {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  if (s === "true") return true;
  if (s === "false") return false;
  if (s.startsWith("[") && s.endsWith("]")) {
    return s.slice(1, -1).split(",").map((x) => x.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
  }
  return s;
}

/** Minimal YAML-subset frontmatter parser: top-level scalars, inline lists, and one nested metadata map. */
export function parseSkillMarkdown(text) {
  const src = String(text ?? "");
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { ok: false, code: "FRONTMATTER_MISSING", skill: null };
  const meta = {};
  let currentMap = null;
  for (const rawLine of m[1].split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith("#")) continue;
    const nested = rawLine.match(/^\s{2,}([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (nested && currentMap) {
      meta[currentMap][nested[1]] = parseScalar(nested[2]);
      continue;
    }
    const top = rawLine.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!top) return { ok: false, code: "FRONTMATTER_MALFORMED", skill: null };
    if (top[2].trim() === "") {
      meta[top[1]] = {};
      currentMap = top[1];
    } else {
      meta[top[1]] = parseScalar(top[2]);
      currentMap = null;
    }
  }
  if (typeof meta.name !== "string" || !meta.name) return { ok: false, code: "SKILL_NAME_REQUIRED", skill: null };
  if (typeof meta.description !== "string") return { ok: false, code: "SKILL_DESCRIPTION_REQUIRED", skill: null };
  const metadata = meta.metadata && typeof meta.metadata === "object" ? meta.metadata : {};
  const body = m[2] ?? "";
  const flags = [];
  for (const line of body.split(/\r?\n/)) {
    if (EXEC_FENCE.test(line.trim())) flags.push("EXECUTABLE_BLOCK_UNVERIFIED");
  }
  if (DANGEROUS.test(body)) flags.push("DANGEROUS_PATTERN_PRESENT");
  return {
    ok: true,
    code: flags.length ? "PARSED_WITH_FLAGS" : "PARSED",
    skill: {
      name: meta.name,
      description: meta.description,
      metadata: {
        ...metadata,
        requiresEnv: Array.isArray(metadata.requiresEnv) ? metadata.requiresEnv : (typeof metadata.requiresEnv === "string" && metadata.requiresEnv ? [metadata.requiresEnv] : []),
        permissions: Array.isArray(metadata.permissions) ? metadata.permissions : (typeof metadata.permissions === "string" && metadata.permissions ? [metadata.permissions] : []),
      },
      body,
      flags: [...new Set(flags)],
      executable: false,
    },
  };
}

export function loadSkillFile(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  return parseSkillMarkdown(text);
}

/** Skills are never executed by this loader. */
export function executeSkill() {
  return { ok: false, code: "SKILL_EXECUTION_DISABLED" };
}

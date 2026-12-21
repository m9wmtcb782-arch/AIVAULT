/**
 * DH-38 AIVAULT-owned pronunciation lexicon.
 * No external dictionary is bundled. Production entries require traceable review provenance.
 */
import { parsePinyinSyllable } from "./dh37-native-phoneme-core.mjs";

const HANZI = /^\p{Script=Han}$/u;
const SOURCE_KINDS = new Set(["original_annotation", "user_supplied", "public_domain", "licensed"]);

function isIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value + "T00:00:00Z"));
}

function validateSource(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return "SOURCE_REQUIRED";
  if (!SOURCE_KINDS.has(source.kind)) return "SOURCE_KIND_INVALID";
  if (typeof source.reference !== "string" || !source.reference.trim()) return "SOURCE_REFERENCE_REQUIRED";
  if (typeof source.rightsNote !== "string" || !source.rightsNote.trim()) return "SOURCE_RIGHTS_NOTE_REQUIRED";
  if (typeof source.verifiedBy !== "string" || !source.verifiedBy.trim()) return "VERIFIER_REQUIRED";
  if (!isIsoDate(source.verifiedAt)) return "VERIFIED_DATE_INVALID";
  return null;
}

export function validateLexiconDocument(document) {
  const errors = [];
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    return { ok: false, errors: [{ path: "$", code: "DOCUMENT_OBJECT_REQUIRED" }] };
  }
  if (document.schemaVersion !== "1.0.0") {
    errors.push({ path: "$.schemaVersion", code: "UNSUPPORTED_SCHEMA_VERSION" });
  }
  if (!Array.isArray(document.entries)) {
    errors.push({ path: "$.entries", code: "ENTRIES_ARRAY_REQUIRED" });
    return { ok: false, errors };
  }

  const seen = new Set();
  document.entries.forEach((entry, index) => {
    const path = "$.entries[" + index + "]";
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push({ path, code: "ENTRY_OBJECT_REQUIRED" });
      return;
    }
    if (typeof entry.hanzi !== "string" || !HANZI.test(entry.hanzi)) {
      errors.push({ path: path + ".hanzi", code: "SINGLE_HAN_CHARACTER_REQUIRED" });
    }
    if (typeof entry.id !== "string" || !entry.id.trim()) {
      errors.push({ path: path + ".id", code: "ENTRY_ID_REQUIRED" });
    } else if (seen.has(entry.id)) {
      errors.push({ path: path + ".id", code: "DUPLICATE_ENTRY_ID" });
    } else {
      seen.add(entry.id);
    }
    if (!Array.isArray(entry.readings) || entry.readings.length === 0) {
      errors.push({ path: path + ".readings", code: "READINGS_REQUIRED" });
      return;
    }
    const signatures = new Set();
    entry.readings.forEach((reading, readingIndex) => {
      const readingPath = path + ".readings[" + readingIndex + "]";
      if (!reading || typeof reading !== "object" || Array.isArray(reading)) {
        errors.push({ path: readingPath, code: "READING_OBJECT_REQUIRED" });
        return;
      }
      const parsed = parsePinyinSyllable(reading.pinyin);
      if (!parsed.ok) errors.push({ path: readingPath + ".pinyin", code: "INVALID_PINYIN" });
      if (!Array.isArray(reading.contexts) ||
          reading.contexts.some(tag => typeof tag !== "string" || !tag.trim())) {
        errors.push({ path: readingPath + ".contexts", code: "CONTEXT_TAGS_INVALID" });
      }
      const signature = String(reading.pinyin) + "|" + (reading.contexts ?? []).slice().sort().join(",");
      if (signatures.has(signature)) errors.push({ path: readingPath, code: "DUPLICATE_READING_CONTEXT" });
      signatures.add(signature);
      const sourceError = validateSource(reading.source);
      if (sourceError) errors.push({ path: readingPath + ".source", code: sourceError });
    });
  });
  return { ok: errors.length === 0, errors, entryCount: document.entries.length };
}

export function createPronunciationLexicon(document) {
  const validation = validateLexiconDocument(document);
  if (!validation.ok) {
    const error = new Error("DH-38 lexicon validation failed");
    error.validation = validation;
    throw error;
  }
  const byHanzi = new Map(document.entries.map(entry => [entry.hanzi, entry]));

  return Object.freeze({
    schemaVersion: document.schemaVersion,
    size: byHanzi.size,
    resolve(hanzi, contextTags = []) {
      const entry = byHanzi.get(hanzi);
      if (!entry) return { status: "not_found", hanzi };
      const tags = new Set(contextTags);
      const contextual = entry.readings.filter(reading =>
        reading.contexts.length > 0 && reading.contexts.every(tag => tags.has(tag)));
      const general = entry.readings.filter(reading => reading.contexts.length === 0);
      const candidates = contextual.length ? contextual : general;
      if (candidates.length === 0) {
        return { status: "context_required", hanzi, availableContexts:
          [...new Set(entry.readings.flatMap(reading => reading.contexts))] };
      }
      if (candidates.length !== 1) {
        return { status: "ambiguous", hanzi, candidates: candidates.map(item => item.pinyin) };
      }
      const chosen = candidates[0];
      return {
        status: "resolved",
        hanzi,
        pinyin: chosen.pinyin,
        parsed: parsePinyinSyllable(chosen.pinyin),
        source: { ...chosen.source }
      };
    }
  });
}

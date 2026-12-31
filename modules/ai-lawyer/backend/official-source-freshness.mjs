/**
 * Pure helpers for official Taiwan legal-source freshness metadata.
 * No network, clock access, persistence, or legal conclusions.
 */
export const OFFICIAL_FRESHNESS_VERSION = "tw-official-freshness.v1";

export function parseTaiwanOfficialDate(value) {
  if (typeof value !== "string") return null;
  const input = value.trim();
  let match = input.match(/^(?:民國\s*)?(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$/);
  if (match) return validISO(Number(match[1]) + 1911, Number(match[2]), Number(match[3]));
  match = input.match(/^(\d{2,3})[/.\-](\d{1,2})[/.\-](\d{1,2})$/);
  if (match) {
    const year = Number(match[1]);
    return validISO(year < 1911 ? year + 1911 : year, Number(match[2]), Number(match[3]));
  }
  match = input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) return validISO(Number(match[1]), Number(match[2]), Number(match[3]));
  return null;
}

function validISO(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return [String(year).padStart(4,"0"),String(month).padStart(2,"0"),String(day).padStart(2,"0")].join("-");
}

export function assessOfficialSourceFreshness({ cutoffDate, retrievedAt, maxAgeDays = 14 } = {}) {
  const cutoff = parseTaiwanOfficialDate(cutoffDate);
  const retrieved = parseTaiwanOfficialDate(retrievedAt);
  if (!cutoff || !retrieved || !Number.isInteger(maxAgeDays) || maxAgeDays < 0) {
    return { status: "FRESHNESS_UNKNOWN", cutoffDate: cutoff, retrievedAt: retrieved, ageDays: null };
  }
  const ageDays = Math.floor((Date.parse(retrieved + "T00:00:00Z") - Date.parse(cutoff + "T00:00:00Z")) / 86400000);
  if (ageDays < 0) return { status: "CUTOFF_AFTER_RETRIEVAL", cutoffDate: cutoff, retrievedAt: retrieved, ageDays };
  return {
    status: ageDays <= maxAgeDays ? "WITHIN_CONFIGURED_WINDOW" : "STALE_SOURCE_CUTOFF",
    cutoffDate: cutoff,
    retrievedAt: retrieved,
    ageDays,
  };
}

# Official source freshness helper

`official-source-freshness.mjs` is a pure date and freshness helper. It does not fetch official websites, infer the law currently in force, or make legal conclusions.

## Functions
- `parseTaiwanOfficialDate(value)`: accepts ROC Chinese dates, ROC slash dates, and Gregorian ISO dates; returns a Gregorian `YYYY-MM-DD` string or null.
- `assessOfficialSourceFreshness({ cutoffDate, retrievedAt, maxAgeDays })`: compares the official source's stated compilation cutoff date with the retrieval date supplied by the caller.

## Status values
- `WITHIN_CONFIGURED_WINDOW`: cutoff is no older than caller-supplied maxAgeDays.
- `STALE_SOURCE_CUTOFF`: cutoff is older than that configured window.
- `FRESHNESS_UNKNOWN`: missing/unparseable date or invalid threshold.
- `CUTOFF_AFTER_RETRIEVAL`: official cutoff date is later than retrieval date; metadata needs review.

The helper deliberately requires the caller to provide both dates. It never reads the system clock. The configured window is a warning threshold, not a guarantee that the law is current. For legal advice, the relevant provision's amendment/effective dates and the facts' legally relevant date must still be checked.

Tests are authored but have not been executed in this workflow.

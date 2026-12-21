# DH-84 — Offline archive CLI

## Purpose
A local Node.js command-line wrapper for the DH-78 review envelope, DH-82 integrity archive, and DH-83 portable transfer format. It lets a reviewer convert a DH-79 exported JSON file into a verifiable archive, verify an archive later, and classify duplicate/conflicting imports.

## Requirements
- Node.js 22 or newer.
- The DH-82 and DH-83 modules from the same repository checkout.
- No npm packages, network calls, API keys, cloud services, Supabase access, or paid services.

## Commands

Create an archive from a DH-79/DH-78 JSON envelope:

```sh
node dh84-archive-cli.mjs create --reviews reviews.json --out archive.dh83.json
```

Optional adjudications and separately validated DH-76 distances:

```sh
node dh84-archive-cli.mjs create --reviews reviews.json --adjudications adjudications.json --distances distances.json --out archive.dh83.json
```

Verify a portable archive:

```sh
node dh84-archive-cli.mjs verify --archive archive.dh83.json --expected-root YOUR_INDEPENDENTLY_SAVED_ROOT_HASH
```

Classify two portable archives without changing either file:

```sh
node dh84-archive-cli.mjs classify --existing archive-a.dh83.json --incoming archive-b.dh83.json
```

The create command refuses to overwrite an existing output. Use `--overwrite` only when replacement is intentional. The output path is never allowed to equal an input path.

## Input shapes
- `--reviews`: object with `schema: "DH78_REVIEW_EVENTS_V1"`, `exportedAt`, and a non-empty `events` array.
- `--adjudications`: optional JSON array or object with an `adjudications` or `events` array.
- `--distances`: optional JSON array or object with a `distances` array. Distances must come from a separately validated DH-76 comparison; the CLI does not calculate them.

## Limitations
- This is a local Node.js utility, not an iPhone/Safari browser feature.
- Files are read/written only on the local machine. There is no server persistence or multi-user authentication.
- Reviewer IDs and supplied adjudication identities remain self-declared.
- SHA-256 integrity checks do not prove consent, identity, source-performance provenance, or authenticity if an attacker can replace both the archive and its expected root hash.
- No real audio model is trained or inferred by this CLI. It prepares and verifies corpus-review evidence only.

## Verification
Eight Node tests cover create, verify, conflict/no-op classification, output overwrite protection, and invalid input handling. Node 22 execution passed 8/8. Combined DH-78 through DH-84 suite passed 53/53; all tested source and test files were checked against their Git blob SHAs.

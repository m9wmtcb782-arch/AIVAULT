# DH-55 — GLB 2.0 JSON chunk reader

## Purpose
Read a bounded GLB 2.0 binary container and extract its JSON document for DH-54 capability inspection.

## API
parseDH55GlbJson(arrayBufferOrView, options)

## Checks
- GLB magic, version 2, declared total length.
- Chunk header bounds and 4-byte alignment.
- Exactly one JSON chunk, valid UTF-8 and JSON object.
- glTF asset version 2.0.
- File-size cap defaults to 128 MiB.

## Limitations
- BIN chunks are skipped, not decoded; external resources are not loaded.
- No network, upload, or persistence.
- Parsed JSON can be passed to DH-54 to inspect morph targets.

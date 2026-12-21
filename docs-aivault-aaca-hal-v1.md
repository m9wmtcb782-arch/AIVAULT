# AACA-03 — Hardware Abstraction Layer and Backend Registry

## Status

Initial backend contract and explicit registry implemented. The only supplied adapter is the existing AIVAULT CPU runtime. No GPU, NPU, FPGA, native driver, or hardware discovery is implemented.

## Contract

A backend exposes:
- `id`: stable lowercase backend identifier.
- `version`: backend/runtime version string.
- `capabilities`: explicit operator capability list.
- `runGraph({ inputs, nodes, outputs })`: graph execution entry point.

The registry supports explicit registration, listing, lookup by ID, and capability-based selection. It does not auto-load code or probe hardware.

## CPU adapter

`createCpuBackend(runtime)` adapts the current CPU runtime to the contract. `executeWithBackend` validates AACA IR, checks required operator capabilities, chooses an explicitly named backend or the first compatible registered backend, and executes through the IR adapter.

## Safety and limits

- No dynamic imports, eval, network access, driver installation, or automatic native module loading.
- A backend must be explicitly supplied and registered by the application.
- Capability declarations are claims made by the backend provider; conformance tests are still required before trusting third-party backends.
- Current graph dtype is FP32 only.
- Capability matching is operator-level only; device memory, maximum tensor sizes, precision guarantees, and performance-aware selection are not yet modeled.
- Backend selection currently chooses the first compatible backend, not the fastest backend.
- CPU is the only included backend.

## Tests

`node --test tests/compute-core-backend-registry.test.mjs`

Tests cover registration, capability selection, CPU dispatch, duplicate IDs, malformed backends, missing capabilities, and unknown explicit backend IDs.

## Roadmap

1. Add backend conformance tests and numeric tolerance policy.
2. Add device limits and memory allocation interfaces.
3. Add benchmark-informed backend selection.
4. Implement CPU worker backend adapter.
5. Add optional hardware backends only after independently verified drivers and zero-cost constraints.

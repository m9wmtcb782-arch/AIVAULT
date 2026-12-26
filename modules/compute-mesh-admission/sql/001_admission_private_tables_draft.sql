-- TASK-487-A DRAFT — NOT APPLIED. Additive private storage for Compute Mesh admission.
-- Aligns with PR #487 §4 and §24: do NOT alter compute_mesh_nodes / compute_mesh_tasks /
-- compute_mesh_assignments. No DELETE, no DROP of existing objects, no RLS disabling.
-- Apply only to a disposable/staging database after owner approval (Gate C). Never run on
-- production project clcddygkaaqqtsbswgdf without explicit 開創者 authorization.

BEGIN;

CREATE SCHEMA IF NOT EXISTS aivault_compute_private;
REVOKE ALL ON SCHEMA aivault_compute_private FROM PUBLIC;

-- Immutable node <-> device binding created at owner-approved enrollment.
CREATE TABLE IF NOT EXISTS aivault_compute_private.node_bindings (
  node_id text PRIMARY KEY,
  device_fingerprint_hash text NOT NULL UNIQUE CHECK (device_fingerprint_hash ~ '^[0-9a-f]{64}$'),
  enrollment_state text NOT NULL DEFAULT 'PENDING' CHECK (enrollment_state IN ('PENDING', 'APPROVED', 'RETIRED')),
  approved_by text,
  bound_at timestamptz NOT NULL DEFAULT now(),
  last_authenticated_heartbeat_at timestamptz,
  retired_at timestamptz
);

-- Only the SHA-256 hash of a node credential is stored; never the plaintext.
CREATE TABLE IF NOT EXISTS aivault_compute_private.node_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id text NOT NULL REFERENCES aivault_compute_private.node_bindings (node_id) ON DELETE RESTRICT,
  credential_hash text NOT NULL UNIQUE CHECK (credential_hash ~ '^[0-9a-f]{64}$'),
  credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version >= 1),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED')),
  scopes text[] NOT NULL DEFAULT ARRAY['node.heartbeat', 'node.capability', 'task.request', 'task.progress', 'task.result', 'task.failure']::text[],
  approved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  last_used_at timestamptz,
  UNIQUE (node_id, credential_version)
);

-- At most one ACTIVE credential version per node.
CREATE UNIQUE INDEX IF NOT EXISTS node_credentials_one_active_per_node
  ON aivault_compute_private.node_credentials (node_id) WHERE status = 'ACTIVE';

-- Replay protection: single-use nonce per node inside the timestamp window.
CREATE TABLE IF NOT EXISTS aivault_compute_private.node_request_nonces (
  node_id text NOT NULL REFERENCES aivault_compute_private.node_bindings (node_id) ON DELETE RESTRICT,
  nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{16,128}$'),
  request_timestamp timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (node_id, nonce)
);

-- Server-verified capability evidence (RAM / runtime / GPU probe). Self-declared claims are
-- stored with provenance 'client_reported' and can never satisfy verification.
CREATE TABLE IF NOT EXISTS aivault_compute_private.node_capability_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id text NOT NULL REFERENCES aivault_compute_private.node_bindings (node_id) ON DELETE RESTRICT,
  evidence_version text NOT NULL,
  provenance text NOT NULL CHECK (provenance IN ('server_challenge_probe', 'runtime_benchmark', 'client_reported')),
  probe_digest text CHECK (probe_digest IS NULL OR probe_digest ~ '^[0-9a-f]{64}$'),
  ram_gb numeric CHECK (ram_gb IS NULL OR ram_gb > 0),
  vram_gb numeric CHECK (vram_gb IS NULL OR vram_gb > 0),
  runtime_name text,
  gpu_present boolean,
  observed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- Assignment leases for every task type. References existing assignment rows without FK cascade;
-- lease expiry is a status transition, history is retained.
CREATE TABLE IF NOT EXISTS aivault_compute_private.assignment_leases (
  lease_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_row_id uuid,
  task_id text NOT NULL,
  node_id text NOT NULL REFERENCES aivault_compute_private.node_bindings (node_id) ON DELETE RESTRICT,
  lease_generation integer NOT NULL CHECK (lease_generation >= 1),
  lease_attempt integer NOT NULL DEFAULT 1,
  lease_nonce_hash text CHECK (lease_nonce_hash IS NULL OR lease_nonce_hash ~ '^[0-9a-f]{64}$'),
  lease_issued_at timestamptz NOT NULL DEFAULT now(),
  lease_expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'FAILED', 'EXPIRED', 'REVOKED')),
  result_digest text CHECK (result_digest IS NULL OR result_digest ~ '^[0-9a-f]{64}$'),
  completed_at timestamptz,
  expired_recorded_at timestamptz,
  UNIQUE (task_id, lease_generation),
  CHECK (lease_expires_at > lease_issued_at)
);

-- Single active lease per task and per node (fencing).
CREATE UNIQUE INDEX IF NOT EXISTS assignment_leases_one_active_per_task
  ON aivault_compute_private.assignment_leases (task_id) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX IF NOT EXISTS assignment_leases_one_active_per_node
  ON aivault_compute_private.assignment_leases (node_id) WHERE status = 'ACTIVE';

-- Server-only access: RLS enabled, no anon/authenticated policies or grants.
ALTER TABLE aivault_compute_private.node_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE aivault_compute_private.node_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE aivault_compute_private.node_request_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE aivault_compute_private.node_capability_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE aivault_compute_private.assignment_leases ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA aivault_compute_private FROM PUBLIC;

COMMIT;

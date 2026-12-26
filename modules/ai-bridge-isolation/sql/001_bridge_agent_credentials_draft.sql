-- TASK-POOL-C DRAFT — NOT APPLIED. AI Bridge v38 private agent credential store.
-- Aligns with PR #487 PHASE1A_CREDENTIAL_ISOLATION_ROLLOUT.md §2 (aivault_private.agent_credentials).
-- Additive only: does not alter public.aivault_ai_agents, its policies or grants. No backfill here.
-- No DELETE, RLS is enabled (never disabled). Never run on production without 開創者 approval.

BEGIN;

CREATE SCHEMA IF NOT EXISTS aivault_private;
REVOKE ALL ON SCHEMA aivault_private FROM PUBLIC;
REVOKE ALL ON SCHEMA aivault_private FROM anon;
REVOKE ALL ON SCHEMA aivault_private FROM authenticated;

CREATE TABLE IF NOT EXISTS aivault_private.agent_credentials (
  agent_id uuid NOT NULL REFERENCES public.aivault_ai_agents (id) ON DELETE RESTRICT,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz NULL,
  revoked_at timestamptz NULL,
  last_used_at timestamptz NULL,
  PRIMARY KEY (agent_id, credential_version)
);

-- Service identities for internal callers: each credential is bound to ONE fixed agent identity,
-- so a shared internal secret can no longer pick an arbitrary body agent_key.
CREATE TABLE IF NOT EXISTS aivault_private.bridge_service_identities (
  service_id text PRIMARY KEY CHECK (service_id ~ '^[a-z0-9-]{1,64}$'),
  credential_hash text NOT NULL UNIQUE CHECK (credential_hash ~ '^[0-9a-f]{64}$'),
  bound_agent_id uuid NOT NULL REFERENCES public.aivault_ai_agents (id) ON DELETE RESTRICT,
  allowed_routes text[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL
);

-- Explicit, time-boxed compatibility overlap for legacy public-column hashes.
CREATE TABLE IF NOT EXISTS aivault_private.bridge_credential_overlap_windows (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  legacy_read_enabled boolean NOT NULL DEFAULT false,
  overlap_starts_at timestamptz NULL,
  overlap_ends_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (overlap_ends_at IS NULL OR overlap_starts_at IS NULL OR overlap_ends_at > overlap_starts_at)
);

ALTER TABLE aivault_private.agent_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE aivault_private.bridge_service_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE aivault_private.bridge_credential_overlap_windows ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA aivault_private FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA aivault_private FROM anon;
REVOKE ALL ON ALL TABLES IN SCHEMA aivault_private FROM authenticated;

COMMIT;

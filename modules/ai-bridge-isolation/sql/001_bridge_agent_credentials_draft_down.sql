-- TASK-POOL-C DRAFT ROLLBACK — NOT APPLIED.
-- Roll back Bridge code to v37 first. Default rollback RETAINS credential evidence
-- (rollout plan §6: do not drop the private schema/table as a routine rollback).
-- Nothing is deleted; public.aivault_ai_agents is untouched.

BEGIN;

-- Stop new private-store reads from being required by marking overlap explicitly (no data removal).
UPDATE aivault_private.bridge_credential_overlap_windows
   SET legacy_read_enabled = true, updated_at = now()
 WHERE id = 1;

-- Optional hard removal ONLY with 開創者 approval after reconciliation, and only for NEW objects:
-- DROP TABLE IF EXISTS aivault_private.bridge_credential_overlap_windows;
-- DROP TABLE IF EXISTS aivault_private.bridge_service_identities;
-- DROP TABLE IF EXISTS aivault_private.agent_credentials;
-- DROP SCHEMA IF EXISTS aivault_private;

COMMIT;

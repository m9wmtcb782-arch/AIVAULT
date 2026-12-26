-- TASK-487-A DRAFT ROLLBACK — NOT APPLIED.
-- Roll back code first (stop any deployed reader of these tables), then revoke credentials.
-- Default rollback RETAINS audit evidence (PR #487 §24 rollback boundary): it revokes active
-- credentials and expires active leases by status change only. Nothing is deleted.

BEGIN;

UPDATE aivault_compute_private.node_credentials
   SET status = 'REVOKED', revoked_at = now(), revoke_reason = 'TASK_487A_ROLLBACK'
 WHERE status = 'ACTIVE';

UPDATE aivault_compute_private.assignment_leases
   SET status = 'REVOKED', expired_recorded_at = now()
 WHERE status = 'ACTIVE';

-- Optional hard removal of the NEW private objects only, permitted solely when the owner
-- approves discarding admission audit evidence and no code references them:
-- DROP TABLE IF EXISTS aivault_compute_private.assignment_leases;
-- DROP TABLE IF EXISTS aivault_compute_private.node_capability_evidence;
-- DROP TABLE IF EXISTS aivault_compute_private.node_request_nonces;
-- DROP TABLE IF EXISTS aivault_compute_private.node_credentials;
-- DROP TABLE IF EXISTS aivault_compute_private.node_bindings;
-- DROP SCHEMA IF EXISTS aivault_compute_private;

COMMIT;

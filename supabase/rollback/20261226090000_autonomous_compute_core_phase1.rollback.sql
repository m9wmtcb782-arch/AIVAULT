-- AIVAULT Autonomous Compute Core - Phase 1 rollback
-- Destructive to data in these newly-created tables. Export any required records first.
-- Run only if the forward migration was applied and dependent code is not using these tables.
begin;

drop function if exists public.claim_compute_assignment_lease_v1(text, text, text, integer);

drop table if exists public.compute_task_leases;
drop table if exists public.compute_node_benchmarks;
drop table if exists public.compute_node_credentials;
drop table if exists public.compute_node_ownership;
drop table if exists public.compute_resource_discovery;

commit;

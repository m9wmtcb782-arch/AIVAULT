-- TASK-POOL-C DRAFT — NOT APPLIED. darkstar_rank_compute_nodes hard-eligibility patch.
-- Aligns with PR #487 §56.3 and the capability/scheduler fix plan (defect B).
-- Adds NEW functions only. TASK-FIX-F: rank v2 calls darkstar_normalize_compute_capability_v2, so apply 002 normalizer v2 BEFORE this file. Does NOT replace public.darkstar_rank_compute_nodes, so existing
-- consumers keep their current behaviour until a reviewed cutover. No table rows are changed,
-- no DELETE, RLS untouched. Never run on production clcddygkaaqqtsbswgdf without 開創者 approval.

BEGIN;

-- 1) Canonical liveness predicate: NULL / malformed / expired / future-beyond-skew => not live.
CREATE OR REPLACE FUNCTION public.darkstar_compute_node_is_fresh_v2(
  p_last_seen timestamptz,
  p_now timestamptz DEFAULT now(),
  p_ttl interval DEFAULT interval '2 minutes',
  p_clock_skew interval DEFAULT interval '5 seconds'
) RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
AS $$
  SELECT p_last_seen IS NOT NULL
     AND p_last_seen <= p_now + p_clock_skew
     AND p_last_seen >= p_now - p_ttl;
$$;

-- 2) Hard-eligibility ranking with the SAME signature and return columns as the current function.
CREATE OR REPLACE FUNCTION public.darkstar_rank_compute_nodes_v2(
  p_task_profile jsonb default '{}'::jsonb
) returns table(
  node_id text,
  score numeric,
  platform_family text,
  accelerators jsonb,
  memory_gb numeric,
  ai_role text,
  reasons jsonb
)
language sql
security invoker
stable
as $$
  with params as (
    select
      coalesce((p_task_profile->>'min_memory_gb')::numeric, 0) as min_memory_gb,
      lower(coalesce(p_task_profile->>'required_accelerator', p_task_profile->>'preferred_accelerator', '')) as required_accelerator,
      coalesce((p_task_profile->>'require_accelerator')::boolean, (p_task_profile ? 'required_accelerator'), false) as accelerator_hard,
      coalesce((p_task_profile->>'gpu_required')::boolean, false) as gpu_required,
      make_interval(secs => coalesce((p_task_profile->>'heartbeat_ttl_seconds')::numeric, 120)) as ttl,
      make_interval(secs => coalesce((p_task_profile->>'clock_skew_seconds')::numeric, 5)) as skew
  ),
  candidates as (
    select
      n.node_id, n.last_seen, n.memory_gb as stored_memory_gb,
      public.darkstar_normalize_compute_capability_v2(
        n.platform, n.gpu, n.capability, n.accelerator, n.memory_gb
      ) as cap
    from public.compute_mesh_nodes n, params p
    where coalesce(n.available, false) = true
      and n.status in ('READY','AVAILABLE','IDLE','ONLINE')
      -- hard gate 1: fresh heartbeat (stored READY is never liveness evidence)
      and public.darkstar_compute_node_is_fresh_v2(n.last_seen, now(), p.ttl, p.skew)
  ),
  eligible as (
    select c.*, p.*
    from candidates c, params p
    where
      -- hard gate 2: positive memory requirement needs KNOWN stored memory >= minimum
      (p.min_memory_gb <= 0 or (c.stored_memory_gb is not null and c.stored_memory_gb >= p.min_memory_gb))
      -- hard gate 3: required accelerator must be present in declared capability
      and (not p.accelerator_hard or p.required_accelerator = '' or (c.cap->'accelerators') ? p.required_accelerator)
      -- hard gate 4: GPU-required tasks need a declared GPU accelerator
      and (not p.gpu_required or (c.cap->'accelerators') ?| array['webgpu','cuda_tensor','metal_mlx'])
  )
  select
    e.node_id,
    round((
      case when coalesce(e.stored_memory_gb, 0) >= e.min_memory_gb then 40 else 0 end
      + case
          when e.required_accelerator = 'neural_engine' and e.cap->'accelerators' ? 'neural_engine' then 30
          when e.required_accelerator = 'cuda_tensor' and e.cap->'accelerators' ? 'cuda_tensor' then 30
          when e.required_accelerator = 'metal_mlx' and e.cap->'accelerators' ? 'metal_mlx' then 30
          when e.required_accelerator = '' then 10
          else 0
        end
      + case
          when lower(coalesce(p_task_profile->>'task_family','')) in ('llm','reasoning','coding')
               and e.cap->>'ai_role' in ('ai_accelerator','gpu_ai_accelerator') then 20
          when lower(coalesce(p_task_profile->>'task_family','')) in ('vision','image')
               and e.cap->'accelerators' ? 'webgpu' then 15
          else 0
        end
      + 10 -- every eligible row is fresh by construction
    )::numeric, 2) as score,
    e.cap->>'platform_family',
    e.cap->'accelerators',
    e.stored_memory_gb,
    e.cap->>'ai_role',
    jsonb_build_object(
      'task_family', p_task_profile->>'task_family',
      'preferred_accelerator', p_task_profile->>'preferred_accelerator',
      'memory_ok', e.stored_memory_gb is not null and e.stored_memory_gb >= e.min_memory_gb,
      'heartbeat_fresh', true,
      'eligibility', 'hard_gates_v2'
    )
  from eligible e
  order by score desc, e.node_id;
$$;

REVOKE EXECUTE ON FUNCTION public.darkstar_compute_node_is_fresh_v2(timestamptz, timestamptz, interval, interval) FROM PUBLIC, anon;
-- TASK-PATCH-H: rank v2 is SECURITY INVOKER and calls this helper.
GRANT EXECUTE ON FUNCTION public.darkstar_compute_node_is_fresh_v2(timestamptz, timestamptz, interval, interval) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.darkstar_rank_compute_nodes_v2(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.darkstar_rank_compute_nodes_v2(jsonb) TO authenticated;

COMMIT;

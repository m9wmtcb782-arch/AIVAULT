-- TASK-NORM-D draft. NOT a migration. Do not place under supabase/migrations/.
-- Creates public.darkstar_normalize_compute_capability_v2 ALONGSIDE the original
-- public.darkstar_normalize_compute_capability, which is NOT modified.
-- No table writes, no DELETE, RLS untouched.
-- Never run on production clcddygkaaqqtsbswgdf without 開創者 approval.

-- Remove previously normalized output from a jsonb input so it can never be
-- used as evidence again (breaks the self-reinforcing feedback loop).
create or replace function public.darkstar_compute_strip_prior_output_v2(p jsonb)
returns jsonb
language sql
immutable
security invoker
as $$
  select case
    when p is null or jsonb_typeof(p) <> 'object' then coalesce(p, '{}'::jsonb)
    else p - array[
      'aivault_compute_capability',
      'platform_family',
      'accelerators',
      'ai_role',
      'recognition_version',
      'runtime_environment',
      'provenance',
      'normalizer_version'
    ]
  end
$$;


-- TASK-PATCH-H: drop object entries whose value is an explicit negative flag
-- (false, "false", null, 0, "0", "no", "off", "disabled", "none", "unsupported"),
-- recursively, so a key such as "webgpu": false is never read as accelerator evidence.
create or replace function public.darkstar_compute_drop_negative_flags_v2(p jsonb)
returns jsonb
language plpgsql
immutable
security invoker
as $$
declare
  k text;
  v jsonb;
  out jsonb;
begin
  if p is null then
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(p) = 'object' then
    out := '{}'::jsonb;
    for k, v in select key, value from jsonb_each(p) loop
      if jsonb_typeof(v) = 'boolean' and v = 'false'::jsonb then
        continue;
      elsif jsonb_typeof(v) = 'null' then
        continue;
      elsif jsonb_typeof(v) = 'number' and (v::text)::numeric = 0 then
        continue;
      elsif jsonb_typeof(v) = 'string' and lower(v #>> '{}') in ('false', '0', 'no', 'off', 'disabled', 'none', 'unsupported', 'null', '') then
        continue;
      end if;
      out := out || jsonb_build_object(k, public.darkstar_compute_drop_negative_flags_v2(v));
    end loop;
    return out;
  elsif jsonb_typeof(p) = 'array' then
    select coalesce(jsonb_agg(public.darkstar_compute_drop_negative_flags_v2(e)), '[]'::jsonb)
      into out
      from jsonb_array_elements(p) e
     where not (
       (jsonb_typeof(e) = 'boolean' and e = 'false'::jsonb)
       or jsonb_typeof(e) = 'null'
       or (jsonb_typeof(e) = 'string' and lower(e #>> '{}') in ('false', '0', 'no', 'off', 'disabled', 'none', 'unsupported', 'null', ''))
     );
    return out;
  end if;
  return p;
end
$$;

create or replace function public.darkstar_normalize_compute_capability_v2(
  p_platform text default null,
  p_gpu jsonb default '{}'::jsonb,
  p_capability jsonb default '{}'::jsonb,
  p_accelerator jsonb default '{}'::jsonb,
  p_memory_gb numeric default null
) returns jsonb
language sql
stable
security invoker
as $$
  with raw as (
    select
      lower(coalesce(p_platform, '')) as plat,
      lower(coalesce(public.darkstar_compute_drop_negative_flags_v2(public.darkstar_compute_strip_prior_output_v2(p_gpu))::text, '')) as gpu_s,
      lower(coalesce(public.darkstar_compute_drop_negative_flags_v2(public.darkstar_compute_strip_prior_output_v2(p_capability))::text, '')) as cap_s,
      lower(coalesce(public.darkstar_compute_drop_negative_flags_v2(public.darkstar_compute_strip_prior_output_v2(p_accelerator))::text, '')) as acc_s,
      public.darkstar_compute_drop_negative_flags_v2(public.darkstar_compute_strip_prior_output_v2(p_gpu)) as gpu_raw,
      public.darkstar_compute_drop_negative_flags_v2(public.darkstar_compute_strip_prior_output_v2(p_capability)) as cap_raw
  ),
  ev as (
    select
      plat,
      plat || ' ' || gpu_s || ' ' || cap_s || ' ' || acc_s as s,
      gpu_raw,
      cap_raw
    from raw
  ),
  fam as (
    select
      case
        -- Android first: Android / WeChat WebView UAs contain "AppleWebKit" and "Linux".
        when plat ~ 'android' or (plat = '' and s ~ 'android') then 'android'
        when plat ~ '(iphone|ipad|ipod)' or plat ~ '(^|[^a-z])ios([^a-z]|$)' then 'apple_mobile'
        when plat = '' and s ~ '(iphone|ipad|ipod)' then 'apple_mobile'
        -- Apple Silicon only with explicit macOS + Apple Silicon raw evidence.
        when (plat ~ '(macintosh|mac os|macos)' or (plat = '' and s ~ '(macintosh|mac os|macos)'))
             and s ~ '(apple silicon|apple m[1-9]|\mm[1-9]( pro| max| ultra)?\M|\marm64\M|\maarch64\M)'
          then 'apple_silicon'
        when plat ~ 'windows' or (plat = '' and s ~ 'windows') then 'windows'
        when plat ~ '(linux|x11|cros)' or (plat = '' and s ~ '(linux|x11)') then 'linux'
        else 'unknown'
      end as platform_family,
      case
        when s ~ 'micromessenger' then 'wechat_webview'
        when plat ~ '(android)' and s ~ '(; wv\)|\bwv\b)' then 'android_webview'
        when s ~ '(electron)' then 'electron'
        when plat <> '' then 'browser'
        else 'unknown'
      end as runtime_environment,
      s,
      gpu_raw,
      cap_raw
    from ev
  ),
  acc as (
    select
      platform_family,
      runtime_environment,
      array_remove(array[
        -- Metal/MLX only from raw evidence, and never on android / apple_mobile / windows / linux.
        case when platform_family in ('apple_silicon', 'unknown')
               and s ~ '(^|[^a-z])(metal|mlx)([^a-z]|$)'
             then 'metal_mlx' end,
        case when s ~ '(^|[^a-z])(cuda|tensor core|tensor_core)([^a-z]|$)' then 'cuda_tensor' end,
        case when s ~ '(neural engine|neural_engine|\mnpu\M)' then 'neural_engine' end,
        case when s ~ '(^|[^a-z])rocm([^a-z]|$)' then 'rocm' end,
        case when s ~ 'webgpu' then 'webgpu' end
      ], null) as accelerators,
      s, gpu_raw, cap_raw
    from fam
  )
  select jsonb_build_object(
    'platform_family', platform_family,
    'runtime_environment', runtime_environment,
    'accelerators', to_jsonb(accelerators),
    'memory_gb', coalesce(
      p_memory_gb,
      case when coalesce(gpu_raw->>'memory_gb', cap_raw->>'memory_gb', cap_raw->>'device_memory_gb', '') ~ '^[0-9]+(\.[0-9]+)?$'
           then coalesce(gpu_raw->>'memory_gb', cap_raw->>'memory_gb', cap_raw->>'device_memory_gb')::numeric end
    ),
    'ai_role', case
      when 'neural_engine' = any(accelerators) then 'ai_accelerator'
      when 'cuda_tensor' = any(accelerators) then 'gpu_ai_accelerator'
      when 'webgpu' = any(accelerators) then 'browser_gpu'
      else 'general_compute'
    end,
    'recognition_version', 'darkstar-compute-capability-v2',
    'provenance', jsonb_build_object(
      'platform_source', case when coalesce(p_platform, '') <> '' then 'p_platform' else 'raw_fields_without_p_platform' end,
      'ignored_prior_output', true,
      'accelerator_evidence', 'raw_fields_only'
    )
  )
  from acc;
$$;

revoke execute on function public.darkstar_compute_strip_prior_output_v2(jsonb) from public, anon;
revoke execute on function public.darkstar_compute_drop_negative_flags_v2(jsonb) from public, anon;
-- TASK-PATCH-H: v2 is SECURITY INVOKER, so authenticated must be able to execute its helpers.
grant execute on function public.darkstar_compute_strip_prior_output_v2(jsonb) to authenticated;
grant execute on function public.darkstar_compute_drop_negative_flags_v2(jsonb) to authenticated;
revoke execute on function public.darkstar_normalize_compute_capability_v2(text,jsonb,jsonb,jsonb,numeric) from public, anon;
grant execute on function public.darkstar_normalize_compute_capability_v2(text,jsonb,jsonb,jsonb,numeric) to authenticated;

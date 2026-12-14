-- Platform Admin paging and totals in SQL. PostgREST returns at most max_rows (1000) rows per
-- response with no error, so totals computed in Node go wrong past that size.
-- Additive only: two read-only functions, service_role only.

create or replace function public.admin_list_workspaces(
  p_query text,
  p_limit int,
  p_offset int
)
returns table (
  workspace_id uuid,
  workspace_name text,
  owner_id uuid,
  owner_email text,
  discord_username text,
  discord_avatar_url text,
  credits_remaining bigint,
  cloud_runs bigint,
  usd_spent numeric,
  last_activity_at timestamptz,
  created_at timestamptz,
  storage_bytes bigint,
  storage_objects int,
  storage_reconciled_at timestamptz,
  total_count bigint
)
language plpgsql stable security definer set search_path = public
as $$
declare
  q text := lower(trim(coalesce(p_query, '')));
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  -- Pick the page first, so only its workspaces have their ledger added up.
  with page as (
    select w.id, w.name, w.owner_id, w.created_at,
           u.email::text as email, p.discord_username, p.discord_avatar_url,
           count(*) over () as total
      from public.workspaces w
      left join auth.users u on u.id = w.owner_id
      left join public.user_profiles p on p.user_id = w.owner_id
      -- strpos, not ilike: "%" and "_" in a search are plain text.
      where q = ''
         or strpos(lower(w.name), q) > 0
         or strpos(lower(u.email), q) > 0
         or strpos(lower(p.discord_username), q) > 0
         or strpos(w.id::text, q) > 0
      order by w.created_at desc, w.id desc
      limit greatest(p_limit, 0) offset greatest(p_offset, 0)
  )
  select page.id, page.name, page.owner_id, page.email, page.discord_username, page.discord_avatar_url,
         coalesce(cw.monthly_credits_remaining::bigint + cw.topup_credits_balance, 0),
         l.runs, l.usd, coalesce(l.last_at, page.created_at), page.created_at,
         coalesce(s.bytes_used, 0), coalesce(s.object_count, 0), s.reconciled_at,
         page.total
    from page
    left join public.credit_wallets cw on cw.workspace_id = page.id
    left join public.workspace_storage_usage s on s.workspace_id = page.id
    cross join lateral (
      select count(*) filter (where e.action_type in ('vision_copywriting', 'scene_generation')) as runs,
             coalesce(sum(e.estimated_usd_cost)
               filter (where e.action_type in ('vision_copywriting', 'scene_generation')), 0) as usd,
             max(e.created_at) as last_at
        from public.credit_ledger e
        where e.workspace_id = page.id
    ) l
    order by page.created_at desc, page.id desc;
end;
$$;

create or replace function public.admin_summary(p_month_start timestamptz)
returns table (
  workspace_count bigint,
  credits_outstanding bigint,
  monthly_cloud_runs bigint,
  monthly_usd_spent numeric,
  bucket_bytes bigint,
  bucket_objects bigint,
  storage_reconciled_at timestamptz
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    (select count(*) from public.workspaces),
    (select coalesce(sum(cw.monthly_credits_remaining::bigint + cw.topup_credits_balance), 0)::bigint
       from public.credit_wallets cw),
    l.runs, l.usd, s.bytes, s.objects, s.reconciled
  from
    (select count(*) as runs, coalesce(sum(e.estimated_usd_cost), 0) as usd
       from public.credit_ledger e
       where e.created_at >= p_month_start
         and e.action_type in ('vision_copywriting', 'scene_generation')) l,
    (select coalesce(sum(u.bytes_used), 0)::bigint as bytes,
            coalesce(sum(u.object_count), 0)::bigint as objects,
            max(u.reconciled_at) as reconciled
       from public.workspace_storage_usage u) s;
end;
$$;

revoke execute on function public.admin_list_workspaces(text, int, int) from public, anon, authenticated;
grant execute on function public.admin_list_workspaces(text, int, int) to service_role;

revoke execute on function public.admin_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_summary(timestamptz) to service_role;

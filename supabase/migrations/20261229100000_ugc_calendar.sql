-- UGC video calendar: one production plan per company (the weekly "volume
-- dial") and the dated video slots it produces. Nothing is rendered or
-- published from here; publishing stays in social_posts.
--
-- Members read their own company's rows. All writes go through the functions
-- below, which check the caller's company and role themselves.

create table if not exists public.ugc_plans (
  company_id uuid primary key references public.companies(id) on delete cascade,
  videos_per_week smallint not null default 3 check (videos_per_week between 0 and 14),
  post_days smallint[] not null default '{1,2,3,4,5,6,7}'
    check (cardinality(post_days) between 1 and 7 and post_days <@ '{1,2,3,4,5,6,7}'::smallint[]),
  post_times time[] not null default '{11:00,17:00}' check (cardinality(post_times) between 1 and 3),
  timezone text not null default 'Europe/Copenhagen' check (timezone = 'Europe/Copenhagen'),
  language text not null default 'da' check (language in ('da','en','de')),
  brief text not null default '' check (char_length(brief) <= 4000),
  paused boolean not null default false,
  version integer not null default 1,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.ugc_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.ugc_plans(company_id) on delete cascade,
  -- the calendar slot this item was created for; it keeps it when moved, so it is not created twice
  slot_at timestamptz not null,
  scheduled_for timestamptz not null,
  topic text not null default '' check (char_length(topic) <= 200),
  script text not null default '' check (char_length(script) <= 4000),
  status text not null default 'planned' check (status in ('planned','scripted','approved','cancelled')),
  edited boolean not null default false,
  version integer not null default 1,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, slot_at),
  check ((status = 'approved') = (approved_at is not null))
);
create index if not exists ugc_items_calendar_idx on public.ugc_items(company_id, scheduled_for);
-- never two live videos at the same instant
create unique index if not exists ugc_items_one_per_time on public.ugc_items(company_id, scheduled_for) where status <> 'cancelled';

alter table public.ugc_plans enable row level security;
alter table public.ugc_items enable row level security;
create policy ugc_plans_select on public.ugc_plans for select to authenticated
  using (company_id = public.get_user_company_id(auth.uid()));
create policy ugc_items_select on public.ugc_items for select to authenticated
  using (company_id = public.get_user_company_id(auth.uid()));
revoke all on public.ugc_plans, public.ugc_items from anon, authenticated;
grant select on public.ugc_plans, public.ugc_items to authenticated;
grant all on public.ugc_plans, public.ugc_items to service_role;

-- True when the signed-in user has one of the roles in their own company.
create or replace function public.ugc_caller_has(p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles r
    where r.user_id = auth.uid() and r.role::text = any (p_roles)
      and (r.role::text = 'system_admin' or r.company_id = public.get_user_company_id(auth.uid()))
  )
$$;

-- Makes the next 28 days match the plan. Items someone has touched are kept and
-- count towards their week; untouched ones are added or removed as the dial changes.
create or replace function public.ugc_fill_calendar(p_company uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  p public.ugc_plans%rowtype;
  wanted timestamptz[] := '{}';
  v_week date;
  v_kept int;
begin
  perform pg_advisory_xact_lock(hashtextextended('ugc_calendar:' || p_company::text, 0));
  select * into p from public.ugc_plans where company_id = p_company;
  if not found then return; end if;

  if not p.paused and p.videos_per_week > 0 then
    for w in 0..4 loop
      v_week := date_trunc('week', now() at time zone p.timezone)::date + w * 7;

      select count(*) into v_kept from public.ugc_items i
      where i.company_id = p_company and (i.edited or i.status <> 'planned' or i.slot_at <= now())
        and (i.scheduled_for at time zone p.timezone)::date >= v_week
        and (i.scheduled_for at time zone p.timezone)::date < v_week + 7;

      wanted := wanted || array(
        with week_slots as (
          select d.day, t.at_time,
                 (row_number() over (order by d.day, t.at_time) - 1)::int as idx,
                 (count(*) over ())::int as total
          from (select distinct unnest(p.post_days) as day) d
          cross join (select distinct unnest(p.post_times) as at_time) t
        ), picked as (
          -- spread the chosen number evenly across the week
          select ((v_week + (s.day - 1)) + s.at_time) at time zone p.timezone as at
          from week_slots s
          where s.idx in (
            select (i * s.total) / least(p.videos_per_week::int, s.total)
            from generate_series(0, least(p.videos_per_week::int, s.total) - 1) i
          )
        )
        select k.at from picked k
        where k.at > now() and k.at <= now() + interval '28 days'
          and not exists (
            select 1 from public.ugc_items i
            where i.company_id = p_company and (i.edited or i.status <> 'planned')
              and (i.slot_at = k.at or i.scheduled_for = k.at))
        order by k.at
        limit greatest(0, p.videos_per_week - v_kept)
      );
    end loop;
  end if;

  delete from public.ugc_items
  where company_id = p_company and status = 'planned' and not edited
    and slot_at > now() and not (slot_at = any (wanted));

  insert into public.ugc_items (company_id, slot_at, scheduled_for)
  select p_company, s, s from unnest(wanted) s
  on conflict do nothing;
end $$;

-- p_version is the plan version the editor started from (0 when there was none).
create or replace function public.ugc_save_plan(
  p_version integer, p_videos_per_week integer, p_post_days integer[], p_post_times text[],
  p_language text, p_brief text, p_paused boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ugc_calendar:' || v_company::text, 0));
  if coalesce((select version from public.ugc_plans where company_id = v_company), 0) <> p_version then
    raise exception 'ugc_changed_meanwhile';
  end if;
  insert into public.ugc_plans (company_id, videos_per_week, post_days, post_times, language, brief, paused, updated_by)
  values (v_company, p_videos_per_week, p_post_days::smallint[], p_post_times::time[], p_language, coalesce(p_brief, ''), p_paused, auth.uid())
  on conflict (company_id) do update set
    videos_per_week = excluded.videos_per_week, post_days = excluded.post_days, post_times = excluded.post_times,
    language = excluded.language, brief = excluded.brief, paused = excluded.paused,
    version = public.ugc_plans.version + 1, updated_by = excluded.updated_by, updated_at = now();
  perform public.ugc_fill_calendar(v_company);
end $$;

-- Rolls the 28-day window forward.
create or replace function public.ugc_refresh_calendar()
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','employee','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  perform public.ugc_fill_calendar(v_company);
end $$;

-- A changed text or time always drops an earlier approval.
create or replace function public.ugc_update_item(
  p_id uuid, p_version integer, p_topic text, p_script text, p_scheduled_for timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_user_company_id(auth.uid());
begin
  if v_company is null or not public.ugc_caller_has(array['owner','company_admin','manager','employee','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  if p_scheduled_for is null or p_scheduled_for <= now() then
    raise exception 'ugc_time_in_past';
  end if;
  update public.ugc_items set
    topic = coalesce(p_topic, ''), script = coalesce(p_script, ''), scheduled_for = p_scheduled_for,
    status = case when coalesce(p_script, '') ~ '\S' then 'scripted' else 'planned' end,
    edited = true, approved_at = null, approved_by = null, version = version + 1, updated_at = now()
  where id = p_id and company_id = v_company and version = p_version and status <> 'cancelled';
  if not found then raise exception 'ugc_changed_meanwhile'; end if;
exception when unique_violation then
  raise exception 'ugc_time_taken';
end $$;

create or replace function public.ugc_set_item_status(p_id uuid, p_version integer, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.get_user_company_id(auth.uid());
  it public.ugc_items%rowtype;
begin
  if v_company is null
     or not public.ugc_caller_has(array['owner','company_admin','manager','system_admin']) then
    raise exception 'ugc_forbidden' using errcode = '42501';
  end if;
  if p_status not in ('approved','cancelled') then raise exception 'ugc_bad_status'; end if;
  select * into it from public.ugc_items
  where id = p_id and company_id = v_company and version = p_version for update;
  if not found or it.status = 'cancelled' then raise exception 'ugc_changed_meanwhile'; end if;
  if p_status = 'approved' then
    if it.script !~ '\S' then raise exception 'ugc_script_missing'; end if;
    if it.scheduled_for <= now() then raise exception 'ugc_time_in_past'; end if;
  end if;
  update public.ugc_items set
    status = p_status, edited = true, version = version + 1, updated_at = now(),
    approved_at = case when p_status = 'approved' then now() end,
    approved_by = case when p_status = 'approved' then auth.uid() end
  where id = p_id;
end $$;

revoke all on function public.ugc_caller_has(text[]) from public, anon, authenticated;
revoke all on function public.ugc_fill_calendar(uuid) from public, anon, authenticated;
revoke all on function public.ugc_save_plan(integer, integer, integer[], text[], text, text, boolean) from public, anon;
revoke all on function public.ugc_refresh_calendar() from public, anon;
revoke all on function public.ugc_update_item(uuid, integer, text, text, timestamptz) from public, anon;
revoke all on function public.ugc_set_item_status(uuid, integer, text) from public, anon;
grant execute on function public.ugc_save_plan(integer, integer, integer[], text[], text, text, boolean) to authenticated;
grant execute on function public.ugc_refresh_calendar() to authenticated;
grant execute on function public.ugc_update_item(uuid, integer, text, text, timestamptz) to authenticated;
grant execute on function public.ugc_set_item_status(uuid, integer, text) to authenticated;

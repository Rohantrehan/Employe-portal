-- =====================================================================
-- 0032  Manager role
--
-- A manager is a normal employee (profiles.is_manager) who also gets one
-- extra page: "Team today" - who is working right now and their phone
-- number. No admin rights, nothing else.
-- =====================================================================

alter table public.profiles add column if not exists is_manager boolean not null default false;
alter table public.profiles drop constraint if exists profiles_manager_is_employee;
alter table public.profiles add constraint profiles_manager_is_employee
  check (not is_manager or (role = 'employee' and not is_hr));

create or replace function public.is_manager()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and exists (
       select 1 from public.profiles
       where id = auth.uid() and is_active and is_manager and role = 'employee'
         and (left_on is null or left_on >= public.local_today())
     );
$$;
revoke execute on function public.is_manager() from anon, public;
grant  execute on function public.is_manager() to authenticated;

-- ---------- my_account also says whether they are a manager ----------
drop function if exists public.my_account();
create function public.my_account()
returns table (
  id uuid, role public.app_role, is_hr boolean, is_manager boolean, emp_code text, full_name text, email text, designation text,
  avatar_url text, is_active boolean, must_change_password boolean, left_on date, former_access boolean
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.role, p.is_hr, p.is_manager, p.emp_code, p.full_name, p.email, p.designation,
         p.avatar_url, p.is_active, p.must_change_password, p.left_on, p.former_access
    from public.profiles p
   where p.id = auth.uid();
$$;
revoke execute on function public.my_account() from public, anon;
grant  execute on function public.my_account() to authenticated;

-- ---------- day_info: managers may look up anyone's day too ----------
create or replace function public.day_info(p_employee uuid, p_date date)
returns table (kind text, label text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_off     smallint[];
  v_name    text;
  v_part    public.day_part;
  v_tracked boolean;
begin
  if p_employee is distinct from auth.uid() and not public.is_admin() and not public.is_manager() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select weekly_off into v_off from public.settings where id = 1;
  select coalesce(schedule, 'standard') <> 'none' into v_tracked from public.profiles where id = p_employee;
  v_tracked := coalesce(v_tracked, true);

  select h.name into v_name
  from public.floating_swaps fs join public.holidays h on h.id = fs.holiday_id
  where fs.employee_id = p_employee and fs.status = 'approved' and fs.new_date = p_date
  limit 1;
  if v_name is not null then
    return query select 'holiday'::text, v_name || ' (moved)';
    return;
  end if;

  if extract(dow from p_date)::smallint = any (coalesce(v_off, '{0}')) then
    return query select 'weekly_off'::text, 'Weekly off'::text;
    return;
  end if;

  select h.name into v_name
  from public.holidays h
  where h.date = p_date
    and not exists (
      select 1 from public.floating_swaps fs
      where fs.holiday_id = h.id and fs.employee_id = p_employee and fs.status = 'approved'
    );
  if v_name is not null then
    return query select 'holiday'::text, v_name;
    return;
  end if;

  select lt.name, lr.day_part into v_name, v_part
  from public.leave_requests lr join public.leave_types lt on lt.id = lr.leave_type_id
  where lr.employee_id = p_employee and lr.status = 'approved' and p_date between lr.start_date and lr.end_date
  order by (lr.day_part = 'full') desc
  limit 1;
  if v_name is not null then
    if v_part = 'full' then
      return query select 'leave'::text, v_name;
    elsif not v_tracked then
      return query select 'untracked'::text, v_name || case when v_part = 'first_half' then ' (first half)' else ' (second half)' end;
    else
      return query select 'half_leave'::text, v_name || case when v_part = 'first_half' then ' (first half)' else ' (second half)' end;
    end if;
    return;
  end if;

  if not v_tracked then
    return query select 'untracked'::text, null::text;
    return;
  end if;
  return query select 'working'::text, null::text;
end $$;

-- ---------- Manager: who is working right now, with phone numbers ----------
create or replace function public.team_now()
returns table (
  employee_id uuid,
  full_name   text,
  emp_code    text,
  designation text,
  avatar_url  text,
  phone       text,
  work_date   date,
  day_kind    text,
  day_label   text,
  clock_in    timestamptz,
  clock_out   timestamptz,
  status      public.attendance_status,
  is_late     boolean,
  shift_start text,
  shift_end   text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (public.is_manager() or public.is_admin()) then
    raise exception 'Only managers can see the team.' using errcode = '42501';
  end if;

  return query
  select p.id, p.full_name, p.emp_code, p.designation, p.avatar_url, p.phone, d.day,
         di.kind, di.label, a.clock_in, a.clock_out, a.status, a.is_late,
         to_char(sh.start_at, 'HH24:MI'), to_char(sh.end_at, 'HH24:MI')
  from public.profiles p
  cross join lateral (select public._shift_date(p.id) as day) d
  cross join lateral public.day_info(p.id, d.day) di
  cross join lateral public._employee_shift(p.id) sh
  left join public.attendance a on a.employee_id = p.id and a.work_date = d.day
  where p.is_active
    and p.role = 'employee'
    and (p.date_of_joining is null or p.date_of_joining <= d.day)
    and (p.left_on is null or p.left_on >= d.day)
  order by p.emp_code;
end $$;
revoke execute on function public.team_now() from public, anon;
grant  execute on function public.team_now() to authenticated;

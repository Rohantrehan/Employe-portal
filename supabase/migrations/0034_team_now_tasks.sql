-- =====================================================================
-- 0034  Team today (managers): also show each person's task list for
--       the day (title + done). Nothing else about the day is added.
-- =====================================================================

drop function if exists public.team_now();
create function public.team_now()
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
  shift_end   text,
  tasks       jsonb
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
         to_char(sh.start_at, 'HH24:MI'), to_char(sh.end_at, 'HH24:MI'),
         coalesce((
           select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'planned', t.planned, 'done', t.done)
                            order by t.planned desc, t.sort_order)
           from public.attendance_tasks t where t.attendance_id = a.id
         ), '[]'::jsonb)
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

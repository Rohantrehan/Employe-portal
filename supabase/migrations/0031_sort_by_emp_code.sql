-- =====================================================================
-- 0031  Employee lists sorted by employee code (EP-001, EP-002, ...)
--       instead of by name: team board (team_day) and payroll sheet.
-- =====================================================================

create or replace function public.team_day(p_date date)
returns table (
  employee_id    uuid,
  full_name      text,
  emp_code       text,
  designation    text,
  avatar_url     text,
  department     text,
  day_kind       text,
  day_label      text,
  attendance_id  uuid,
  clock_in       timestamptz,
  clock_out      timestamptz,
  status         public.attendance_status,
  is_late        boolean,
  early_leave    boolean,
  worked_minutes int,
  summary        text,
  admin_note     text,
  tasks          jsonb,
  shift_start    text,
  shift_end      text,
  overnight      boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'Only admins can view the team board.' using errcode = '42501';
  end if;

  return query
  select
    p.id, p.full_name, p.emp_code, p.designation, p.avatar_url, d.name,
    di.kind, di.label,
    a.id, a.clock_in, a.clock_out, a.status, a.is_late, a.early_leave, a.worked_minutes, a.summary, a.admin_note,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'planned', t.planned, 'done', t.done)
                       order by t.planned desc, t.sort_order)
      from public.attendance_tasks t where t.attendance_id = a.id
    ), '[]'::jsonb),
    to_char(sh.start_at, 'HH24:MI'), to_char(sh.end_at, 'HH24:MI'), sh.overnight
  from public.profiles p
  left join public.departments d on d.id = p.department_id
  left join public.attendance a on a.employee_id = p.id and a.work_date = p_date
  cross join lateral public.day_info(p.id, p_date) di
  cross join lateral public._employee_shift(p.id) sh
  where p.is_active
    and p.role = 'employee'
    and (p.date_of_joining is null or p.date_of_joining <= p_date)
  order by p.emp_code;
end $$;

create or replace function public.payroll_month(p_month date)
returns table (
  employee_id       uuid,
  full_name         text,
  emp_code          text,
  designation       text,
  avatar_url        text,
  is_active         boolean,
  left_on           date,
  profile_basic     numeric,
  working_days      numeric,
  present_days      numeric,
  leave_days        numeric,
  overtime_hours    numeric,
  late_days         int,
  payslip_id        uuid,
  basic_salary      numeric,
  excellence_bonus  numeric,
  rating            numeric,
  performance_bonus numeric,
  night_shift_pay   numeric,
  deduction         numeric,
  remarks           text,
  net_pay           numeric,
  status            public.payslip_status,
  payment_status    public.payment_status,
  paid_on           date,
  payment_ref       text,
  published_at      timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not public.is_admin() then
    raise exception 'Only admins can view payroll.' using errcode = '42501';
  end if;

  return query
  select p.id, p.full_name, p.emp_code, p.designation, p.avatar_url, p.is_active, p.left_on, p.basic_salary,
         st.working_days, st.present_days, st.leave_days, st.overtime_hours,
         public._late_days(p.id, v_start),
         ps.id, ps.basic_salary, ps.excellence_bonus, ps.rating, ps.performance_bonus, ps.night_shift_pay, ps.deduction, ps.remarks, ps.net_pay,
         ps.status, ps.payment_status, ps.paid_on, ps.payment_ref, ps.published_at
  from public.profiles p
  left join public.payslips ps on ps.employee_id = p.id and ps.month = v_start
  cross join lateral public._payroll_stats(p.id, v_start) st
  where p.role = 'employee'
    and (ps.id is not null or (
          (p.is_active or p.left_on >= v_start)
          and (p.date_of_joining is null or p.date_of_joining <= v_end)
          and (p.left_on is null or p.left_on >= v_start)))
  order by p.emp_code;
end $$;

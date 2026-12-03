-- =====================================================================
-- 0029  Night shift pay is multiplied by the rating too
--
-- Net pay = (Basic + Excellence bonus + Night shift pay) x multiplier
-- Performance bonus = (Basic + Excellence bonus + Night shift pay) x (multiplier - 1)
-- Draft slips with a rating are recalculated; published slips stay as issued.
-- =====================================================================

create or replace function public.save_payslip(
  p_employee   uuid,
  p_month      date,
  p_basic      numeric,
  p_excellence numeric,
  p_rating     numeric,
  p_night      numeric,
  p_remarks    text
)
returns public.payslips
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_month   date := date_trunc('month', p_month)::date;
  v_row     public.payslips;
  v_st      record;
  v_mult    numeric := public.rating_multiplier(p_rating);
  v_remarks text := nullif(trim(coalesce(p_remarks, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only admins can edit payroll.' using errcode = '42501';
  end if;
  if v_month > date_trunc('month', public.local_today())::date then
    raise exception 'You can''t prepare payroll for a future month.';
  end if;
  if coalesce(p_basic, -1) < 0 or coalesce(p_excellence, -1) < 0 or coalesce(p_night, -1) < 0 then
    raise exception 'Amounts can''t be empty or negative.';
  end if;
  if p_basic > 100000000 or p_excellence > 100000000 or p_night > 100000000 then
    raise exception 'That amount is too large.';
  end if;
  if v_mult is null then
    raise exception 'Pick a rating: 5, 4.5, 4, 3.5 or 3.';
  end if;
  if length(coalesce(v_remarks, '')) > 500 then
    raise exception 'Remarks can be at most 500 characters.';
  end if;
  if not exists (select 1 from public.profiles where id = p_employee and role = 'employee') then
    raise exception 'Employee not found.';
  end if;

  select * into v_row from public.payslips where employee_id = p_employee and month = v_month for update;
  if found and v_row.status = 'published' then
    raise exception 'This payslip is published. Unpublish it before editing.';
  end if;

  select * into v_st from public._payroll_stats(p_employee, v_month);

  insert into public.payslips (employee_id, month, working_days, present_days, leave_days, overtime_hours, late_days,
                               basic_salary, excellence_bonus, rating, performance_bonus, night_shift_pay, remarks, status)
  values (p_employee, v_month, v_st.working_days, v_st.present_days, v_st.leave_days, v_st.overtime_hours,
          public._late_days(p_employee, v_month),
          round(p_basic, 2), round(p_excellence, 2), p_rating,
          round((round(p_basic, 2) + round(p_excellence, 2) + round(p_night, 2)) * (v_mult - 1), 2),
          round(p_night, 2), v_remarks, 'draft')
  on conflict (employee_id, month) do update
    set working_days = excluded.working_days, present_days = excluded.present_days,
        leave_days = excluded.leave_days, overtime_hours = excluded.overtime_hours, late_days = excluded.late_days,
        basic_salary = excluded.basic_salary, excellence_bonus = excluded.excellence_bonus,
        rating = excluded.rating, performance_bonus = excluded.performance_bonus,
        night_shift_pay = excluded.night_shift_pay, remarks = excluded.remarks
  returning * into v_row;
  return v_row;
end $$;
revoke execute on function public.save_payslip(uuid, date, numeric, numeric, numeric, numeric, text) from public, anon;
grant  execute on function public.save_payslip(uuid, date, numeric, numeric, numeric, numeric, text) to authenticated;

-- Drafts follow the new rule straight away.
update public.payslips
   set performance_bonus = round((basic_salary + excellence_bonus + night_shift_pay) * (public.rating_multiplier(rating) - 1), 2)
 where status = 'draft' and rating is not null;

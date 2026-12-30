-- =====================================================================
-- 0035  HR may approve their own missed clock-out fixes and payment QR
--
-- Asked for by the company (30 Dec 2026). Only for HR (is_hr), only for
-- these two things. Leave, extra hours, floating swaps and leave balances
-- still need another admin. Every self-approval stays in the audit log
-- and is listed for the admin on the dashboard ("Self-approved by HR").
-- =====================================================================

-- ---------- Clock-out fixes: own request allowed when the reviewer is HR ----------
create or replace function public.no_self_review_except_hr()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reviewed_by is not null
     and new.reviewed_by = new.employee_id
     and (tg_op = 'INSERT' or new.reviewed_by is distinct from old.reviewed_by)
     and not exists (select 1 from public.profiles where id = new.reviewed_by and is_hr and is_active) then
    raise exception 'You can''t review your own request. Another admin has to.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.no_self_review_except_hr() from public, anon, authenticated;

drop trigger if exists no_self_review on public.clockout_fix_requests;
create trigger no_self_review before insert or update of reviewed_by on public.clockout_fix_requests
  for each row execute function public.no_self_review_except_hr();

-- ---------- Payment QR: HR may approve their own new QR ----------
create or replace function public.review_payment_qr(p_id uuid, p_approve boolean, p_note text default null)
returns public.payment_qrs
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_row  public.payment_qrs;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_self boolean;
begin
  if not public.is_admin() then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  select * into v_row from public.payment_qrs where id = p_id for update;
  if not found or v_row.status <> 'pending' then
    raise exception 'This QR is no longer waiting for approval.' using errcode = 'P0001';
  end if;
  v_self := v_row.employee_id = auth.uid();
  if v_self and not exists (select 1 from public.profiles where id = auth.uid() and is_hr) then
    raise exception 'You can''t approve your own QR. Another admin has to.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 300 then
    raise exception 'Keep the note under 300 characters.' using errcode = 'P0001';
  end if;
  if p_approve then
    update public.payment_qrs set status = 'replaced', reviewed_at = coalesce(reviewed_at, now())
     where employee_id = v_row.employee_id and status = 'active';
    update public.payment_qrs set status = 'active', reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note
     where id = p_id returning * into v_row;
  else
    update public.payment_qrs set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note
     where id = p_id returning * into v_row;
  end if;
  perform public.log_action(case when p_approve then 'payment_qr.approve' else 'payment_qr.reject' end,
                            'payment_qr', p_id::text, jsonb_build_object('employee', v_row.employee_id, 'self_approved', v_self));
  return v_row;
end $$;
revoke execute on function public.review_payment_qr(uuid, boolean, text) from public, anon;
grant  execute on function public.review_payment_qr(uuid, boolean, text) to authenticated;

-- ---------- Admin dashboard: what HR approved for themselves ----------
create or replace function public.hr_self_approvals(p_days int default 60)
returns table (kind text, employee_id uuid, full_name text, detail text, decision text, reviewed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select * from (
    select 'clock_out'::text, f.employee_id, p.full_name,
           to_char(f.work_date, 'DD Mon') || ' · out ' || to_char(f.clock_out at time zone public.company_tz(), 'HH24:MI'),
           f.status::text, f.reviewed_at
      from public.clockout_fix_requests f join public.profiles p on p.id = f.employee_id
     where f.reviewed_by = f.employee_id and f.reviewed_at > now() - make_interval(days => p_days)
    union all
    select 'payment_qr', q.employee_id, p.full_name, 'Payment QR', q.status::text, q.reviewed_at
      from public.payment_qrs q join public.profiles p on p.id = q.employee_id
     where q.reviewed_by = q.employee_id and q.uploaded_by = q.employee_id
       and q.reviewed_at > now() - make_interval(days => p_days)
  ) s
  where public.is_admin()
  order by 6 desc;
$$;
revoke execute on function public.hr_self_approvals(int) from public, anon;
grant  execute on function public.hr_self_approvals(int) to authenticated;

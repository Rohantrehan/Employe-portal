-- =====================================================================
-- 0033  Salary payment QR codes
--
-- Each employee can have one active UPI / payment QR, used by admins on
-- the payroll sheet to pay their salary.
--  * Admin uploads -> active straight away.
--  * Employee uploads -> pending until an admin approves it; the old QR
--    stays in use until then.
-- Nothing is ever deleted: older QRs are kept as 'replaced', refused
-- ones as 'rejected', superseded requests as 'withdrawn'. Additive only.
-- =====================================================================

do $$ begin
  create type public.payment_qr_status as enum ('pending', 'active', 'replaced', 'rejected', 'withdrawn');
exception when duplicate_object then null; end $$;

create table if not exists public.payment_qrs (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references public.profiles(id),
  path         text not null,
  status       public.payment_qr_status not null,
  uploaded_by  uuid not null references public.profiles(id),
  created_at   timestamptz not null default now(),
  reviewed_by  uuid references public.profiles(id),
  reviewed_at  timestamptz,
  review_note  text check (review_note is null or length(review_note) <= 300)
);
create unique index if not exists payment_qrs_one_active  on public.payment_qrs (employee_id) where status = 'active';
create unique index if not exists payment_qrs_one_pending on public.payment_qrs (employee_id) where status = 'pending';
create index if not exists payment_qrs_employee on public.payment_qrs (employee_id, created_at desc);

alter table public.payment_qrs enable row level security;
drop policy if exists "payment qrs: own or admin" on public.payment_qrs;
create policy "payment qrs: own or admin" on public.payment_qrs for select to authenticated
  using (employee_id = auth.uid() or public.is_admin());
-- No insert/update/delete policies: changes only go through the functions below.
revoke insert, update, delete on public.payment_qrs from anon, authenticated;

-- ---------- Storage: private bucket, one folder per employee ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-qr', 'payment-qr', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "payment qr: upload own or admin" on storage.objects;
drop policy if exists "payment qr: read own or admin" on storage.objects;
create policy "payment qr: upload own or admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-qr' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
create policy "payment qr: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'payment-qr' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
-- No delete policy: QR images are kept.

create or replace function public._qr_path_ok(p_employee uuid, p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_path ~ ('^' || p_employee::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$')
     and exists (select 1 from storage.objects o where o.bucket_id = 'payment-qr' and o.name = p_path)
     and not exists (select 1 from public.payment_qrs q where q.path = p_path);
$$;
revoke execute on function public._qr_path_ok(uuid, text) from public, anon, authenticated;

-- ---------- Employee: send a new QR for approval ----------
create or replace function public.submit_payment_qr(p_path text)
returns public.payment_qrs
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_row public.payment_qrs;
begin
  if not public.is_active_user() or not exists (select 1 from public.profiles where id = v_uid and role = 'employee') then
    raise exception 'Only employees can add a payment QR.' using errcode = '42501';
  end if;
  if not public._qr_path_ok(v_uid, p_path) then
    raise exception 'Upload the QR image first.' using errcode = 'P0001';
  end if;
  -- A newer request takes the place of one still waiting.
  update public.payment_qrs set status = 'withdrawn', reviewed_at = now(), review_note = 'Replaced by a newer upload.'
   where employee_id = v_uid and status = 'pending';
  insert into public.payment_qrs (employee_id, path, status, uploaded_by)
  values (v_uid, p_path, 'pending', v_uid)
  returning * into v_row;
  return v_row;
end $$;
revoke execute on function public.submit_payment_qr(text) from public, anon;
grant  execute on function public.submit_payment_qr(text) to authenticated;

-- ---------- Admin: set an employee's QR directly ----------
create or replace function public.admin_set_payment_qr(p_employee uuid, p_path text)
returns public.payment_qrs
language plpgsql volatile security definer set search_path = '' as $$
declare v_row public.payment_qrs;
begin
  if not public.is_admin() then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  if p_employee = auth.uid() then
    raise exception 'You can''t set your own payment QR here. Upload it from your profile; another admin approves it.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles where id = p_employee and role = 'employee') then
    raise exception 'Employee not found.' using errcode = 'P0001';
  end if;
  if not public._qr_path_ok(p_employee, p_path) then
    raise exception 'Upload the QR image first.' using errcode = 'P0001';
  end if;
  update public.payment_qrs set status = 'replaced', reviewed_at = coalesce(reviewed_at, now())
   where employee_id = p_employee and status = 'active';
  update public.payment_qrs set status = 'withdrawn', reviewed_by = auth.uid(), reviewed_at = now(), review_note = 'An admin uploaded a QR instead.'
   where employee_id = p_employee and status = 'pending';
  insert into public.payment_qrs (employee_id, path, status, uploaded_by, reviewed_by, reviewed_at)
  values (p_employee, p_path, 'active', auth.uid(), auth.uid(), now())
  returning * into v_row;
  perform public.log_action('payment_qr.set', 'payment_qr', v_row.id::text, jsonb_build_object('employee', p_employee));
  return v_row;
end $$;
revoke execute on function public.admin_set_payment_qr(uuid, text) from public, anon;
grant  execute on function public.admin_set_payment_qr(uuid, text) to authenticated;

-- ---------- Admin: approve or refuse an employee's new QR ----------
create or replace function public.review_payment_qr(p_id uuid, p_approve boolean, p_note text default null)
returns public.payment_qrs
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_row  public.payment_qrs;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  select * into v_row from public.payment_qrs where id = p_id for update;
  if not found or v_row.status <> 'pending' then
    raise exception 'This QR is no longer waiting for approval.' using errcode = 'P0001';
  end if;
  if v_row.employee_id = auth.uid() then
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
                            'payment_qr', p_id::text, jsonb_build_object('employee', v_row.employee_id));
  return v_row;
end $$;
revoke execute on function public.review_payment_qr(uuid, boolean, text) from public, anon;
grant  execute on function public.review_payment_qr(uuid, boolean, text) to authenticated;

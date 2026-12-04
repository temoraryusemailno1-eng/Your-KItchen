-- =====================================================================
-- Your Kitchen V1.07 - PHASE 1 (foundation). Run AFTER 01_schema.sql and 02_seed.sql. Safe to run again.
-- Adds: gender + verified Gmail, 18+ rule, email codes, forgot-PIN (email code or admin ticket),
--       account deletion with "welcome reward used" memory, GPS-pin required addresses.
-- Email sending is free: Brevo (300 mails/day). See SETUP.md "Email codes". Until you add a key,
-- email_mode = 'off' and the app skips the code step (Gmail format is still enforced).
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_net with schema extensions;

-- ---------- contacts: gender, verified email ----------
alter table public.contacts add column if not exists gender text check (gender in ('male','female','other'));
alter table public.contacts add column if not exists email_verified boolean not null default false;
alter table public.contacts add column if not exists welcome_blocked boolean not null default false;
create unique index if not exists contacts_email_unique on public.contacts (lower(email)) where email is not null;
alter table public.profiles add column if not exists deleted_at timestamptz;

insert into public.private_settings(key, value) values
  ('email_mode', 'off'),                       -- 'off' or 'brevo'
  ('brevo_key', ''),
  ('email_from', ''),                         -- a sender you verified in Brevo, e.g. yourkitchen.app@gmail.com
  ('email_pepper', encode(extensions.gen_random_bytes(16), 'hex')),
  ('pin_ticket_auto', 'off')                  -- 'on' = tickets approve themselves (not recommended)
on conflict (key) do nothing;

-- ---------- tables ----------
create table if not exists public.email_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid, phone text, email text not null,
  purpose text not null check (purpose in ('verify','reset')),
  code_hash text not null, expires_at timestamptz not null,
  attempts int not null default 0, used boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists email_codes_user on public.email_codes(user_id, created_at desc);
create index if not exists email_codes_phone on public.email_codes(phone, created_at desc);

create table if not exists public.pin_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  phone text not null, note text default '', token text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','used')),
  decided_by uuid, decided_at timestamptz, decision_note text,
  created_at timestamptz not null default now()
);
create table if not exists public.welcome_used (hash text primary key, created_at timestamptz not null default now());

alter table public.email_codes enable row level security;
alter table public.pin_tickets enable row level security;
alter table public.welcome_used enable row level security;
drop policy if exists tickets_read on public.pin_tickets;
create policy tickets_read on public.pin_tickets for select to authenticated using (public.has_perm('users'));

-- ---------- helpers ----------
create or replace function public._pepper() returns text language sql stable security definer set search_path = public as
$$ select value from public.private_settings where key = 'email_pepper' $$;
create or replace function public._h(p_text text) returns text language sql stable security definer set search_path = public, extensions as
$$ select encode(digest(lower(trim(p_text)) || public._pepper(), 'sha256'), 'hex') $$;
create or replace function public._mask_email(e text) returns text language sql immutable as
$$ select left(split_part(e,'@',1), 2) || '***@' || split_part(e,'@',2) $$;

create or replace function public.welcome_used_by(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select c.welcome_blocked from public.contacts c where c.user_id = p_user), false) $$;

-- send a mail through Brevo (free). Returns false when email is switched off.
create or replace function public._send_mail(p_to text, p_subject text, p_text text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare v_mode text; v_key text; v_from text;
begin
  select value into v_mode from public.private_settings where key = 'email_mode';
  if coalesce(v_mode, 'off') <> 'brevo' then return false; end if;
  select value into v_key from public.private_settings where key = 'brevo_key';
  select value into v_from from public.private_settings where key = 'email_from';
  if coalesce(v_key, '') = '' or coalesce(v_from, '') = '' then return false; end if;
  perform net.http_post(url := 'https://api.brevo.com/v3/smtp/email',
    headers := jsonb_build_object('api-key', v_key, 'content-type', 'application/json', 'accept', 'application/json'),
    body := jsonb_build_object('sender', jsonb_build_object('name', 'Your Kitchen', 'email', v_from),
      'to', jsonb_build_array(jsonb_build_object('email', p_to)), 'subject', p_subject, 'textContent', p_text));
  return true;
end $$;

create or replace function public.email_mode_on() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.private_settings where key = 'email_mode' and value = 'brevo')
      and exists (select 1 from public.private_settings where key = 'brevo_key' and value <> '') $$;
grant execute on function public.email_mode_on() to anon, authenticated;

-- ---------- profile: Gmail (lowercase), gender, 18+, digits-only alternative number ----------
drop function if exists public.save_profile(text, text, text, date);
create or replace function public.save_profile(p_name text, p_email text, p_alt_phone text, p_dob date, p_gender text)
returns void language plpgsql security definer set search_path = public as $$
declare v_alt text := nullif(regexp_replace(coalesce(p_alt_phone,''), '\s', '', 'g'), ''); v_phone text; v_mail text := trim(coalesce(p_email,''));
        v_old text; v_oldv boolean;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'Please enter your name'; end if;
  if p_gender is null or p_gender not in ('male','female','other') then raise exception 'Please choose male, female or other'; end if;
  if p_dob is null then raise exception 'Date of birth is needed'; end if;
  if p_dob > current_date or p_dob < date '1920-01-01' then raise exception 'Date of birth looks wrong'; end if;
  if age(current_date, p_dob) < interval '18 years' then raise exception 'You must be 18 or older. Please ask a parent to order for you.'; end if;
  if v_mail !~ '^[a-z0-9.]{6,30}@gmail\.com$' then raise exception 'Use your Gmail address in small letters, like name@gmail.com'; end if;
  select phone into v_phone from public.contacts where user_id = auth.uid();
  if v_alt is not null then
    if v_alt !~ '^[0-9]{10}$' then raise exception 'Alternative number must be exactly 10 digits (numbers only)'; end if;
    if v_alt = v_phone then raise exception 'Alternative number must be different from your main number'; end if;
  end if;
  if exists (select 1 from public.contacts where lower(email) = v_mail and user_id <> auth.uid()) then raise exception 'This Gmail is already used by another account'; end if;
  select email, email_verified into v_old, v_oldv from public.contacts where user_id = auth.uid();
  update public.profiles set name = left(trim(p_name),60), profile_done = true where id = auth.uid();
  update public.contacts set alt_phone = v_alt, email = v_mail, dob = p_dob, gender = p_gender, updated_at = now(),
         email_verified = case when lower(coalesce(v_old,'')) = v_mail then coalesce(v_oldv,false) else false end,
         welcome_blocked = exists (select 1 from public.welcome_used w where w.hash = public._h(v_phone) or w.hash = public._h(v_mail))
   where user_id = auth.uid();
end $$;

-- ---------- email verification at sign-up ----------
create or replace function public.send_verify_code() returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_mail text; v_code text; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select email into v_mail from public.contacts where user_id = auth.uid();
  if v_mail is null then raise exception 'Save your Gmail first'; end if;
  if not public.email_mode_on() then return 'skipped'; end if;
  if exists (select 1 from public.email_codes where user_id = auth.uid() and purpose = 'verify' and created_at > now() - interval '60 seconds') then
    raise exception 'Please wait a minute before asking for another code'; end if;
  if (select count(*) from public.email_codes where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many codes. Try again in an hour'; end if;
  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  insert into public.email_codes(user_id, email, purpose, code_hash, expires_at) values (auth.uid(), v_mail, 'verify', public._h(v_code), now() + interval '10 minutes');
  v_ok := public._send_mail(v_mail, 'Your Kitchen: confirm your Gmail', 'Your code is ' || v_code || '. It works for 10 minutes. If you did not ask for it, ignore this mail.');
  return case when v_ok then 'sent' else 'skipped' end;
end $$;

create or replace function public.verify_email_code(p_code text) returns void language plpgsql security definer set search_path = public as $$
declare r public.email_codes;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select * into r from public.email_codes where user_id = auth.uid() and purpose = 'verify' and not used order by created_at desc limit 1;
  if not found or r.expires_at < now() then raise exception 'This code has expired. Ask for a new one'; end if;
  if r.attempts >= 5 then raise exception 'Too many wrong tries. Ask for a new code'; end if;
  if r.code_hash <> public._h(trim(p_code)) then update public.email_codes set attempts = attempts + 1 where id = r.id; raise exception 'That code is wrong'; end if;
  update public.email_codes set used = true where id = r.id;
  update public.contacts set email_verified = true where user_id = auth.uid();
end $$;

-- ---------- forgot PIN (works for the phone + PIN login mode) ----------
-- the login password is 'yk-' || PIN (see js/app.js), so a reset rewrites that one password.
create or replace function public._set_pin(p_user uuid, p_pin text) returns void language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if p_pin !~ '^[0-9]{4,6}$' then raise exception 'PIN must be 4 to 6 digits'; end if;
  update auth.users set encrypted_password = crypt('yk-' || p_pin, gen_salt('bf', 10)), updated_at = now() where id = p_user;
  delete from auth.refresh_tokens where user_id = p_user::text;   -- sign out every old session
end $$;

create or replace function public.request_pin_reset(p_phone text) returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10); c public.contacts; v_code text; v_sent boolean;
begin
  if v_phone !~ '^[0-9]{10}$' then raise exception 'Enter a valid 10 digit mobile number'; end if;
  select * into c from public.contacts where phone = v_phone;
  if not found or c.email is null then return 'none'; end if;                       -- same answer either way: no guessing who is registered
  if not public.email_mode_on() then return 'noemail'; end if;
  if exists (select 1 from public.email_codes where phone = v_phone and purpose = 'reset' and created_at > now() - interval '60 seconds') then
    raise exception 'Please wait a minute before asking again'; end if;
  if (select count(*) from public.email_codes where phone = v_phone and created_at > now() - interval '1 hour') >= 5 then raise exception 'Too many tries. Try again in an hour'; end if;
  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  insert into public.email_codes(user_id, phone, email, purpose, code_hash, expires_at) values (c.user_id, v_phone, c.email, 'reset', public._h(v_code), now() + interval '10 minutes');
  v_sent := public._send_mail(c.email, 'Your Kitchen: reset your PIN', 'Your PIN reset code is ' || v_code || '. It works for 10 minutes. If you did not ask for it, ignore this mail.');
  return case when v_sent then public._mask_email(c.email) else 'noemail' end;
end $$;

create or replace function public.reset_pin(p_phone text, p_code text, p_pin text) returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10); r public.email_codes;
begin
  select * into r from public.email_codes where phone = v_phone and purpose = 'reset' and not used order by created_at desc limit 1;
  if not found or r.expires_at < now() then raise exception 'This code has expired. Ask for a new one'; end if;
  if r.attempts >= 5 then raise exception 'Too many wrong tries. Ask for a new code'; end if;
  if r.code_hash <> public._h(trim(p_code)) then update public.email_codes set attempts = attempts + 1 where id = r.id; raise exception 'That code is wrong'; end if;
  perform public._set_pin(r.user_id, p_pin);
  update public.email_codes set used = true where id = r.id;
  insert into public.audit_log(actor, action, target, detail) values (r.user_id, 'pin_reset_email', r.user_id::text, '{}');
end $$;

-- no email access: ticket -> admin checks -> user sets a new PIN with the ticket code
create or replace function public.request_pin_ticket(p_phone text, p_note text) returns text language plpgsql security definer set search_path = public as $$
declare v_phone text := right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10); c public.contacts; v_tok text; v_auto boolean;
begin
  if v_phone !~ '^[0-9]{10}$' then raise exception 'Enter a valid 10 digit mobile number'; end if;
  select * into c from public.contacts where phone = v_phone;
  if not found then raise exception 'This number is not registered'; end if;
  if (select count(*) from public.pin_tickets where phone = v_phone and created_at > now() - interval '1 day') >= 3 then raise exception 'Too many requests today. Please call support'; end if;
  v_tok := upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 6));
  v_auto := exists (select 1 from public.private_settings where key = 'pin_ticket_auto' and value = 'on');
  insert into public.pin_tickets(user_id, phone, note, token, status) values (c.user_id, v_phone, left(coalesce(p_note,''), 300), v_tok, case when v_auto then 'approved' else 'pending' end);
  return v_tok;
end $$;

create or replace function public.pin_ticket_status(p_phone text, p_token text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select status from public.pin_tickets where phone = right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10) and token = upper(trim(p_token)) order by created_at desc limit 1), 'none') $$;

create or replace function public.reset_pin_with_ticket(p_phone text, p_token text, p_pin text) returns void language plpgsql security definer set search_path = public as $$
declare t public.pin_tickets;
begin
  select * into t from public.pin_tickets where phone = right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10) and token = upper(trim(p_token)) order by created_at desc limit 1;
  if not found or t.status <> 'approved' then raise exception 'This request is not approved yet'; end if;
  if t.created_at < now() - interval '3 days' then raise exception 'This request has expired. Please raise a new one'; end if;
  perform public._set_pin(t.user_id, p_pin);
  update public.pin_tickets set status = 'used' where id = t.id;
  insert into public.audit_log(actor, action, target, detail) values (t.user_id, 'pin_reset_ticket', t.user_id::text, jsonb_build_object('ticket', t.id));
end $$;

create or replace function public.admin_decide_pin_ticket(p_id uuid, p_ok boolean, p_note text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('users');
  update public.pin_tickets set status = case when p_ok then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = left(coalesce(p_note,''),200)
   where id = p_id and status = 'pending';
  perform public.audit(case when p_ok then 'pin_ticket_approved' else 'pin_ticket_rejected' end, p_id::text, '{}'::jsonb);
end $$;

create or replace function public.admin_set_ticket_auto(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  update public.private_settings set value = case when p_on then 'on' else 'off' end where key = 'pin_ticket_auto';
  perform public.audit('pin_ticket_auto', 'setting', jsonb_build_object('on', p_on));
end $$;
create or replace function public.pin_ticket_auto_on() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.private_settings where key = 'pin_ticket_auto' and value = 'on') $$;

-- ---------- delete my account ----------
-- personal details are erased; orders stay (without a name). The phone and Gmail are remembered only as one-way hashes
-- so the same person cannot collect the welcome reward twice.
create or replace function public.delete_my_account() returns void language plpgsql security definer set search_path = public, auth, extensions as $$
declare c public.contacts; v_role text;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select role into v_role from public.profiles where id = auth.uid();
  if v_role in ('admin','semi_admin') then raise exception 'Admins cannot delete their account here. Ask the main admin to change your role first'; end if;
  if exists (select 1 from public.orders where (customer_id = auth.uid() or rider_id = auth.uid()) and status not in ('delivered','cancelled','rejected','refused_at_door')) then
    raise exception 'You have an order in progress. Please wait until it is finished'; end if;
  select * into c from public.contacts where user_id = auth.uid();
  if found then
    insert into public.welcome_used(hash) values (public._h(c.phone)) on conflict do nothing;
    if c.email is not null then insert into public.welcome_used(hash) values (public._h(c.email)) on conflict do nothing; end if;
  end if;
  delete from public.addresses where user_id = auth.uid();
  delete from public.contacts where user_id = auth.uid();
  delete from public.kitchen_staff where user_id = auth.uid();
  delete from public.rider_kyc where user_id = auth.uid();
  update public.profiles set name = 'Deleted user', role = 'customer', blocked = true, block_reason = 'Account deleted', deleted_at = now(), profile_done = false where id = auth.uid();
  update auth.users set email = 'deleted-' || id::text || '@deleted.invalid', phone = null, encrypted_password = crypt(gen_random_uuid()::text, gen_salt('bf')),
         banned_until = 'infinity', raw_user_meta_data = '{}'::jsonb where id = auth.uid();
  insert into public.audit_log(actor, action, target, detail) values (auth.uid(), 'account_deleted', auth.uid()::text, '{}');
end $$;

-- ---------- addresses must carry a GPS / map pin ----------
create or replace function public.save_address(p_id uuid, p_label text, p_line text, p_landmark text, p_zone uuid,
                                               p_lat double precision, p_lng double precision, p_maps_url text, p_default boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_n int;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  if p_lat is null or p_lng is null or p_lat not between 6 and 38 or p_lng not between 67 and 98 then
    raise exception 'Please set your exact location with GPS or the map pin'; end if;
  if length(trim(coalesce(p_line,''))) < 6 then raise exception 'Please enter the full address'; end if;
  if p_zone is null or not exists (select 1 from public.zones where id = p_zone and is_active) then raise exception 'Choose your delivery area'; end if;
  if p_maps_url is not null and p_maps_url <> '' and p_maps_url !~* '^https?://' then raise exception 'Map link must start with http'; end if;
  select count(*) into v_n from public.addresses where user_id = auth.uid();
  if p_id is null then
    if v_n >= 8 then raise exception 'You can save up to 8 addresses'; end if;
    insert into public.addresses(user_id, label, line, landmark, zone_id, lat, lng, maps_url, is_default)
    values (auth.uid(), left(coalesce(nullif(trim(p_label),''),'Home'),20), left(trim(p_line),300), left(coalesce(p_landmark,''),120),
            p_zone, p_lat, p_lng, nullif(left(p_maps_url,500),''), v_n = 0 or coalesce(p_default,false))
    returning id into v_id;
  else
    update public.addresses set label = left(coalesce(nullif(trim(p_label),''),'Home'),20), line = left(trim(p_line),300),
           landmark = left(coalesce(p_landmark,''),120), zone_id = p_zone, lat = p_lat, lng = p_lng,
           maps_url = nullif(left(p_maps_url,500),''), is_default = coalesce(p_default, is_default)
     where id = p_id and user_id = auth.uid() returning id into v_id;
    if v_id is null then raise exception 'Address not found'; end if;
  end if;
  if coalesce(p_default, false) then update public.addresses set is_default = (id = v_id) where user_id = auth.uid(); end if;
  return v_id;
end $$;

-- ---------- grants ----------
grant execute on function public.request_pin_reset(text), public.reset_pin(text, text, text), public.request_pin_ticket(text, text),
  public.pin_ticket_status(text, text), public.reset_pin_with_ticket(text, text, text), public.pin_ticket_auto_on() to anon, authenticated;
grant execute on function public.save_profile(text, text, text, date, text), public.send_verify_code(), public.verify_email_code(text),
  public.delete_my_account(), public.admin_decide_pin_ticket(uuid, boolean, text), public.admin_set_ticket_auto(boolean), public.save_address(uuid, text, text, text, uuid, double precision, double precision, text, boolean) to authenticated;
revoke execute on function public._set_pin(uuid, text), public._send_mail(text, text, text), public._h(text), public._pepper() from public, anon, authenticated;

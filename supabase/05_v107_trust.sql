-- =====================================================================
-- Your Kitchen V1.07 - PHASE 2 (trust and safety). Run AFTER 04_v107_foundation.sql. Safe to run again.
-- Adds: rider KYC v2 (vehicle, ID type, live selfie, 18+), kitchen KYC + agreement, pickup code,
--       rider<->kitchen quick-reply chat, rider info for the kitchen, assign rider by hand,
--       rider offline/cancel rules with fine, reports with photos (customer, rider, kitchen).
-- =====================================================================

-- ---------- settings ----------
insert into public.settings(key, value) values
  ('kitchen_kyc_required', 'false'),            -- switch to true when you want kitchens to be approved before they can accept orders
  ('pickup_code_required', 'true'),
  ('rider_cancel_fine', '20'),                  -- rupees, set by admin
  ('rider_penalty_rating', '0.1'),              -- rating points removed for each late cancel
  ('kitchen_agreement_version', '"1"'),
  ('kitchen_agreement', to_jsonb('1. I will use only fresh products that are within their valid date. I will never use expired items.
2. I will follow the standard food safety and hygiene rules (FSSAI) in my kitchen.
3. I will pack food safely and hand it to the rider only against the pickup code.
4. I understand that Your Kitchen is only a platform and is not responsible for the quality or safety of the food I prepare.
5. The papers and address I submit are my own and true.'::text))
on conflict (key) do nothing;

update public.settings set value = '"2"' where key = 'rider_agreement_version' and value = '"1"';
update public.settings set value = to_jsonb('1. I will ride safely, follow every traffic rule, and carry my own valid licence and the papers my vehicle needs.
2. I will not rush. I will choose the safe option, even if the delivery is late.
3. Your Kitchen is not responsible for any traffic offence, accident, misbehaviour or wrong guidance by me.
4. I will collect the exact cash amount shown in the app and hand it over fully. If any cash is missing, I am responsible and I agree that Your Kitchen may take action under law.
5. I will never misuse or share a customer''s phone number or address.
6. I will take an order only after the kitchen marks it ready, enter the pickup code, and check the customer''s OTP before handing over the food.
7. I am 18 or older, and the papers and photo I submit are my own and true.'::text)
 where key = 'rider_agreement' and value::text like '%I will deliver every order on time%';

-- ---------- storage buckets ----------
insert into storage.buckets(id, name, public) values ('avatars', 'avatars', true), ('reports', 'reports', false) on conflict (id) do nothing;
drop policy if exists avatars_read on storage.objects; drop policy if exists avatars_write on storage.objects;
drop policy if exists reports_own on storage.objects; drop policy if exists reports_staff on storage.objects;
create policy avatars_read on storage.objects for select using (bucket_id = 'avatars');
create policy avatars_write on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy reports_own on storage.objects for all to authenticated
  using (bucket_id = 'reports' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'reports' and (storage.foldername(name))[1] = auth.uid()::text);
create policy reports_staff on storage.objects for select to authenticated using (bucket_id = 'reports' and public.has_any_perm(array['feedback','orders']));

-- ---------- columns ----------
alter table public.profiles add column if not exists photo_url text;
alter table public.profiles add column if not exists penalty_points int not null default 0;
alter table public.profiles add column if not exists kitchen_status text not null default 'none' check (kitchen_status in ('none','submitted','approved','rejected'));
alter table public.rider_kyc add column if not exists vehicle_type text check (vehicle_type in ('cycle','bike'));
alter table public.rider_kyc add column if not exists id_type text check (id_type in ('driving_licence','masked_aadhaar','voter_id'));   -- the file is in aadhaar_path (old column name)
alter table public.order_secrets add column if not exists pickup_code text;
alter table public.order_secrets add column if not exists pickup_attempts int not null default 0;
alter table public.complaints add column if not exists photo_path text;
alter table public.complaints add column if not exists reporter_role text;
alter table public.complaints drop constraint if exists complaints_against_check;
alter table public.complaints add constraint complaints_against_check check (against in ('kitchen','rider','payment','customer','address','other'));

-- ---------- tables ----------
create table if not exists public.kitchen_kyc (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  home_address text not null, lat double precision, lng double precision,
  id_type text not null check (id_type in ('driving_licence','masked_aadhaar','voter_id')),
  id_path text not null, selfie_path text not null, fssai_no text,
  agreement_version text not null, agreement_at timestamptz not null default now(),
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  admin_note text, reviewed_by uuid, reviewed_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.quick_replies (key text primary key, role text not null check (role in ('rider','kitchen')), en text not null, sort int not null default 0);
insert into public.quick_replies(key, role, en, sort) values
  ('r_gate','rider','At the gate',1), ('r_wait','rider','Waiting for order',2), ('r_park','rider','Parking issue',3), ('r_otw','rider','On my way',4), ('r_late','rider','Running a little late',5),
  ('k_2min','kitchen','Ready in 2 mins',1), ('k_counter','kitchen','Order at counter',2), ('k_wait','kitchen','Please wait',3), ('k_now','kitchen','Ready now',4), ('k_cook','kitchen','Still cooking',5)
on conflict (key) do nothing;
create table if not exists public.order_chat (
  id bigserial primary key, order_id uuid not null references public.orders(id) on delete cascade,
  sender uuid not null references public.profiles(id), sender_role text not null, text text not null, created_at timestamptz not null default now()
);
create index if not exists order_chat_order on public.order_chat(order_id, id);
create table if not exists public.rider_penalties (
  id uuid primary key default gen_random_uuid(), rider_id uuid not null references public.profiles(id), order_id uuid references public.orders(id) on delete set null,
  fine int not null default 0, reason text, waived boolean not null default false, created_at timestamptz not null default now()
);
alter table public.kitchen_kyc enable row level security; alter table public.quick_replies enable row level security;
alter table public.order_chat enable row level security; alter table public.rider_penalties enable row level security;

drop policy if exists kkyc_read on public.kitchen_kyc;
create policy kkyc_read on public.kitchen_kyc for select to authenticated using (user_id = auth.uid() or public.has_perm('kyc'));
drop policy if exists qr_read on public.quick_replies;
create policy qr_read on public.quick_replies for select to authenticated using (true);
drop policy if exists chat_read on public.order_chat;
create policy chat_read on public.order_chat for select to authenticated using (exists (select 1 from public.orders o where o.id = order_id and (
  o.rider_id = auth.uid() or o.restaurant_id in (select public.my_restaurants()) or public.has_perm('orders'))));
drop policy if exists pen_read on public.rider_penalties;
create policy pen_read on public.rider_penalties for select to authenticated using (rider_id = auth.uid() or public.has_perm('payments'));
do $$ begin begin alter publication supabase_realtime add table public.order_chat; exception when others then null; end; end $$;

-- ---------- helpers ----------
create or replace function public._adult_with_gender(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select c.gender is not null and c.dob is not null and age(current_date, c.dob) >= interval '18 years' from public.contacts c where c.user_id = p_user), false) $$;

create or replace function public.kitchen_ok() returns boolean language sql stable security definer set search_path = public as $$
  select case when coalesce(trim('\"' from (select value::text from public.settings where key = 'kitchen_kyc_required')), 'false') = 'true'
              then coalesce((select kitchen_status = 'approved' from public.profiles where id = auth.uid()), false) else true end $$;

-- ---------- rider KYC v2 ----------
drop function if exists public.submit_rider_kyc(text, text, text, text, text, boolean);
create or replace function public.submit_rider_kyc(p_home text, p_emergency text, p_vehicle text, p_id_type text, p_id_path text, p_selfie_path text, p_avatar_url text, p_agree boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_em text := regexp_replace(coalesce(p_emergency,''), '\s', '', 'g'); v_phone text;
begin
  perform public.require_role('rider');
  if (select rider_status from public.profiles where id = auth.uid()) not in ('pending_kyc','rejected') then raise exception 'Your papers are already submitted'; end if;
  if not public._adult_with_gender(auth.uid()) then raise exception 'Riders must be 18 or older and must fill gender and date of birth in the profile'; end if;
  if not coalesce(p_agree, false) then raise exception 'Please accept the rider agreement'; end if;
  if length(trim(coalesce(p_home,''))) < 10 then raise exception 'Enter your full home address'; end if;
  select phone into v_phone from public.contacts where user_id = auth.uid();
  if v_em !~ '^[0-9]{10}$' then raise exception 'Emergency number must be exactly 10 digits (numbers only)'; end if;
  if v_em = v_phone then raise exception 'Emergency number must be different from your own number'; end if;
  if p_vehicle not in ('cycle','bike') then raise exception 'Choose cycle or bike'; end if;
  if p_id_type not in ('driving_licence','masked_aadhaar','voter_id') then raise exception 'Choose an ID type'; end if;
  if p_vehicle = 'bike' and p_id_type <> 'driving_licence' then raise exception 'A bike needs a driving licence'; end if;
  if p_id_path is null or p_id_path not like auth.uid()::text || '/%' then raise exception 'Upload a clear photo of your ID'; end if;
  if p_selfie_path is null or p_selfie_path not like auth.uid()::text || '/%' then raise exception 'A live selfie is needed'; end if;
  if p_avatar_url is null or p_avatar_url not like '%/avatars/' || auth.uid()::text || '/%' then raise exception 'Profile photo is missing'; end if;
  insert into public.rider_kyc(user_id, home_address, emergency_phone, vehicle, vehicle_type, id_type, aadhaar_path, selfie_path, agreement_version, agreement_at, status)
  values (auth.uid(), left(trim(p_home),300), v_em, p_vehicle, p_vehicle, p_id_type, p_id_path, p_selfie_path, public.txt_setting('rider_agreement_version','1'), now(), 'submitted')
  on conflict (user_id) do update set home_address = excluded.home_address, emergency_phone = excluded.emergency_phone, vehicle = excluded.vehicle, vehicle_type = excluded.vehicle_type,
     id_type = excluded.id_type, aadhaar_path = excluded.aadhaar_path, selfie_path = excluded.selfie_path, agreement_version = excluded.agreement_version,
     agreement_at = now(), status = 'submitted', admin_note = null, reviewed_by = null, reviewed_at = null;
  update public.profiles set rider_status = 'submitted', photo_url = p_avatar_url where id = auth.uid();
end $$;

-- ---------- kitchen KYC ----------
create or replace function public.submit_kitchen_kyc(p_home text, p_lat double precision, p_lng double precision, p_id_type text, p_id_path text, p_selfie_path text, p_avatar_url text, p_fssai text, p_agree boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('kitchen');
  if (select kitchen_status from public.profiles where id = auth.uid()) = 'submitted' then raise exception 'Your papers are already submitted'; end if;
  if not public._adult_with_gender(auth.uid()) then raise exception 'You must be 18 or older and fill gender and date of birth in the profile'; end if;
  if not coalesce(p_agree, false) then raise exception 'Please accept the kitchen agreement'; end if;
  if length(trim(coalesce(p_home,''))) < 10 then raise exception 'Enter the full kitchen address'; end if;
  if p_lat is null or p_lng is null then raise exception 'Set the kitchen location pin (GPS or map)'; end if;
  if p_id_type not in ('driving_licence','masked_aadhaar','voter_id') then raise exception 'Choose an ID type'; end if;
  if p_id_path is null or p_id_path not like auth.uid()::text || '/%' then raise exception 'Upload a clear photo of your ID'; end if;
  if p_selfie_path is null or p_selfie_path not like auth.uid()::text || '/%' then raise exception 'A live selfie is needed'; end if;
  if p_avatar_url is null or p_avatar_url not like '%/avatars/' || auth.uid()::text || '/%' then raise exception 'Profile photo is missing'; end if;
  insert into public.kitchen_kyc(user_id, home_address, lat, lng, id_type, id_path, selfie_path, fssai_no, agreement_version, agreement_at, status)
  values (auth.uid(), left(trim(p_home),300), p_lat, p_lng, p_id_type, p_id_path, p_selfie_path, nullif(left(trim(coalesce(p_fssai,'')),30),''), public.txt_setting('kitchen_agreement_version','1'), now(), 'submitted')
  on conflict (user_id) do update set home_address = excluded.home_address, lat = excluded.lat, lng = excluded.lng, id_type = excluded.id_type, id_path = excluded.id_path,
     selfie_path = excluded.selfie_path, fssai_no = excluded.fssai_no, agreement_version = excluded.agreement_version, agreement_at = now(), status = 'submitted', admin_note = null, reviewed_by = null, reviewed_at = null;
  update public.profiles set kitchen_status = 'submitted', photo_url = p_avatar_url where id = auth.uid();
end $$;

create or replace function public.admin_review_kitchen_kyc(p_user uuid, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('kyc');
  if not exists (select 1 from public.kitchen_kyc where user_id = p_user and status = 'submitted') then raise exception 'No papers waiting for this person'; end if;
  update public.kitchen_kyc set status = case when p_ok then 'approved' else 'rejected' end, admin_note = left(coalesce(p_note,''),300), reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
  update public.profiles set kitchen_status = case when p_ok then 'approved' else 'rejected' end where id = p_user;
  perform public.audit(case when p_ok then 'kitchen_kyc_approved' else 'kitchen_kyc_rejected' end, p_user::text, jsonb_build_object('note', p_note));
end $$;

-- ---------- kitchen accept now needs approval (if the admin switched it on) and makes the pickup code ----------
create or replace function public.kitchen_accept(p_order uuid, p_minutes int) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  perform public.require_role('kitchen');
  if not public.kitchen_ok() then raise exception 'Your kitchen papers are not approved yet. Send them in the Papers tab'; end if;
  select * into v_o from public.orders where id = p_order and restaurant_id in (select public.my_restaurants()) for update;
  if not found or v_o.status <> 'confirmed' then raise exception 'Order is not waiting for acceptance'; end if;
  p_minutes := least(greatest(coalesce(p_minutes, 20), 5), 120);
  update public.orders set accepted_at = now(), promised_at = now() + make_interval(mins => p_minutes) where id = p_order;
  update public.order_secrets set pickup_code = lpad((floor(random() * 10000))::int::text, 4, '0'), pickup_attempts = 0 where order_id = p_order;
  perform public.set_status(p_order, 'accepted', p_minutes || ' min');
end $$;

-- the kitchen shows this code to the rider
create or replace function public.kitchen_pickup_code(p_order uuid) returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  perform public.require_role('kitchen');
  select s.pickup_code into v from public.order_secrets s join public.orders o on o.id = s.order_id
   where o.id = p_order and o.restaurant_id in (select public.my_restaurants()) and o.status in ('accepted','ready');
  return v;
end $$;

drop function if exists public.rider_pickup(uuid);
create or replace function public.rider_pickup(p_order uuid, p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; s public.order_secrets; v_need boolean := coalesce(trim('\"' from (select value::text from public.settings where key = 'pickup_code_required')), 'true') = 'true';
begin
  perform public.require_role('rider');
  select * into v_o from public.orders where id = p_order and rider_id = auth.uid() for update;
  if not found or v_o.status <> 'ready' then raise exception 'Food is not ready yet'; end if;
  if v_need then
    select * into s from public.order_secrets where order_id = p_order for update;
    if s.pickup_code is not null then
      if s.pickup_attempts >= 5 then raise exception 'Too many wrong codes. Ask the kitchen or call support'; end if;
      if coalesce(trim(p_code),'') <> s.pickup_code then update public.order_secrets set pickup_attempts = pickup_attempts + 1 where order_id = p_order; raise exception 'Wrong pickup code. Ask the kitchen to show it again'; end if;
    end if;
  end if;
  update public.orders set picked_up_at = now() where id = p_order;
  perform public.set_status(p_order, 'picked_up');
end $$;

-- ---------- quick-reply chat ----------
create or replace function public.send_order_chat(p_order uuid, p_key text) returns void language plpgsql security definer set search_path = public as $$
declare v_o public.orders; q public.quick_replies; v_role text;
begin
  select * into q from public.quick_replies where key = p_key; if not found then raise exception 'Unknown message'; end if;
  select * into v_o from public.orders where id = p_order and status in ('accepted','ready','picked_up'); if not found then raise exception 'This order is not active'; end if;
  if q.role = 'rider' then
    if v_o.rider_id is distinct from auth.uid() then raise exception 'Only the rider of this order can send this'; end if; v_role := 'rider';
  else
    if public.me_role() <> 'kitchen' or v_o.restaurant_id not in (select public.my_restaurants()) then raise exception 'Only the kitchen of this order can send this'; end if; v_role := 'kitchen';
  end if;
  if (select count(*) from public.order_chat where order_id = p_order and sender = auth.uid() and created_at > now() - interval '1 minute') >= 6 then raise exception 'Slow down a little'; end if;
  insert into public.order_chat(order_id, sender, sender_role, text) values (p_order, auth.uid(), v_role, q.en);
end $$;

-- ---------- who is the rider (for the kitchen), who can I assign ----------
create or replace function public.kitchen_rider_info(p_order uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_o public.orders; r jsonb;
begin
  select * into v_o from public.orders where id = p_order and (restaurant_id in (select public.my_restaurants()) or public.has_perm('orders'));
  if not found or v_o.rider_id is null then return null; end if;
  select jsonb_build_object('name', p.name, 'photo', p.photo_url, 'phone', c.phone, 'rating', p.rating_avg, 'count', p.rating_count) into r
    from public.profiles p join public.contacts c on c.user_id = p.id where p.id = v_o.rider_id;
  return r;
end $$;

create or replace function public.available_riders() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.me_role() <> 'kitchen' and not public.has_perm('orders') then raise exception 'Not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'photo', p.photo_url, 'rating', p.rating_avg, 'count', p.rating_count,
      'busy', (select count(*) from public.orders o where o.rider_id = p.id and o.status in ('accepted','ready','picked_up'))) order by p.rating_avg desc)
    from public.profiles p where p.role = 'rider' and p.rider_status = 'approved' and p.rider_available and not p.blocked), '[]'::jsonb);
end $$;

create or replace function public._assign_rider(p_order uuid, p_rider uuid) returns void language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  if not exists (select 1 from public.profiles where id = p_rider and role = 'rider' and rider_status = 'approved' and rider_available and not blocked) then raise exception 'This rider is not available'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.status not in ('accepted','ready') then raise exception 'This order cannot get a rider now'; end if;
  if (select count(*) from public.orders where rider_id = p_rider and status in ('accepted','ready','picked_up')) >= 3 then raise exception 'This rider already has 3 deliveries'; end if;
  update public.orders set rider_id = p_rider where id = p_order;
  insert into public.order_events(order_id, status, note, by_user) values (p_order, 'rider_assigned', 'assigned by hand', auth.uid());
end $$;
create or replace function public.kitchen_assign_rider(p_order uuid, p_rider uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('kitchen');
  if not exists (select 1 from public.orders where id = p_order and restaurant_id in (select public.my_restaurants()) and rider_id is null) then raise exception 'Order not found or already has a rider'; end if;
  perform public._assign_rider(p_order, p_rider);
end $$;
create or replace function public.admin_assign_rider(p_order uuid, p_rider uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('orders');
  if exists (select 1 from public.orders where id = p_order and rider_id is not null and status = 'picked_up') then raise exception 'The food is already with a rider'; end if;
  update public.orders set rider_id = null where id = p_order and status in ('accepted','ready');
  perform public._assign_rider(p_order, p_rider);
  perform public.audit('rider_assigned', p_order::text, jsonb_build_object('rider', p_rider));
end $$;

-- ---------- rider: going offline, releasing an order ----------
create or replace function public.rider_set_available(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_approved_rider() then raise exception 'Your rider account is not approved yet'; end if;
  if not p_on and exists (select 1 from public.orders where rider_id = auth.uid() and status in ('accepted','ready','picked_up')) then
    raise exception 'You have a delivery to finish. You can go offline after it is delivered'; end if;
  update public.profiles set rider_available = p_on where id = auth.uid();
end $$;

create or replace function public.rider_release_order(p_order uuid, p_reason text) returns int
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_fine int := coalesce((select value::text::numeric from public.settings where key = 'rider_cancel_fine'), 0)::int;
begin
  perform public.require_role('rider');
  select * into v_o from public.orders where id = p_order and rider_id = auth.uid() for update;
  if not found or v_o.status not in ('accepted','ready') then raise exception 'You can only give back an order that is not picked up yet. Call support if you have the food'; end if;
  insert into public.rider_penalties(rider_id, order_id, fine, reason) values (auth.uid(), p_order, v_fine, left(coalesce(p_reason,''),200));
  update public.profiles set penalty_points = penalty_points + 1 where id = auth.uid();
  update public.orders set rider_id = null where id = p_order;
  insert into public.order_events(order_id, status, note, by_user) values (p_order, 'rider_released', left(coalesce(p_reason,''),200), auth.uid());
  perform public.recalc_ratings(null, auth.uid());
  return v_fine;
end $$;

create or replace function public.admin_waive_penalty(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare r public.rider_penalties;
begin
  perform public.require_perm('payments');
  update public.rider_penalties set waived = true where id = p_id and not waived returning * into r;
  if r.id is not null then update public.profiles set penalty_points = greatest(0, penalty_points - 1) where id = r.rider_id; perform public.recalc_ratings(null, r.rider_id); end if;
  perform public.audit('penalty_waived', p_id::text, '{}'::jsonb);
end $$;

-- ---------- reports with a photo (customer, rider or kitchen) ----------
drop function if exists public.file_complaint(uuid, text, text);
create or replace function public.file_complaint(p_order uuid, p_against text, p_text text, p_photo text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_o public.orders; v_role text := public.me_role();
begin
  select * into v_o from public.orders where id = p_order and (customer_id = auth.uid() or rider_id = auth.uid() or restaurant_id in (select public.my_restaurants()));
  if not found then raise exception 'Order not found'; end if;
  if length(trim(coalesce(p_text,''))) < 5 then raise exception 'Please describe the problem'; end if;
  if p_against not in ('kitchen','rider','payment','customer','address','other') then raise exception 'Choose what the report is about'; end if;
  if p_photo is not null and p_photo not like auth.uid()::text || '/%' then raise exception 'Invalid photo'; end if;
  if (select count(*) from public.complaints where customer_id = auth.uid() and created_at > now() - interval '1 day') >= 5 then raise exception 'Too many reports today. Please call us.'; end if;
  insert into public.complaints(order_id, customer_id, against, body, photo_path, reporter_role)
  values (p_order, auth.uid(), p_against, left(trim(p_text), 500), p_photo, case when v_o.customer_id = auth.uid() then 'customer' else v_role end) returning id into v_id;
  return v_id;
end $$;

-- ---------- ratings: a late cancel lowers the rider's shown rating ----------
create or replace function public.recalc_ratings(p_rest uuid, p_rider uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_pen numeric := coalesce((select value::text::numeric from public.settings where key = 'rider_penalty_rating'), 0.1);
begin
  if p_rest is not null then
    update public.restaurants set
      rating_avg = coalesce((select round(avg(kitchen_stars)::numeric, 2) from public.reviews where restaurant_id = p_rest and not hidden), 0),
      rating_count = (select count(*) from public.reviews where restaurant_id = p_rest and not hidden)
     where id = p_rest;
    update public.menu_items set rating_avg = 0, rating_count = 0 where restaurant_id = p_rest;
    update public.menu_items m set rating_avg = round(s.a::numeric, 2), rating_count = s.c
      from (select (e->>'item_id')::uuid as id, avg((e->>'stars')::int) as a, count(*)::int as c
              from public.reviews r, jsonb_array_elements(r.item_ratings) e
             where r.restaurant_id = p_rest and not r.hidden group by 1) s
     where m.id = s.id;
  end if;
  if p_rider is not null then
    update public.profiles set
      rating_avg = case when (select count(*) from public.reviews where rider_id = p_rider and rider_stars is not null and not hidden) = 0 then 0
        else greatest(1, round(((select avg(rider_stars) from public.reviews where rider_id = p_rider and rider_stars is not null and not hidden) - penalty_points * v_pen)::numeric, 2)) end,
      rating_count = (select count(*) from public.reviews where rider_id = p_rider and rider_stars is not null and not hidden)
     where id = p_rider;
  end if;
end $$;

-- ---------- rider info for the customer now includes the photo ----------
create or replace function public.order_rider_info(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; r jsonb;
begin
  select * into v_o from public.orders where id = p_order and customer_id = auth.uid();
  if not found or v_o.rider_id is null or v_o.status not in ('accepted','ready','picked_up') then return null; end if;
  select jsonb_build_object('name', p.name, 'photo', p.photo_url, 'phone', c.phone, 'rating', p.rating_avg, 'count', p.rating_count) into r
    from public.profiles p join public.contacts c on c.user_id = p.id where p.id = v_o.rider_id;
  return r;
end $$;

-- ---------- grants ----------
grant execute on function public.kitchen_ok(), public.submit_rider_kyc(text, text, text, text, text, text, text, boolean),
  public.submit_kitchen_kyc(text, double precision, double precision, text, text, text, text, text, boolean), public.admin_review_kitchen_kyc(uuid, boolean, text),
  public.kitchen_accept(uuid, int), public.kitchen_pickup_code(uuid), public.rider_pickup(uuid, text), public.send_order_chat(uuid, text),
  public.kitchen_rider_info(uuid), public.available_riders(), public.kitchen_assign_rider(uuid, uuid), public.admin_assign_rider(uuid, uuid),
  public.rider_set_available(boolean), public.rider_release_order(uuid, text), public.admin_waive_penalty(uuid),
  public.file_complaint(uuid, text, text, text), public.order_rider_info(uuid) to authenticated;
revoke execute on function public._assign_rider(uuid, uuid), public._adult_with_gender(uuid), public.recalc_ratings(uuid, uuid) from public, anon, authenticated;

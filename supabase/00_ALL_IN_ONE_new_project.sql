-- Your Kitchen V1.07 - everything in one file for a NEW project (01 schema + 02 sample data + 04 to 08). Upgrading from V2? Run 04..08 only.

-- ======== 01_schema.sql ========
-- =====================================================================
--  YOUR KITCHEN  V2  -  01_schema.sql   (safe to re-run; never drops data)
--  Supabase -> SQL Editor -> New query -> paste all -> Run
-- =====================================================================
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------
create table if not exists public.settings (key text primary key, value jsonb not null);
create table if not exists public.private_settings (key text primary key, value text not null);

-- delivery areas: each has its own fee and its own cash-on-delivery rules
create table if not exists public.zones (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  delivery_fee int not null default 30 check (delivery_fee >= 0),
  free_above int,                         -- null = use global setting
  min_order int not null default 0,
  cod_allowed boolean not null default true,
  cod_limit int,                          -- null = global
  advance_percent int,                    -- null = global
  trust_after int,                        -- null = global
  extra_eta_min int not null default 0,
  is_active boolean not null default true,
  sort_order int not null default 0
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  emoji text default '🍽️',
  sort_order int not null default 0,
  is_active boolean not null default true
);

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'kitchen' check (kind in ('kitchen','restaurant','shop')),
  cuisine text default '',
  description text default '',
  image_url text,
  is_active boolean not null default true,
  is_open boolean not null default true,
  opens_at time, closes_at time,          -- optional daily hours (India time)
  prep_minutes int not null default 20 check (prep_minutes between 5 and 120),
  offer_percent int not null default 0 check (offer_percent between 0 and 90),
  offer_min int not null default 0,
  offer_cap int not null default 0,       -- 0 = no cap
  offer_text text default '',
  rating_avg numeric(3,2) not null default 0,
  rating_count int not null default 0,
  rating_override numeric(2,1),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.restaurant_private (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  commission_percent numeric(4,1) not null default 10 check (commission_percent between 0 and 90),
  telegram_chat_id text
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  role text not null default 'customer' check (role in ('customer','kitchen','rider','semi_admin','admin')),
  perms text[] not null default '{}',
  profile_done boolean not null default false,
  blocked boolean not null default false,
  block_reason text,
  delivered_count int not null default 0,
  refusal_count int not null default 0,
  rider_status text not null default 'none' check (rider_status in ('none','pending_kyc','submitted','approved','rejected')),
  rider_available boolean not null default false,
  rating_avg numeric(3,2) not null default 0,
  rating_count int not null default 0,
  lang text not null default 'en',
  created_at timestamptz not null default now()
);

-- private contact details (hidden from kitchens, riders and semi-admins without the 'pii' permission)
create table if not exists public.contacts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  phone text unique not null,
  alt_phone text,
  email text,
  dob date,
  updated_at timestamptz not null default now()
);

create table if not exists public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null default 'Home',
  line text not null,
  landmark text default '',
  zone_id uuid references public.zones(id) on delete set null,
  lat double precision, lng double precision,
  maps_url text,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists addresses_user_idx on public.addresses(user_id);

create table if not exists public.kitchen_staff (
  user_id uuid not null references public.profiles(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  primary key (user_id, restaurant_id)
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  name text not null,
  description text default '',
  price int not null check (price > 0 and price < 100000),
  discount_percent int not null default 0 check (discount_percent between 0 and 90),
  veg boolean not null default true,
  image_url text,
  available boolean not null default true,          -- stock switch (kitchen can flip)
  avail_from time, avail_to time,                   -- day / night menu window (India time)
  is_active boolean not null default true,          -- soft delete
  rating_avg numeric(3,2) not null default 0,
  rating_count int not null default 0,
  rating_override numeric(2,1),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists menu_items_rest_idx on public.menu_items(restaurant_id);

create table if not exists public.rider_kyc (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  home_address text not null,
  emergency_phone text not null,
  vehicle text default '',
  aadhaar_path text not null,
  selfie_path text,
  agreement_version text not null,
  agreement_at timestamptz not null default now(),
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  admin_note text,
  reviewed_by uuid, reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create sequence if not exists public.order_seq start 1001;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_no text unique not null,
  customer_id uuid not null references public.profiles(id),
  restaurant_id uuid not null references public.restaurants(id),
  rider_id uuid references public.profiles(id),
  status text not null default 'awaiting_payment' check (status in
    ('awaiting_payment','confirmed','accepted','ready','picked_up','delivered','rejected','cancelled','refused_at_door')),
  zone_id uuid references public.zones(id),
  area text not null default '',
  rest_name text not null,
  items jsonb not null,
  kitchen_note text default '',                 -- cooking instruction (kitchen can read)
  subtotal int not null,                        -- after item discounts
  offer_discount int not null default 0,        -- kitchen offer (funded by kitchen)
  coupon_code text,
  coupon_discount int not null default 0,       -- coupon (funded by Your Kitchen)
  delivery_fee int not null default 0,
  total int not null,
  payment_method text not null check (payment_method in ('upi','cod','advance_cod')),
  pay_now int not null default 0,
  pay_later int not null default 0,
  payment_status text not null default 'none' check (payment_status in ('none','submitted','verified','rejected')),
  utr text,
  paid_amount int not null default 0,
  cod_collected int not null default 0,
  cash_settled boolean not null default false,
  commission_amount int not null default 0,
  kitchen_settled boolean not null default false,
  cancel_fee int not null default 0,
  refund_due int not null default 0,
  refund_done boolean not null default false,
  reason text,
  stale_alerted boolean not null default false,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz, accepted_at timestamptz, promised_at timestamptz, ready_at timestamptz,
  picked_up_at timestamptz, delivered_at timestamptz, closed_at timestamptz
);
create index if not exists orders_cust_idx   on public.orders(customer_id, created_at desc);
create index if not exists orders_rest_idx   on public.orders(restaurant_id, status);
create index if not exists orders_rider_idx  on public.orders(rider_id, status);
create index if not exists orders_status_idx on public.orders(status, created_at desc);
create unique index if not exists orders_utr_unique on public.orders (lower(utr)) where utr is not null;

-- who to call and where to go: only the customer, the assigned rider and permitted staff can read this
create table if not exists public.order_contacts (
  order_id uuid primary key references public.orders(id) on delete cascade,
  customer_name text not null,
  phone text not null,
  alt_phone text,
  call_phone text not null,                     -- number the customer asked us to call
  address text not null,
  landmark text default '',
  lat double precision, lng double precision,
  maps_url text,
  rider_message text default ''
);

create table if not exists public.order_secrets (
  order_id uuid primary key references public.orders(id) on delete cascade,
  otp text not null, attempts int not null default 0
);
create table if not exists public.order_events (
  id bigserial primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null, note text, at timestamptz not null default now(), by_user uuid
);
create index if not exists order_events_idx on public.order_events(order_id, at);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid unique not null references public.orders(id) on delete cascade,
  customer_id uuid not null references public.profiles(id),
  restaurant_id uuid not null references public.restaurants(id),
  rider_id uuid references public.profiles(id),
  kitchen_stars int not null check (kitchen_stars between 1 and 5),
  rider_stars int check (rider_stars between 1 and 5),
  comment text default '', rider_comment text default '',
  item_ratings jsonb not null default '[]',
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists reviews_rest_idx on public.reviews(restaurant_id);

create table if not exists public.complaints (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  customer_id uuid not null references public.profiles(id),
  against text not null check (against in ('kitchen','rider','payment','other')),
  body text not null,
  status text not null default 'open' check (status in ('open','resolved')),
  admin_reply text, resolved_by uuid, resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.change_requests (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  kind text not null check (kind in ('new_item','edit_item','discount','remove_item','kitchen_offer','other')),
  item_id uuid references public.menu_items(id) on delete cascade,
  payload jsonb not null default '{}',
  note text default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by uuid, decided_at timestamptz, decision_note text,
  created_at timestamptz not null default now()
);

create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  title text not null default '',
  kind text not null default 'public' check (kind in ('public','birthday','first_order')),
  percent int not null default 0 check (percent between 0 and 100),
  flat int not null default 0 check (flat >= 0),
  min_order int not null default 0,
  max_discount int not null default 0,          -- 0 = no cap
  starts_at timestamptz, ends_at timestamptz,
  usage_limit int, per_user_limit int not null default 1,
  restaurant_id uuid references public.restaurants(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists coupons_code_uq on public.coupons (upper(code));
create table if not exists public.coupon_uses (
  coupon_id uuid not null references public.coupons(id) on delete cascade,
  user_id uuid not null, order_id uuid, at timestamptz not null default now()
);

create table if not exists public.kitchen_payouts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  orders_count int not null, food_total int not null, commission int not null, amount_paid int not null,
  paid_by uuid, paid_at timestamptz not null default now()
);

create table if not exists public.rider_locations (
  rider_id uuid primary key references public.profiles(id) on delete cascade,
  lat double precision not null, lng double precision not null, at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigserial primary key,
  actor uuid, actor_name text, action text not null, target text, detail jsonb, at timestamptz not null default now()
);
create index if not exists audit_at_idx on public.audit_log(at desc);

-- ---------------------------------------------------------------------
-- 2. HELPERS
-- ---------------------------------------------------------------------
create or replace function public.me_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select not blocked and (role = 'admin' or (role = 'semi_admin' and p = any(perms)))
                     from public.profiles where id = auth.uid()), false) $$;

create or replace function public.has_any_perm(p text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select not blocked and (role = 'admin' or (role = 'semi_admin' and perms && p))
                     from public.profiles where id = auth.uid()), false) $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select role = 'admin' and not blocked from public.profiles where id = auth.uid()), false) $$;

create or replace function public.is_staff_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select role in ('admin','semi_admin') and not blocked from public.profiles where id = auth.uid()), false) $$;

create or replace function public.my_restaurants() returns setof uuid
language sql stable security definer set search_path = public as $$
  select s.restaurant_id from public.kitchen_staff s join public.profiles p on p.id = s.user_id
   where s.user_id = auth.uid() and p.role = 'kitchen' and not p.blocked $$;

create or replace function public.is_approved_rider() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'rider' and rider_status = 'approved' and not blocked
                     from public.profiles where id = auth.uid()), false) $$;

create or replace function public.require_perm(p text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  if not public.has_perm(p) then raise exception 'You do not have permission for this (%)', p; end if;
end $$;

create or replace function public.require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  if not public.is_admin() then raise exception 'Only the main admin can do this'; end if;
end $$;

create or replace function public.require_role(r text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  if (select role from public.profiles where id = auth.uid()) is distinct from r then raise exception 'Not allowed'; end if;
end $$;

create or replace function public.num_setting(k text, d numeric) returns numeric
language sql stable security definer set search_path = public as
$$ select coalesce((select (value #>> '{}')::numeric from public.settings where key = k), d) $$;

create or replace function public.txt_setting(k text, d text) returns text
language sql stable security definer set search_path = public as
$$ select coalesce((select value #>> '{}' from public.settings where key = k), d) $$;

create or replace function public.ist_time() returns time
language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::time $$;

create or replace function public.in_window(f time, t time) returns boolean
language sql stable as $$
  select case when f is null or t is null then true
              when f <= t then public.ist_time() between f and t
              else (public.ist_time() >= f or public.ist_time() <= t) end $$;

create or replace function public.rest_is_open(r public.restaurants) returns boolean
language sql stable as $$ select r.is_active and r.is_open and public.in_window(r.opens_at, r.closes_at) $$;

create or replace function public.audit(p_action text, p_target text, p_detail jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log(actor, actor_name, action, target, detail)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), p_action, p_target, p_detail);
end $$;

create or replace function public.set_status(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.orders set status = p_status where id = p_id;
  insert into public.order_events(order_id, status, note, by_user) values (p_id, p_status, p_note, auth.uid());
end $$;

-- ---------------------------------------------------------------------
-- 3. SIGN-UP TRIGGER (works for phone-OTP users and PIN users)
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_phone text := right(regexp_replace(coalesce(nullif(new.phone,''), new.raw_user_meta_data->>'phone', ''), '\D', '', 'g'), 10);
begin
  if v_phone !~ '^[0-9]{10}$' then raise exception 'Enter a valid 10 digit phone number'; end if;
  insert into public.profiles(id, name) values (new.id, left(coalesce(trim(new.raw_user_meta_data->>'name'), ''), 60));
  insert into public.contacts(user_id, phone) values (new.id, v_phone);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['settings','private_settings','zones','categories','restaurants','restaurant_private','profiles','contacts',
    'addresses','kitchen_staff','menu_items','rider_kyc','orders','order_contacts','order_secrets','order_events','reviews',
    'complaints','change_requests','coupons','coupon_uses','kitchen_payouts','rider_locations','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- public catalogue (any logged-in user reads; staff with the right permission write)
drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select to authenticated using (true);

drop policy if exists zones_read on public.zones;  drop policy if exists zones_write on public.zones;
create policy zones_read on public.zones for select to authenticated using (true);
create policy zones_write on public.zones for all to authenticated using (public.has_perm('zones')) with check (public.has_perm('zones'));

drop policy if exists cat_read on public.categories;  drop policy if exists cat_write on public.categories;
create policy cat_read on public.categories for select to authenticated using (true);
create policy cat_write on public.categories for all to authenticated using (public.has_perm('menu')) with check (public.has_perm('menu'));

drop policy if exists rest_read on public.restaurants;  drop policy if exists rest_write on public.restaurants;
create policy rest_read on public.restaurants for select to authenticated using (true);
create policy rest_write on public.restaurants for all to authenticated using (public.has_perm('kitchens')) with check (public.has_perm('kitchens'));

drop policy if exists rpriv_all on public.restaurant_private;
create policy rpriv_all on public.restaurant_private for all to authenticated using (public.has_perm('kitchens')) with check (public.has_perm('kitchens'));

drop policy if exists menu_read on public.menu_items;  drop policy if exists menu_write on public.menu_items;
create policy menu_read on public.menu_items for select to authenticated using (true);
create policy menu_write on public.menu_items for all to authenticated using (public.has_perm('menu')) with check (public.has_perm('menu'));

drop policy if exists staff_read on public.kitchen_staff;
create policy staff_read on public.kitchen_staff for select to authenticated
  using (user_id = auth.uid() or public.has_any_perm(array['kitchens','promote']));

-- people (profiles hold NO phone / address; those live in contacts / addresses)
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or public.is_staff_admin());

drop policy if exists contacts_read on public.contacts;
create policy contacts_read on public.contacts for select to authenticated using (user_id = auth.uid() or public.has_perm('pii'));
drop policy if exists addr_read on public.addresses;
create policy addr_read on public.addresses for select to authenticated using (user_id = auth.uid() or public.has_perm('pii'));
drop policy if exists kyc_read on public.rider_kyc;
create policy kyc_read on public.rider_kyc for select to authenticated using (user_id = auth.uid() or public.has_perm('kyc'));

-- orders: kitchens see food + note only; riders only see what they are allowed to
drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select to authenticated using (
     customer_id = auth.uid()
  or public.has_any_perm(array['orders','payments','payouts','reports','users','feedback'])
  or (restaurant_id in (select public.my_restaurants()) and status <> 'awaiting_payment')
  or (public.is_approved_rider() and (rider_id = auth.uid() or (rider_id is null and status in ('accepted','ready')))));

drop policy if exists ocontacts_read on public.order_contacts;
create policy ocontacts_read on public.order_contacts for select to authenticated using (
  public.has_perm('pii')
  or exists (select 1 from public.orders o where o.id = order_id and (o.customer_id = auth.uid() or o.rider_id = auth.uid())));

drop policy if exists events_read on public.order_events;
create policy events_read on public.order_events for select to authenticated using (exists (select 1 from public.orders o where o.id = order_id));

drop policy if exists reviews_read on public.reviews;
create policy reviews_read on public.reviews for select to authenticated using (
  customer_id = auth.uid() or rider_id = auth.uid() or restaurant_id in (select public.my_restaurants())
  or public.has_any_perm(array['feedback','orders','users','reports']));
drop policy if exists complaints_read on public.complaints;
create policy complaints_read on public.complaints for select to authenticated using (customer_id = auth.uid() or public.has_perm('feedback'));
drop policy if exists req_read on public.change_requests;
create policy req_read on public.change_requests for select to authenticated using (
  requested_by = auth.uid() or restaurant_id in (select public.my_restaurants()) or public.has_perm('requests'));

drop policy if exists cpn_read on public.coupons;  drop policy if exists cpn_write on public.coupons;
create policy cpn_read on public.coupons for select to authenticated using (
  public.has_perm('coupons') or (is_active and (owner_id is null or owner_id = auth.uid())
    and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now())));
create policy cpn_write on public.coupons for all to authenticated using (public.has_perm('coupons')) with check (public.has_perm('coupons'));

drop policy if exists payouts_read on public.kitchen_payouts;
create policy payouts_read on public.kitchen_payouts for select to authenticated using (
  public.has_any_perm(array['payouts','reports']) or restaurant_id in (select public.my_restaurants()));
drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated using (public.is_admin());
-- private_settings, order_secrets, coupon_uses, rider_locations: no policy = nobody from the browser

-- ---------------------------------------------------------------------
-- 5. PROFILE RPCs
-- ---------------------------------------------------------------------
create or replace function public.save_profile(p_name text, p_email text, p_alt_phone text, p_dob date)
returns void language plpgsql security definer set search_path = public as $$
declare v_alt text := nullif(right(regexp_replace(coalesce(p_alt_phone,''), '\D', '', 'g'), 10), '');
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'Please enter your name'; end if;
  if v_alt is not null and v_alt !~ '^[0-9]{10}$' then raise exception 'Alternative number must have 10 digits'; end if;
  if nullif(trim(coalesce(p_email,'')),'') is not null and p_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Email looks wrong'; end if;
  if p_dob is not null and (p_dob > current_date or p_dob < date '1920-01-01') then raise exception 'Date of birth looks wrong'; end if;
  update public.profiles set name = left(trim(p_name),60), profile_done = true where id = auth.uid();
  update public.contacts set alt_phone = v_alt, email = nullif(left(trim(coalesce(p_email,'')),120),''), dob = p_dob, updated_at = now()
   where user_id = auth.uid();
end $$;

create or replace function public.set_lang(p_lang text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_lang !~ '^[a-z]{2,3}$' then raise exception 'Language not supported'; end if;
  update public.profiles set lang = p_lang where id = auth.uid();
end $$;

create or replace function public.save_address(p_id uuid, p_label text, p_line text, p_landmark text, p_zone uuid,
                                               p_lat double precision, p_lng double precision, p_maps_url text, p_default boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_n int;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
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
  if coalesce(p_default,false) or v_n = 0 then
    update public.addresses set is_default = (id = v_id) where user_id = auth.uid();
  end if;
  return v_id;
end $$;

create or replace function public.delete_address(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.addresses where id = p_id and user_id = auth.uid();
  update public.addresses set is_default = true
   where id = (select id from public.addresses where user_id = auth.uid() order by created_at limit 1)
     and not exists (select 1 from public.addresses where user_id = auth.uid() and is_default);
end $$;

-- birthday gift: a personal coupon, once a year, valid for a few days around the birthday
create or replace function public.claim_birthday_coupon() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_dob date; v_days int := public.num_setting('birthday_valid_days', 7)::int; v_this date; c public.coupons; v_pct int := public.num_setting('birthday_percent', 20)::int;
begin
  if auth.uid() is null or v_pct <= 0 then return null; end if;
  select dob into v_dob from public.contacts where user_id = auth.uid();
  if v_dob is null then return null; end if;
  v_this := make_date(extract(year from now() at time zone 'Asia/Kolkata')::int, extract(month from v_dob)::int, least(extract(day from v_dob)::int, 28));
  if (now() at time zone 'Asia/Kolkata')::date < v_this - 2 or (now() at time zone 'Asia/Kolkata')::date > v_this + v_days then return null; end if;
  select * into c from public.coupons where owner_id = auth.uid() and kind = 'birthday' and code like 'BDAY' || extract(year from now())::text || '%' limit 1;
  if not found then
    insert into public.coupons(code, title, kind, percent, min_order, max_discount, starts_at, ends_at, owner_id, per_user_limit)
    values ('BDAY' || extract(year from now())::text || upper(substr(md5(auth.uid()::text), 1, 5)), 'Happy Birthday! 🎂', 'birthday', v_pct,
            public.num_setting('birthday_min', 150)::int, public.num_setting('birthday_cap', 100)::int,
            v_this::timestamp at time zone 'Asia/Kolkata' - interval '2 days', v_this::timestamp at time zone 'Asia/Kolkata' + make_interval(days => v_days + 1),
            auth.uid(), 1)
    returning * into c;
  end if;
  return to_jsonb(c);
end $$;

-- ---------------------------------------------------------------------
-- 6. PRICING (one place, used by the cart preview AND the real order)
-- ---------------------------------------------------------------------
create or replace function public.welcome_used_by(p_user uuid) returns boolean language sql stable as $$ select false $$;

create or replace function public._calc(p_rest uuid, p_items jsonb, p_zone uuid, p_coupon text, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r public.restaurants; z public.zones; c public.coupons; v_items jsonb; v_sub int; v_off int := 0; v_cpn int := 0; v_fee int;
  v_total int; v_base int; v_trust int; v_lim int; v_adv int; v_deliv int; v_trusted boolean; v_cod boolean; v_advcod boolean;
  v_reason text := ''; v_free int; v_cnt int; v_lines int;
begin
  select * into r from public.restaurants where id = p_rest;
  if not found or not r.is_active then raise exception 'Kitchen not found'; end if;
  if not public.rest_is_open(r) then raise exception 'This kitchen is closed right now'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Cart is empty'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as q(id uuid, qty int) where q.qty is null or q.qty < 1 or q.qty > 20) then
    raise exception 'Invalid quantity'; end if;

  select coalesce(sum(e.eff * q.qty), 0)::int, count(*),
         jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'price', e.eff, 'mrp', m.price, 'qty', q.qty, 'veg', m.veg))
    into v_sub, v_cnt, v_items
    from jsonb_to_recordset(p_items) as q(id uuid, qty int)
    join public.menu_items m on m.id = q.id and m.restaurant_id = p_rest and m.is_active and m.available and public.in_window(m.avail_from, m.avail_to)
    cross join lateral (select round(m.price * (100 - m.discount_percent) / 100.0)::int as eff) e;
  v_lines := jsonb_array_length(p_items);
  if v_items is null or v_cnt <> v_lines then raise exception 'Some dishes are not available right now. Please refresh your cart.'; end if;

  if r.offer_percent > 0 and v_sub >= r.offer_min then
    v_off := floor(v_sub * r.offer_percent / 100.0)::int;
    if r.offer_cap > 0 then v_off := least(v_off, r.offer_cap); end if;
  end if;

  select * into z from public.zones where id = p_zone and is_active;
  if not found then raise exception 'Choose a delivery address in a service area'; end if;
  if v_sub < z.min_order then raise exception 'Minimum order for % is Rs %', z.name, z.min_order; end if;
  v_free := coalesce(z.free_above, public.num_setting('free_delivery_above', 500)::int);
  v_fee := case when v_free > 0 and v_sub >= v_free then 0 else z.delivery_fee end;
  v_base := v_sub - v_off;

  if coalesce(trim(p_coupon), '') <> '' then
    select * into c from public.coupons where upper(code) = upper(trim(p_coupon)) and is_active
       and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now());
    if not found then raise exception 'This coupon is invalid or expired'; end if;
    if c.owner_id is not null and c.owner_id <> p_user then raise exception 'This coupon is not for your account'; end if;
    if c.restaurant_id is not null and c.restaurant_id <> p_rest then raise exception 'This coupon is not valid for this kitchen'; end if;
    if v_base < c.min_order then raise exception 'Add Rs % more to use this coupon', c.min_order - v_base; end if;
    if c.kind = 'first_order' and (exists (select 1 from public.orders where customer_id = p_user and status not in ('cancelled','rejected'))
         or public.welcome_used_by(p_user)) then
      raise exception 'This coupon is only for your first order'; end if;
    if (select count(*) from public.coupon_uses where coupon_id = c.id and user_id = p_user) >= c.per_user_limit then
      raise exception 'You have already used this coupon'; end if;
    if c.usage_limit is not null and (select count(*) from public.coupon_uses where coupon_id = c.id) >= c.usage_limit then
      raise exception 'This coupon has been fully used'; end if;
    v_cpn := floor(v_base * c.percent / 100.0)::int + c.flat;
    if c.max_discount > 0 then v_cpn := least(v_cpn, c.max_discount); end if;
    v_cpn := least(v_cpn, v_base);
  end if;

  v_total := v_base - v_cpn + v_fee;
  v_trust := coalesce(z.trust_after, public.num_setting('trust_after', 3)::int);
  v_lim := coalesce(z.cod_limit, public.num_setting('cod_limit', 500)::int);
  v_adv := coalesce(z.advance_percent, public.num_setting('advance_percent', 25)::int);
  select delivered_count into v_deliv from public.profiles where id = p_user;
  v_trusted := coalesce(v_deliv, 0) >= v_trust;
  v_cod := z.cod_allowed and v_trusted and v_total <= v_lim;
  v_advcod := z.cod_allowed and v_trusted and v_total > v_lim;
  if not z.cod_allowed then v_reason := 'Cash on delivery is not available in ' || z.name;
  elsif not v_trusted then v_reason := 'Cash on delivery unlocks after ' || v_trust || ' delivered orders (you have ' || coalesce(v_deliv,0) || ')'; end if;

  return jsonb_build_object('items', v_items, 'subtotal', v_sub, 'offer_discount', v_off, 'coupon_discount', v_cpn,
    'coupon_code', case when c.id is not null then c.code end, 'delivery_fee', v_fee, 'total', v_total,
    'zone_id', z.id, 'area', z.name, 'extra_eta_min', z.extra_eta_min,
    'pay', jsonb_build_object('upi', true, 'cod', v_cod, 'advance_cod', v_advcod,
        'advance_amount', round(v_total * v_adv / 100.0)::int, 'advance_percent', v_adv, 'cod_limit', v_lim, 'reason', v_reason));
end $$;

create or replace function public.quote_order(p_restaurant uuid, p_items jsonb, p_address uuid, p_coupon text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_zone uuid;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select zone_id into v_zone from public.addresses where id = p_address and user_id = auth.uid();
  if v_zone is null then raise exception 'Choose a delivery address'; end if;
  return public._calc(p_restaurant, p_items, v_zone, p_coupon, auth.uid());
end $$;

-- ---------------------------------------------------------------------
-- 7. CUSTOMER ORDER RPCs
-- ---------------------------------------------------------------------
create or replace function public.place_order(p_restaurant uuid, p_items jsonb, p_address uuid, p_contact text,
                                              p_kitchen_note text, p_rider_message text, p_pay text, p_coupon text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me public.profiles; v_a public.addresses; v_c public.contacts; v_q jsonb; v_pay jsonb; v_total int; v_now int := 0; v_later int := 0;
  v_status text; v_id uuid; v_no text; v_open int; v_rest_name text; v_call text; v_cid uuid;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select * into v_me from public.profiles where id = auth.uid();
  if v_me.blocked then raise exception 'Your account is on hold. Please call us.'; end if;
  if not v_me.profile_done then raise exception 'Please complete your profile first'; end if;
  select * into v_a from public.addresses where id = p_address and user_id = auth.uid();
  if not found then raise exception 'Choose a delivery address'; end if;
  select * into v_c from public.contacts where user_id = auth.uid();
  if p_contact = 'alt' then
    if coalesce(v_c.alt_phone,'') = '' then raise exception 'Add an alternative number first'; end if;
    v_call := v_c.alt_phone;
  else v_call := v_c.phone; end if;

  select count(*) into v_open from public.orders where customer_id = auth.uid() and status in ('awaiting_payment','confirmed','accepted','ready','picked_up');
  if v_open >= 3 then raise exception 'You already have 3 orders running. Please wait for them to finish.'; end if;

  v_q := public._calc(p_restaurant, p_items, v_a.zone_id, p_coupon, auth.uid());
  v_pay := v_q->'pay'; v_total := (v_q->>'total')::int;
  if p_pay = 'upi' then v_now := v_total;
  elsif p_pay = 'cod' then
    if not (v_pay->>'cod')::boolean then raise exception '%', coalesce(nullif(v_pay->>'reason',''), 'Cash on delivery is not available for this order'); end if;
    v_later := v_total;
  elsif p_pay = 'advance_cod' then
    if not (v_pay->>'advance_cod')::boolean then raise exception '%', coalesce(nullif(v_pay->>'reason',''), 'Advance + cash is not available for this order'); end if;
    v_now := (v_pay->>'advance_amount')::int; v_later := v_total - v_now;
  else raise exception 'Choose a payment method'; end if;

  v_status := case when v_now > 0 then 'awaiting_payment' else 'confirmed' end;
  v_no := 'YK' || nextval('public.order_seq');
  select name into v_rest_name from public.restaurants where id = p_restaurant;

  insert into public.orders(order_no, customer_id, restaurant_id, status, zone_id, area, rest_name, items, kitchen_note, subtotal, offer_discount,
                            coupon_code, coupon_discount, delivery_fee, total, payment_method, pay_now, pay_later, confirmed_at)
  values (v_no, auth.uid(), p_restaurant, v_status, (v_q->>'zone_id')::uuid, v_q->>'area', v_rest_name, v_q->'items', left(coalesce(p_kitchen_note,''),200),
          (v_q->>'subtotal')::int, (v_q->>'offer_discount')::int, v_q->>'coupon_code', (v_q->>'coupon_discount')::int, (v_q->>'delivery_fee')::int,
          v_total, p_pay, v_now, v_later, case when v_status = 'confirmed' then now() end)
  returning id into v_id;

  insert into public.order_contacts(order_id, customer_name, phone, alt_phone, call_phone, address, landmark, lat, lng, maps_url, rider_message)
  values (v_id, v_me.name, v_c.phone, v_c.alt_phone, v_call, v_a.line, v_a.landmark, v_a.lat, v_a.lng, v_a.maps_url, left(coalesce(p_rider_message,''),200));
  if v_q->>'coupon_code' is not null then
    select id into v_cid from public.coupons where upper(code) = upper(v_q->>'coupon_code');
    insert into public.coupon_uses(coupon_id, user_id, order_id) values (v_cid, auth.uid(), v_id);
  end if;
  insert into public.order_secrets(order_id, otp) values (v_id, lpad((floor(random()*10000))::int::text, 4, '0'));
  insert into public.order_events(order_id, status, by_user) values (v_id, 'placed', auth.uid());
  insert into public.order_events(order_id, status, by_user) values (v_id, v_status, auth.uid());
  return v_id;
end $$;

create or replace function public.submit_payment(p_order uuid, p_utr text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  select * into v_o from public.orders where id = p_order and customer_id = auth.uid() for update;
  if not found then raise exception 'Order not found'; end if;
  if v_o.status <> 'awaiting_payment' then raise exception 'This order is not waiting for payment'; end if;
  if p_utr !~ '^[A-Za-z0-9]{8,24}$' then raise exception 'UTR / transaction ID should be 8-24 letters or digits'; end if;
  begin
    update public.orders set utr = upper(p_utr), payment_status = 'submitted' where id = p_order;
  exception when unique_violation then raise exception 'This transaction ID was already used on another order';
  end;
  insert into public.order_events(order_id, status, note, by_user) values (p_order, 'payment_submitted', upper(p_utr), auth.uid());
end $$;

create or replace function public.get_my_otp(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_otp text;
begin
  select s.otp into v_otp from public.order_secrets s join public.orders o on o.id = s.order_id
   where o.id = p_order and o.customer_id = auth.uid() and o.status in ('accepted','ready','picked_up');
  return v_otp;
end $$;

create or replace function public.cancel_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_fee int := 0;
begin
  select * into v_o from public.orders where id = p_order and customer_id = auth.uid() for update;
  if not found then raise exception 'Order not found'; end if;
  if v_o.status not in ('awaiting_payment','confirmed','accepted','ready') then raise exception 'This order can no longer be cancelled'; end if;
  if v_o.status = 'ready' then v_fee := round(v_o.subtotal * public.num_setting('cancel_fee_percent', 50) / 100.0)::int; end if;
  update public.orders set cancel_fee = v_fee, refund_due = greatest(v_o.paid_amount - v_fee, 0), reason = 'Cancelled by customer', closed_at = now() where id = p_order;
  perform public.set_status(p_order, 'cancelled', case when v_fee > 0 then 'cancel fee ' || v_fee end);
end $$;

-- rider details shown to the customer once a rider is assigned (name + number to call)
create or replace function public.order_rider_info(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; r jsonb;
begin
  select * into v_o from public.orders where id = p_order and customer_id = auth.uid();
  if not found or v_o.rider_id is null or v_o.status not in ('accepted','ready','picked_up') then return null; end if;
  select jsonb_build_object('name', p.name, 'phone', c.phone, 'rating', p.rating_avg, 'count', p.rating_count) into r
    from public.profiles p join public.contacts c on c.user_id = p.id where p.id = v_o.rider_id;
  return r;
end $$;

create or replace function public.order_rider_location(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; l public.rider_locations;
begin
  select * into v_o from public.orders where id = p_order and customer_id = auth.uid() and status = 'picked_up';
  if not found or v_o.rider_id is null then return null; end if;
  select * into l from public.rider_locations where rider_id = v_o.rider_id and at > now() - interval '10 minutes';
  if not found then return null; end if;
  return jsonb_build_object('lat', l.lat, 'lng', l.lng, 'at', l.at);
end $$;

-- ---------------------------------------------------------------------
-- 8. RATINGS + COMPLAINTS
-- ---------------------------------------------------------------------
create or replace function public.recalc_ratings(p_rest uuid, p_rider uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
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
  if p_rider is not null then
    update public.profiles set
      rating_avg = coalesce((select round(avg(rider_stars)::numeric, 2) from public.reviews where rider_id = p_rider and rider_stars is not null and not hidden), 0),
      rating_count = (select count(*) from public.reviews where rider_id = p_rider and rider_stars is not null and not hidden)
     where id = p_rider;
  end if;
end $$;

create or replace function public.submit_review(p_order uuid, p_kitchen int, p_rider int, p_comment text, p_rider_comment text, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_items jsonb;
begin
  select * into v_o from public.orders where id = p_order and customer_id = auth.uid();
  if not found or v_o.status <> 'delivered' then raise exception 'You can rate an order after it is delivered'; end if;
  if exists (select 1 from public.reviews where order_id = p_order) then raise exception 'You already rated this order'; end if;
  if p_kitchen is null or p_kitchen not between 1 and 5 then raise exception 'Please give the kitchen 1 to 5 stars'; end if;
  if p_rider is not null and (p_rider not between 1 and 5 or v_o.rider_id is null) then raise exception 'Rider rating must be 1 to 5 stars'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('item_id', q.item_id, 'stars', q.stars)), '[]') into v_items
    from jsonb_to_recordset(coalesce(p_items, '[]')) as q(item_id uuid, stars int)
   where q.stars between 1 and 5 and q.item_id in (select (e->>'id')::uuid from jsonb_array_elements(v_o.items) e);
  insert into public.reviews(order_id, customer_id, restaurant_id, rider_id, kitchen_stars, rider_stars, comment, rider_comment, item_ratings)
  values (p_order, auth.uid(), v_o.restaurant_id, v_o.rider_id, p_kitchen, p_rider, left(coalesce(p_comment,''),400), left(coalesce(p_rider_comment,''),400), v_items);
  perform public.recalc_ratings(v_o.restaurant_id, v_o.rider_id);
end $$;

create or replace function public.file_complaint(p_order uuid, p_against text, p_text text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.orders where id = p_order and customer_id = auth.uid()) then raise exception 'Order not found'; end if;
  if length(trim(coalesce(p_text,''))) < 5 then raise exception 'Please describe the problem'; end if;
  if (select count(*) from public.complaints where customer_id = auth.uid() and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many complaints today. Please call us.'; end if;
  insert into public.complaints(order_id, customer_id, against, body) values (p_order, auth.uid(), p_against, left(trim(p_text), 500)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.rider_ping(p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_approved_rider() then return; end if;
  insert into public.rider_locations(rider_id, lat, lng) values (auth.uid(), p_lat, p_lng)
  on conflict (rider_id) do update set lat = excluded.lat, lng = excluded.lng, at = now();
end $$;

-- ---------------------------------------------------------------------
-- 9. KITCHEN RPCs  (staff may be linked to several kitchens)
-- ---------------------------------------------------------------------
create or replace function public.kitchen_accept(p_order uuid, p_minutes int) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  perform public.require_role('kitchen');
  select * into v_o from public.orders where id = p_order and restaurant_id in (select public.my_restaurants()) for update;
  if not found or v_o.status <> 'confirmed' then raise exception 'Order is not waiting for acceptance'; end if;
  p_minutes := least(greatest(coalesce(p_minutes, 20), 5), 120);
  update public.orders set accepted_at = now(), promised_at = now() + make_interval(mins => p_minutes) where id = p_order;
  perform public.set_status(p_order, 'accepted', p_minutes || ' min');
end $$;

create or replace function public.kitchen_reject(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  perform public.require_role('kitchen');
  select * into v_o from public.orders where id = p_order and restaurant_id in (select public.my_restaurants()) for update;
  if not found or v_o.status not in ('confirmed','accepted') then raise exception 'Cannot reject this order now'; end if;
  update public.orders set reason = left(coalesce(nullif(trim(p_reason),''),'Kitchen could not take this order'),200), refund_due = v_o.paid_amount, closed_at = now() where id = p_order;
  perform public.set_status(p_order, 'rejected', p_reason);
end $$;

create or replace function public.kitchen_ready(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  perform public.require_role('kitchen');
  select * into v_o from public.orders where id = p_order and restaurant_id in (select public.my_restaurants()) for update;
  if not found or v_o.status <> 'accepted' then raise exception 'Order is not being cooked'; end if;
  update public.orders set ready_at = now() where id = p_order;
  perform public.set_status(p_order, 'ready');
end $$;

create or replace function public.kitchen_set_open(p_rest uuid, p_open boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('kitchen');
  if p_rest not in (select public.my_restaurants()) then raise exception 'Not your kitchen'; end if;
  update public.restaurants set is_open = p_open where id = p_rest;
end $$;

create or replace function public.kitchen_set_prep(p_rest uuid, p_min int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('kitchen');
  if p_rest not in (select public.my_restaurants()) then raise exception 'Not your kitchen'; end if;
  if p_min not between 5 and 120 then raise exception 'Enter 5 to 120 minutes'; end if;
  update public.restaurants set prep_minutes = p_min where id = p_rest;
end $$;

-- out-of-stock switch + optional day/night time window (kitchens can change ONLY these)
create or replace function public.kitchen_set_item(p_item uuid, p_available boolean, p_from time, p_to time) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('kitchen');
  if (p_from is null) <> (p_to is null) then raise exception 'Set both start and end time, or neither'; end if;
  update public.menu_items set available = p_available, avail_from = p_from, avail_to = p_to
   where id = p_item and restaurant_id in (select public.my_restaurants());
  if not found then raise exception 'Dish not found'; end if;
end $$;

create or replace function public.kitchen_request(p_rest uuid, p_kind text, p_item uuid, p_payload jsonb, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.require_role('kitchen');
  if p_rest not in (select public.my_restaurants()) then raise exception 'Not your kitchen'; end if;
  if p_item is not null and not exists (select 1 from public.menu_items where id = p_item and restaurant_id = p_rest) then raise exception 'Dish not found'; end if;
  if (select count(*) from public.change_requests where requested_by = auth.uid() and status = 'pending') >= 30 then
    raise exception 'You have many pending requests. Please wait for the manager.'; end if;
  insert into public.change_requests(restaurant_id, requested_by, kind, item_id, payload, note)
  values (p_rest, auth.uid(), p_kind, p_item, coalesce(p_payload, '{}'), left(coalesce(p_note,''), 400)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.kitchen_cancel_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.change_requests set status = 'cancelled' where id = p_id and requested_by = auth.uid() and status = 'pending';
end $$;

-- ---------------------------------------------------------------------
-- 10. RIDER RPCs
-- ---------------------------------------------------------------------
create or replace function public.submit_rider_kyc(p_home text, p_emergency text, p_vehicle text, p_aadhaar_path text, p_selfie_path text, p_agree boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_em text := right(regexp_replace(coalesce(p_emergency,''), '\D', '', 'g'), 10);
begin
  perform public.require_role('rider');
  if (select rider_status from public.profiles where id = auth.uid()) not in ('pending_kyc','rejected') then raise exception 'Your papers are already submitted'; end if;
  if not coalesce(p_agree, false) then raise exception 'Please accept the rider agreement'; end if;
  if length(trim(coalesce(p_home,''))) < 10 then raise exception 'Enter your full home address'; end if;
  if v_em !~ '^[0-9]{10}$' then raise exception 'Enter a 10 digit emergency number'; end if;
  if p_aadhaar_path is null or p_aadhaar_path not like auth.uid()::text || '/%' then raise exception 'Upload your Aadhaar copy'; end if;
  if p_selfie_path is not null and p_selfie_path not like auth.uid()::text || '/%' then raise exception 'Invalid photo'; end if;
  insert into public.rider_kyc(user_id, home_address, emergency_phone, vehicle, aadhaar_path, selfie_path, agreement_version, agreement_at, status)
  values (auth.uid(), left(trim(p_home),300), v_em, left(coalesce(p_vehicle,''),60), p_aadhaar_path, p_selfie_path, public.txt_setting('rider_agreement_version','1'), now(), 'submitted')
  on conflict (user_id) do update set home_address = excluded.home_address, emergency_phone = excluded.emergency_phone, vehicle = excluded.vehicle,
     aadhaar_path = excluded.aadhaar_path, selfie_path = excluded.selfie_path, agreement_version = excluded.agreement_version,
     agreement_at = now(), status = 'submitted', admin_note = null, reviewed_by = null, reviewed_at = null;
  update public.profiles set rider_status = 'submitted' where id = auth.uid();
end $$;

create or replace function public.rider_set_available(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_approved_rider() then raise exception 'Your rider account is not approved yet'; end if;
  update public.profiles set rider_available = p_on where id = auth.uid();
end $$;

create or replace function public.rider_claim(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  if not public.is_approved_rider() then raise exception 'Your rider account is not approved yet'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.rider_id is not null or v_o.status not in ('accepted','ready') then raise exception 'Another rider already took this order'; end if;
  if (select count(*) from public.orders where rider_id = auth.uid() and status in ('accepted','ready','picked_up')) >= 3 then
    raise exception 'Finish your current deliveries first (max 3)'; end if;
  update public.orders set rider_id = auth.uid() where id = p_order;
  insert into public.order_events(order_id, status, by_user) values (p_order, 'rider_assigned', auth.uid());
end $$;

create or replace function public.rider_pickup(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  perform public.require_role('rider');
  select * into v_o from public.orders where id = p_order and rider_id = auth.uid() for update;
  if not found or v_o.status <> 'ready' then raise exception 'Food is not ready yet'; end if;
  update public.orders set picked_up_at = now() where id = p_order;
  perform public.set_status(p_order, 'picked_up');
end $$;

create or replace function public.rider_deliver(p_order uuid, p_otp text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_s public.order_secrets; v_pct numeric;
begin
  perform public.require_role('rider');
  select * into v_o from public.orders where id = p_order and rider_id = auth.uid() for update;
  if not found or v_o.status <> 'picked_up' then raise exception 'Order is not out for delivery'; end if;
  select * into v_s from public.order_secrets where order_id = p_order for update;
  if v_s.attempts >= 5 then raise exception 'Too many wrong OTPs. Call the manager.'; end if;
  if trim(coalesce(p_otp,'')) <> v_s.otp then
    update public.order_secrets set attempts = attempts + 1 where order_id = p_order;
    raise exception 'Wrong OTP (% tries left)', 4 - v_s.attempts;
  end if;
  select coalesce((select commission_percent from public.restaurant_private where restaurant_id = v_o.restaurant_id), 10) into v_pct;
  update public.orders set delivered_at = now(), closed_at = now(), cod_collected = v_o.pay_later,
         commission_amount = round((v_o.subtotal - v_o.offer_discount) * v_pct / 100.0)::int where id = p_order;
  update public.profiles set delivered_count = delivered_count + 1 where id = v_o.customer_id;
  perform public.set_status(p_order, 'delivered');
end $$;

create or replace function public.rider_refuse(p_order uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_ref int;
begin
  perform public.require_role('rider');
  select * into v_o from public.orders where id = p_order and rider_id = auth.uid() for update;
  if not found or v_o.status <> 'picked_up' then raise exception 'Order is not out for delivery'; end if;
  update public.orders set closed_at = now(), reason = left(coalesce(nullif(trim(p_note),''),'Customer refused at door'),200) where id = p_order;
  update public.profiles set refusal_count = refusal_count + 1, delivered_count = 0 where id = v_o.customer_id returning refusal_count into v_ref;
  if v_ref >= public.num_setting('max_refusals', 2) then
    update public.profiles set blocked = true, block_reason = 'Too many refused orders' where id = v_o.customer_id;
  end if;
  perform public.set_status(p_order, 'refused_at_door', p_note);
end $$;

-- ---------------------------------------------------------------------
-- 11. ADMIN / SEMI-ADMIN RPCs  (each checks its own permission)
-- ---------------------------------------------------------------------
create or replace function public.admin_verify_payment(p_order uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  perform public.require_perm('payments');
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.status <> 'awaiting_payment' then raise exception 'Order is not waiting for payment'; end if;
  if p_ok then
    update public.orders set payment_status = 'verified', paid_amount = pay_now, confirmed_at = now() where id = p_order;
    perform public.set_status(p_order, 'confirmed', 'payment verified');
  else
    update public.orders set payment_status = 'rejected', utr = null where id = p_order;
    insert into public.order_events(order_id, status, by_user) values (p_order, 'payment_rejected', auth.uid());
  end if;
  perform public.audit(case when p_ok then 'payment_verified' else 'payment_rejected' end, v_o.order_no, jsonb_build_object('amount', v_o.pay_now));
end $$;

create or replace function public.admin_cancel_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders;
begin
  perform public.require_perm('orders');
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.status in ('delivered','rejected','cancelled','refused_at_door') then raise exception 'Order is already closed'; end if;
  update public.orders set reason = left(coalesce(nullif(trim(p_reason),''),'Cancelled by manager'),200), refund_due = v_o.paid_amount, closed_at = now() where id = p_order;
  perform public.set_status(p_order, 'cancelled', p_reason);
  perform public.audit('order_cancelled', v_o.order_no, jsonb_build_object('reason', p_reason));
end $$;

create or replace function public.admin_mark_refunded(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('payments');
  update public.orders set refund_done = true where id = p_order and refund_due > 0;
  perform public.audit('refund_sent', (select order_no from public.orders where id = p_order), '{}');
end $$;

create or replace function public.admin_settle_cash(p_rider uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_sum int;
begin
  perform public.require_perm('payments');
  select coalesce(sum(cod_collected), 0) into v_sum from public.orders where rider_id = p_rider and status = 'delivered' and not cash_settled;
  update public.orders set cash_settled = true where rider_id = p_rider and status = 'delivered' and not cash_settled;
  perform public.audit('cash_settled', p_rider::text, jsonb_build_object('amount', v_sum));
  return v_sum;
end $$;

create or replace function public.admin_settle_kitchen(p_rest uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_food int; v_com int; v_pay int;
begin
  perform public.require_perm('payouts');
  select count(*), coalesce(sum(subtotal - offer_discount), 0), coalesce(sum(commission_amount), 0) into v_n, v_food, v_com
    from public.orders where restaurant_id = p_rest and status = 'delivered' and not kitchen_settled;
  if v_n = 0 then raise exception 'Nothing to pay this kitchen'; end if;
  v_pay := v_food - v_com;
  update public.orders set kitchen_settled = true where restaurant_id = p_rest and status = 'delivered' and not kitchen_settled;
  insert into public.kitchen_payouts(restaurant_id, orders_count, food_total, commission, amount_paid, paid_by) values (p_rest, v_n, v_food, v_com, v_pay, auth.uid());
  perform public.audit('kitchen_paid', p_rest::text, jsonb_build_object('amount', v_pay, 'orders', v_n));
  return jsonb_build_object('orders', v_n, 'food_total', v_food, 'commission', v_com, 'amount', v_pay);
end $$;

create or replace function public.admin_set_blocked(p_user uuid, p_blocked boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('users');
  if p_user = auth.uid() then raise exception 'You cannot block yourself'; end if;
  if (select role from public.profiles where id = p_user) = 'admin' and not public.is_admin() then raise exception 'Only the main admin can change another admin'; end if;
  update public.profiles set blocked = p_blocked, block_reason = case when p_blocked then left(coalesce(p_reason,''),200) end,
         refusal_count = case when p_blocked then refusal_count else 0 end where id = p_user;
  perform public.audit(case when p_blocked then 'user_blocked' else 'user_unblocked' end, p_user::text, jsonb_build_object('reason', p_reason));
end $$;

-- promote / demote. kitchen + rider need 'promote'; admin + semi_admin need the main admin.
create or replace function public.admin_set_role(p_user uuid, p_role text, p_restaurants uuid[] default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  if p_role not in ('customer','kitchen','rider','semi_admin','admin') then raise exception 'Unknown role'; end if;
  select role into v_old from public.profiles where id = p_user;
  if v_old is null then raise exception 'User not found'; end if;
  if p_role in ('admin','semi_admin') or v_old in ('admin','semi_admin') then perform public.require_admin();
  else perform public.require_perm('promote'); end if;
  if p_user = auth.uid() and p_role <> 'admin' then raise exception 'You cannot remove your own admin access'; end if;
  if p_role = 'kitchen' and coalesce(array_length(p_restaurants, 1), 0) = 0 then raise exception 'Choose at least one kitchen for this person'; end if;
  update public.profiles set role = p_role,
     perms = case when p_role = 'semi_admin' then perms else '{}' end,
     rider_status = case when p_role = 'rider' then (case when rider_status in ('none','rejected') then 'pending_kyc' else rider_status end) else 'none' end,
     rider_available = case when p_role = 'rider' then rider_available else false end
   where id = p_user;
  delete from public.kitchen_staff where user_id = p_user;
  if p_role = 'kitchen' then
    insert into public.kitchen_staff(user_id, restaurant_id) select p_user, unnest(p_restaurants) on conflict do nothing;
  end if;
  perform public.audit('role_changed', p_user::text, jsonb_build_object('from', v_old, 'to', p_role, 'kitchens', p_restaurants));
end $$;

create or replace function public.admin_set_perms(p_user uuid, p_perms text[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_ok text[] := array['orders','payments','payouts','menu','requests','kitchens','users','pii','kyc','promote','coupons','zones','settings','upi','reports','feedback'];
begin
  perform public.require_admin();
  if (select role from public.profiles where id = p_user) <> 'semi_admin' then raise exception 'This person is not a semi-admin'; end if;
  if exists (select 1 from unnest(p_perms) x where x <> all (v_ok)) then raise exception 'Unknown permission'; end if;
  update public.profiles set perms = (select coalesce(array_agg(distinct x), '{}') from unnest(p_perms) x) where id = p_user;
  perform public.audit('perms_changed', p_user::text, jsonb_build_object('perms', p_perms));
end $$;

create or replace function public.admin_review_kyc(p_user uuid, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('kyc');
  if not exists (select 1 from public.rider_kyc where user_id = p_user and status = 'submitted') then raise exception 'No papers waiting for this rider'; end if;
  update public.rider_kyc set status = case when p_ok then 'approved' else 'rejected' end, admin_note = left(coalesce(p_note,''),300), reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
  update public.profiles set rider_status = case when p_ok then 'approved' else 'rejected' end where id = p_user and role = 'rider';
  perform public.audit(case when p_ok then 'rider_approved' else 'rider_rejected' end, p_user::text, jsonb_build_object('note', p_note));
end $$;

create or replace function public._apply_request(r public.change_requests) returns void
language plpgsql security definer set search_path = public as $$
declare p jsonb := r.payload;
begin
  if r.kind = 'new_item' then
    insert into public.menu_items(restaurant_id, category_id, name, description, price, discount_percent, veg, image_url, avail_from, avail_to)
    values (r.restaurant_id, nullif(p->>'category_id','')::uuid, left(p->>'name',60), left(coalesce(p->>'description',''),120), (p->>'price')::int,
            coalesce((p->>'discount_percent')::int, 0), coalesce((p->>'veg')::boolean, true), nullif(p->>'image_url',''),
            nullif(p->>'avail_from','')::time, nullif(p->>'avail_to','')::time);
  elsif r.kind in ('edit_item','discount') then
    update public.menu_items set name = coalesce(left(p->>'name',60), name), description = coalesce(left(p->>'description',120), description),
       price = coalesce((p->>'price')::int, price), veg = coalesce((p->>'veg')::boolean, veg),
       category_id = coalesce(nullif(p->>'category_id','')::uuid, category_id), image_url = coalesce(nullif(p->>'image_url',''), image_url),
       discount_percent = coalesce((p->>'discount_percent')::int, discount_percent)
     where id = r.item_id and restaurant_id = r.restaurant_id;
  elsif r.kind = 'remove_item' then
    update public.menu_items set is_active = false where id = r.item_id and restaurant_id = r.restaurant_id;
  elsif r.kind = 'kitchen_offer' then
    update public.restaurants set offer_percent = coalesce((p->>'offer_percent')::int, offer_percent), offer_min = coalesce((p->>'offer_min')::int, offer_min),
       offer_cap = coalesce((p->>'offer_cap')::int, offer_cap), offer_text = coalesce(left(p->>'offer_text',80), offer_text) where id = r.restaurant_id;
  end if;
end $$;

create or replace function public.admin_decide_request(p_id uuid, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.change_requests;
begin
  perform public.require_perm('requests');
  select * into r from public.change_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'This request was already handled'; end if;
  if p_ok then perform public._apply_request(r); end if;
  update public.change_requests set status = case when p_ok then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = left(coalesce(p_note,''),300) where id = p_id;
  perform public.audit(case when p_ok then 'request_approved' else 'request_rejected' end, p_id::text, jsonb_build_object('kind', r.kind));
end $$;

create or replace function public.admin_hide_review(p_id uuid, p_hidden boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r public.reviews;
begin
  perform public.require_perm('feedback');
  update public.reviews set hidden = p_hidden where id = p_id returning * into r;
  if r.id is not null then perform public.recalc_ratings(r.restaurant_id, r.rider_id); end if;
  perform public.audit('review_hidden', p_id::text, jsonb_build_object('hidden', p_hidden));
end $$;

-- the admin may overwrite the rating shown to customers (null = go back to real votes)
create or replace function public.admin_set_rating(p_kind text, p_id uuid, p_value numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('feedback');
  if p_value is not null and p_value not between 1 and 5 then raise exception 'Rating must be between 1 and 5'; end if;
  if p_kind = 'item' then update public.menu_items set rating_override = round(p_value, 1) where id = p_id;
  elsif p_kind = 'kitchen' then update public.restaurants set rating_override = round(p_value, 1) where id = p_id;
  else raise exception 'Unknown type'; end if;
  perform public.audit('rating_overridden', p_kind || ':' || p_id, jsonb_build_object('value', p_value));
end $$;

create or replace function public.admin_resolve_complaint(p_id uuid, p_reply text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('feedback');
  update public.complaints set status = 'resolved', admin_reply = left(coalesce(p_reply,''),400), resolved_by = auth.uid(), resolved_at = now() where id = p_id;
end $$;

create or replace function public.admin_save_settings(p_values jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v jsonb;
begin
  for k, v in select * from jsonb_each(p_values) loop
    if not exists (select 1 from public.settings where key = k) then continue; end if;
    if k in ('upi_id','upi_name') then perform public.require_perm('upi'); else perform public.require_perm('settings'); end if;
    update public.settings set value = v where key = k and value is distinct from v;
    if found then perform public.audit('setting_changed', k, jsonb_build_object('to', case when k like 'upi%' then v else v end)); end if;
  end loop;
end $$;

create or replace function public.admin_set_restaurant_private(p_rest uuid, p_commission numeric, p_telegram text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('kitchens');
  insert into public.restaurant_private(restaurant_id, commission_percent, telegram_chat_id) values (p_rest, coalesce(p_commission, 10), nullif(trim(coalesce(p_telegram,'')),''))
  on conflict (restaurant_id) do update set commission_percent = coalesce(p_commission, restaurant_private.commission_percent), telegram_chat_id = nullif(trim(coalesce(p_telegram,'')),'');
end $$;

create or replace function public.expire_unpaid_orders() returns int
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; r record;
begin
  for r in select id from public.orders where status = 'awaiting_payment' and payment_status in ('none','rejected')
              and created_at < now() - make_interval(mins => public.num_setting('pay_timeout_min', 15)::int) for update skip locked
  loop
    update public.orders set reason = 'Payment not received in time', closed_at = now() where id = r.id;
    perform public.set_status(r.id, 'cancelled', 'payment timeout');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- 12. DEFAULT SETTINGS
-- ---------------------------------------------------------------------
insert into public.settings(key, value) values
  ('business_name','"Your Kitchen"'), ('upi_id','"yourname@upi"'), ('upi_name','"Your Kitchen"'),
  ('free_delivery_above','500'), ('cod_limit','500'), ('trust_after','3'), ('advance_percent','25'),
  ('cancel_fee_percent','50'), ('max_refusals','2'), ('pay_timeout_min','15'), ('travel_minutes','10'), ('late_after_min','10'),
  ('birthday_percent','20'), ('birthday_cap','100'), ('birthday_min','150'), ('birthday_valid_days','7'),
  ('review_delay_min','20'), ('kitchen_alert_min','3'), ('support_phone','""'),
  ('rider_agreement_version','"1"'),
  ('rider_agreement', to_jsonb('1. I will deliver every order on time and with care.
2. I will collect the exact cash amount shown in the app and hand all cash to the manager at the end of my shift.
3. I will not share customer phone numbers or addresses with anyone.
4. I will take an order only after the kitchen marks it ready, and I will check the delivery OTP before handing over food.
5. I understand my account can be paused if I break these rules, and any missing cash must be repaid.
6. The papers I submit are my own and true.'::text))
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 13. PERMISSIONS
-- ---------------------------------------------------------------------
revoke all on all functions in schema public from public, anon;
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as f, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
              and p.proname not in ('set_status','handle_new_user','audit','_apply_request','_calc','recalc_ratings','require_perm','require_admin','require_role')
  loop
    execute 'grant execute on function ' || r.f || ' to authenticated';
  end loop;
end $$;
-- RLS helper functions must be callable by logged-in users
grant execute on function public.require_perm(text), public.require_admin(), public.require_role(text) to authenticated;

-- ---------------------------------------------------------------------
-- 14. REALTIME
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['orders','menu_items','restaurants','zones','coupons','change_requests','reviews','complaints','rider_kyc','profiles'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 15. STORAGE (food photos = public, rider papers = private)
-- ---------------------------------------------------------------------
insert into storage.buckets(id, name, public) values ('food','food',true), ('kyc','kyc',false) on conflict (id) do nothing;

drop policy if exists food_read   on storage.objects;
drop policy if exists food_write  on storage.objects;
drop policy if exists food_req    on storage.objects;
drop policy if exists kyc_own     on storage.objects;
drop policy if exists kyc_staff   on storage.objects;
create policy food_read  on storage.objects for select using (bucket_id = 'food');
create policy food_write on storage.objects for all to authenticated
  using (bucket_id = 'food' and (public.has_perm('menu') or public.has_perm('kitchens')))
  with check (bucket_id = 'food' and (public.has_perm('menu') or public.has_perm('kitchens')));
create policy food_req   on storage.objects for insert to authenticated
  with check (bucket_id = 'food' and (storage.foldername(name))[1] = 'requests' and (storage.foldername(name))[2] = auth.uid()::text and public.me_role() = 'kitchen');
create policy kyc_own    on storage.objects for all to authenticated
  using (bucket_id = 'kyc' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'kyc' and (storage.foldername(name))[1] = auth.uid()::text);
create policy kyc_staff  on storage.objects for select to authenticated using (bucket_id = 'kyc' and public.has_perm('kyc'));

-- ======== 02_seed.sql ========
-- =====================================================================
--  YOUR KITCHEN V2  -  02_seed.sql   (demo areas, categories, kitchens, dishes; safe to re-run)
--  Replace these with your real data later from the Admin app.
-- =====================================================================
insert into public.zones(id, name, delivery_fee, free_above, min_order, cod_allowed, cod_limit, extra_eta_min, sort_order) values
  ('c0000000-0000-4000-8000-000000000001', 'Main Market (town)',   20, 400,   0, true,  600,  0, 1),
  ('c0000000-0000-4000-8000-000000000002', 'Nearby villages',      40, 600, 100, true,  400,  8, 2),
  ('c0000000-0000-4000-8000-000000000003', 'Far villages',         60, null, 200, false, null, 15, 3)
on conflict (id) do nothing;

insert into public.categories(id, name, emoji, sort_order) values
  ('d0000000-0000-4000-8000-000000000001', 'Meals',      '🍛', 1),
  ('d0000000-0000-4000-8000-000000000002', 'Fast food',  '🌯', 2),
  ('d0000000-0000-4000-8000-000000000003', 'Biryani',    '🍚', 3),
  ('d0000000-0000-4000-8000-000000000004', 'Snacks',     '🥟', 4),
  ('d0000000-0000-4000-8000-000000000005', 'Sweets',     '🍮', 5),
  ('d0000000-0000-4000-8000-000000000006', 'Drinks',     '🥤', 6)
on conflict (id) do nothing;

insert into public.restaurants(id, name, kind, cuisine, description, prep_minutes, offer_percent, offer_min, offer_cap, offer_text, sort_order) values
  ('a0000000-0000-4000-8000-000000000001', 'Spice Box Kitchen', 'kitchen', 'North Indian · Thali', 'Home-style meals cooked fresh every day.', 20, 10, 250, 80, '10% off above ₹250', 1),
  ('a0000000-0000-4000-8000-000000000002', 'Tandoori Nights & Rolls', 'restaurant', 'Tandoor · Rolls', 'Charcoal tandoor, rolls and breads.', 25, 0, 0, 0, '', 2)
on conflict (id) do nothing;
insert into public.restaurant_private(restaurant_id, commission_percent) values
  ('a0000000-0000-4000-8000-000000000001', 10), ('a0000000-0000-4000-8000-000000000002', 12)
on conflict (restaurant_id) do nothing;

insert into public.menu_items(id, restaurant_id, category_id, name, description, price, discount_percent, veg, avail_from, avail_to) values
  ('b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Paneer Butter Masala','Creamy tomato gravy with 2 rotis',140,0,true,null,null),
  ('b0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Veg Thali','Dal, sabzi, rice, 3 roti, salad',110,10,true,'11:00','15:30'),
  ('b0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Dal Tadka + Rice','Home style yellow dal',90,0,true,null,null),
  ('b0000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Chicken Curry + Rice','Village style, spicy',160,0,false,'18:30','23:30'),
  ('b0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000005','Gulab Jamun (2 pcs)','Warm and soft',40,0,true,null,null),
  ('b0000000-0000-4000-8000-000000000006','a0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000002','Chicken Tikka Roll','Charcoal tikka, mint chutney',90,0,false,null,null),
  ('b0000000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000002','Paneer Tikka Roll','Smoky paneer, onions',80,0,true,null,null),
  ('b0000000-0000-4000-8000-000000000008','a0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000003','Tandoori Chicken (Half)','4 pieces with salad',220,5,false,null,null),
  ('b0000000-0000-4000-8000-000000000009','a0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000004','Butter Naan (2 pcs)','Fresh from the tandoor',50,0,true,null,null),
  ('b0000000-0000-4000-8000-000000000010','a0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000006','Cold Drink 500ml','Chilled',40,0,true,null,null)
on conflict (id) do nothing;

insert into public.coupons(code, title, kind, percent, min_order, max_discount, per_user_limit) values
  ('FIRST50', 'First order: 50% off up to ₹75', 'first_order', 50, 120, 75, 1),
  ('WELCOME10', '10% off any order', 'public', 10, 150, 50, 3)
on conflict do nothing;

-- ======== 04_v107_foundation.sql ========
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

-- ======== 05_v107_trust.sql ========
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

-- ======== 06_v107_business.sql ========
-- =====================================================================
-- Your Kitchen V1.07 - PHASE 3 (business). Run AFTER 05_v107_trust.sql. Safe to run again.
-- Adds: distance-based delivery fee, late-night surcharge, delivery areas (town / near / far villages, each on/off),
--       kitchen busy (rush) mode, admin-editable home tiles.
-- =====================================================================
alter table public.restaurants add column if not exists lat double precision;
alter table public.restaurants add column if not exists lng double precision;
alter table public.restaurants add column if not exists rush_extra int not null default 0 check (rush_extra between 0 and 90);

insert into public.settings(key, value) values
  ('dist_fee_on', 'false'),
  ('dist_bands', '[[1.5,0],[3,10],[5,20],[8,35],[12,50]]'::jsonb),   -- [up-to km, total fee Rs]; the fee never goes below the area fee
  ('night_on', 'false'), ('night_from', '"22:00"'), ('night_to', '"06:00"'), ('night_extra', '20'),
  ('tiles_on', 'true'),
  ('home_tiles', '[{"emoji":"🔥","title":"Trending now","sub":"What your neighbours are ordering"},{"emoji":"🎁","title":"Special offers","sub":"Open a kitchen to see its offer"}]'::jsonb)
on conflict (key) do nothing;

update public.zones set name = 'Kenjakura town' where name = 'Main Market (town)';
update public.zones set name = 'Near villages (Ghattor, Poddar Para, Thati Para, Akamar Para, Monohorpur)' where name = 'Nearby villages';
update public.zones set name = 'Far villages (Chhatna, Bela, Bodra)', is_active = false where name = 'Far villages';
-- the three delivery areas (far villages start switched off; change anything in Admin > Offers & areas)
insert into public.zones(name, delivery_fee, is_active)
select v.n, v.f, v.a from (values ('Kenjakura town', 20, true), ('Near villages (Ghattor, Poddar Para, Thati Para, Akamar Para, Monohorpur)', 30, true), ('Far villages (Chhatna, Bela, Bodra)', 50, false)) v(n, f, a)
where not exists (select 1 from public.zones z where z.name = v.n);

create or replace function public._dist_fee(p_rest uuid, p_addr uuid, p_base int) returns int language plpgsql stable security definer set search_path = public as $$
declare r public.restaurants; a public.addresses; km numeric; b jsonb;
begin
  if coalesce(trim('\"' from (select value::text from public.settings where key = 'dist_fee_on')), 'false') <> 'true' or p_addr is null then return 0; end if;
  select * into r from public.restaurants where id = p_rest; select * into a from public.addresses where id = p_addr;
  if r.lat is null or a.lat is null then return 0; end if;       -- no pin on the kitchen: area fee only
  km := 1.3 * 6371 * 2 * asin(sqrt(power(sin(radians(a.lat - r.lat) / 2), 2) + cos(radians(r.lat)) * cos(radians(a.lat)) * power(sin(radians(a.lng - r.lng) / 2), 2)));
  select value into b from public.settings where key = 'dist_bands';
  return coalesce((select (e2->>1)::int from jsonb_array_elements(b) e2 where (e2->>0)::numeric >= km order by (e2->>0)::numeric limit 1),
                  (select max((e2->>1)::int) from jsonb_array_elements(b) e2), 0);
end $$;

create or replace function public._night_fee() returns int language plpgsql stable security definer set search_path = public as $$
declare n time := (now() at time zone 'Asia/Kolkata')::time; f time; t time;
begin
  if coalesce(trim('\"' from (select value::text from public.settings where key = 'night_on')), 'false') <> 'true' then return 0; end if;
  f := trim('"' from (select value::text from public.settings where key = 'night_from'))::time; t := trim('"' from (select value::text from public.settings where key = 'night_to'))::time;
  if (f <= t and n >= f and n < t) or (f > t and (n >= f or n < t)) then return coalesce((select value::text::int from public.settings where key = 'night_extra'), 0); end if;
  return 0;
end $$;

create or replace function public.kitchen_set_rush(p_rest uuid, p_extra int) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('kitchen');
  if p_rest not in (select public.my_restaurants()) then raise exception 'Not your kitchen'; end if;
  update public.restaurants set rush_extra = least(greatest(coalesce(p_extra, 0), 0), 90) where id = p_rest;
end $$;

create or replace function public.admin_set_kitchen_pin(p_rest uuid, p_lat double precision, p_lng double precision) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('kitchens');
  update public.restaurants set lat = p_lat, lng = p_lng where id = p_rest;
end $$;

drop function if exists public._calc(uuid, jsonb, uuid, text, uuid);
create or replace function public._calc(p_rest uuid, p_items jsonb, p_zone uuid, p_coupon text, p_user uuid, p_addr uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r public.restaurants; z public.zones; c public.coupons; v_items jsonb; v_sub int; v_off int := 0; v_cpn int := 0; v_fee int;
  v_total int; v_base int; v_trust int; v_lim int; v_adv int; v_deliv int; v_trusted boolean; v_cod boolean; v_advcod boolean;
  v_reason text := ''; v_free int; v_cnt int; v_lines int;
begin
  select * into r from public.restaurants where id = p_rest;
  if not found or not r.is_active then raise exception 'Kitchen not found'; end if;
  if not public.rest_is_open(r) then raise exception 'This kitchen is closed right now'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Cart is empty'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as q(id uuid, qty int) where q.qty is null or q.qty < 1 or q.qty > 20) then
    raise exception 'Invalid quantity'; end if;

  select coalesce(sum(e.eff * q.qty), 0)::int, count(*),
         jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'price', e.eff, 'mrp', m.price, 'qty', q.qty, 'veg', m.veg))
    into v_sub, v_cnt, v_items
    from jsonb_to_recordset(p_items) as q(id uuid, qty int)
    join public.menu_items m on m.id = q.id and m.restaurant_id = p_rest and m.is_active and m.available and public.in_window(m.avail_from, m.avail_to)
    cross join lateral (select round(m.price * (100 - m.discount_percent) / 100.0)::int as eff) e;
  v_lines := jsonb_array_length(p_items);
  if v_items is null or v_cnt <> v_lines then raise exception 'Some dishes are not available right now. Please refresh your cart.'; end if;

  if r.offer_percent > 0 and v_sub >= r.offer_min then
    v_off := floor(v_sub * r.offer_percent / 100.0)::int;
    if r.offer_cap > 0 then v_off := least(v_off, r.offer_cap); end if;
  end if;

  select * into z from public.zones where id = p_zone and is_active;
  if not found then raise exception 'Choose a delivery address in a service area'; end if;
  if v_sub < z.min_order then raise exception 'Minimum order for % is Rs %', z.name, z.min_order; end if;
  v_free := coalesce(z.free_above, public.num_setting('free_delivery_above', 500)::int);
  v_fee := case when v_free > 0 and v_sub >= v_free then 0 else z.delivery_fee end;
  v_base := v_sub - v_off;

  if coalesce(trim(p_coupon), '') <> '' then
    select * into c from public.coupons where upper(code) = upper(trim(p_coupon)) and is_active
       and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now());
    if not found then raise exception 'This coupon is invalid or expired'; end if;
    if c.owner_id is not null and c.owner_id <> p_user then raise exception 'This coupon is not for your account'; end if;
    if c.restaurant_id is not null and c.restaurant_id <> p_rest then raise exception 'This coupon is not valid for this kitchen'; end if;
    if v_base < c.min_order then raise exception 'Add Rs % more to use this coupon', c.min_order - v_base; end if;
    if c.kind = 'first_order' and (exists (select 1 from public.orders where customer_id = p_user and status not in ('cancelled','rejected'))
         or public.welcome_used_by(p_user)) then
      raise exception 'This coupon is only for your first order'; end if;
    if (select count(*) from public.coupon_uses where coupon_id = c.id and user_id = p_user) >= c.per_user_limit then
      raise exception 'You have already used this coupon'; end if;
    if c.usage_limit is not null and (select count(*) from public.coupon_uses where coupon_id = c.id) >= c.usage_limit then
      raise exception 'This coupon has been fully used'; end if;
    v_cpn := floor(v_base * c.percent / 100.0)::int + c.flat;
    if c.max_discount > 0 then v_cpn := least(v_cpn, c.max_discount); end if;
    v_cpn := least(v_cpn, v_base);
  end if;

  v_fee := greatest(v_fee, public._dist_fee(p_rest, p_addr, z.delivery_fee)) * case when v_free > 0 and v_sub >= v_free then 0 else 1 end + public._night_fee();
  v_total := v_base - v_cpn + v_fee;
  v_trust := coalesce(z.trust_after, public.num_setting('trust_after', 3)::int);
  v_lim := coalesce(z.cod_limit, public.num_setting('cod_limit', 500)::int);
  v_adv := coalesce(z.advance_percent, public.num_setting('advance_percent', 25)::int);
  select delivered_count into v_deliv from public.profiles where id = p_user;
  v_trusted := coalesce(v_deliv, 0) >= v_trust;
  v_cod := z.cod_allowed and v_trusted and v_total <= v_lim;
  v_advcod := z.cod_allowed and v_trusted and v_total > v_lim;
  if not z.cod_allowed then v_reason := 'Cash on delivery is not available in ' || z.name;
  elsif not v_trusted then v_reason := 'Cash on delivery unlocks after ' || v_trust || ' delivered orders (you have ' || coalesce(v_deliv,0) || ')'; end if;

  return jsonb_build_object('items', v_items, 'subtotal', v_sub, 'offer_discount', v_off, 'coupon_discount', v_cpn,
    'coupon_code', case when c.id is not null then c.code end, 'delivery_fee', v_fee, 'total', v_total,
    'zone_id', z.id, 'area', z.name, 'extra_eta_min', z.extra_eta_min,
    'pay', jsonb_build_object('upi', true, 'cod', v_cod, 'advance_cod', v_advcod,
        'advance_amount', round(v_total * v_adv / 100.0)::int, 'advance_percent', v_adv, 'cod_limit', v_lim, 'reason', v_reason));
end $$;
create or replace function public.quote_order(p_restaurant uuid, p_items jsonb, p_address uuid, p_coupon text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_zone uuid;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select zone_id into v_zone from public.addresses where id = p_address and user_id = auth.uid();
  if v_zone is null then raise exception 'Choose a delivery address'; end if;
  return public._calc(p_restaurant, p_items, v_zone, p_coupon, auth.uid(), p_address);
end $$;
create or replace function public.place_order(p_restaurant uuid, p_items jsonb, p_address uuid, p_contact text,
                                              p_kitchen_note text, p_rider_message text, p_pay text, p_coupon text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me public.profiles; v_a public.addresses; v_c public.contacts; v_q jsonb; v_pay jsonb; v_total int; v_now int := 0; v_later int := 0;
  v_status text; v_id uuid; v_no text; v_open int; v_rest_name text; v_call text; v_cid uuid;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select * into v_me from public.profiles where id = auth.uid();
  if v_me.blocked then raise exception 'Your account is on hold. Please call us.'; end if;
  if not v_me.profile_done then raise exception 'Please complete your profile first'; end if;
  select * into v_a from public.addresses where id = p_address and user_id = auth.uid();
  if not found then raise exception 'Choose a delivery address'; end if;
  select * into v_c from public.contacts where user_id = auth.uid();
  if p_contact = 'alt' then
    if coalesce(v_c.alt_phone,'') = '' then raise exception 'Add an alternative number first'; end if;
    v_call := v_c.alt_phone;
  else v_call := v_c.phone; end if;

  select count(*) into v_open from public.orders where customer_id = auth.uid() and status in ('awaiting_payment','confirmed','accepted','ready','picked_up');
  if v_open >= 3 then raise exception 'You already have 3 orders running. Please wait for them to finish.'; end if;

  v_q := public._calc(p_restaurant, p_items, v_a.zone_id, p_coupon, auth.uid(), p_address);
  v_pay := v_q->'pay'; v_total := (v_q->>'total')::int;
  if p_pay = 'upi' then v_now := v_total;
  elsif p_pay = 'cod' then
    if not (v_pay->>'cod')::boolean then raise exception '%', coalesce(nullif(v_pay->>'reason',''), 'Cash on delivery is not available for this order'); end if;
    v_later := v_total;
  elsif p_pay = 'advance_cod' then
    if not (v_pay->>'advance_cod')::boolean then raise exception '%', coalesce(nullif(v_pay->>'reason',''), 'Advance + cash is not available for this order'); end if;
    v_now := (v_pay->>'advance_amount')::int; v_later := v_total - v_now;
  else raise exception 'Choose a payment method'; end if;

  v_status := case when v_now > 0 then 'awaiting_payment' else 'confirmed' end;
  v_no := 'YK' || nextval('public.order_seq');
  select name into v_rest_name from public.restaurants where id = p_restaurant;

  insert into public.orders(order_no, customer_id, restaurant_id, status, zone_id, area, rest_name, items, kitchen_note, subtotal, offer_discount,
                            coupon_code, coupon_discount, delivery_fee, total, payment_method, pay_now, pay_later, confirmed_at)
  values (v_no, auth.uid(), p_restaurant, v_status, (v_q->>'zone_id')::uuid, v_q->>'area', v_rest_name, v_q->'items', left(coalesce(p_kitchen_note,''),200),
          (v_q->>'subtotal')::int, (v_q->>'offer_discount')::int, v_q->>'coupon_code', (v_q->>'coupon_discount')::int, (v_q->>'delivery_fee')::int,
          v_total, p_pay, v_now, v_later, case when v_status = 'confirmed' then now() end)
  returning id into v_id;

  insert into public.order_contacts(order_id, customer_name, phone, alt_phone, call_phone, address, landmark, lat, lng, maps_url, rider_message)
  values (v_id, v_me.name, v_c.phone, v_c.alt_phone, v_call, v_a.line, v_a.landmark, v_a.lat, v_a.lng, v_a.maps_url, left(coalesce(p_rider_message,''),200));
  if v_q->>'coupon_code' is not null then
    select id into v_cid from public.coupons where upper(code) = upper(v_q->>'coupon_code');
    insert into public.coupon_uses(coupon_id, user_id, order_id) values (v_cid, auth.uid(), v_id);
  end if;
  insert into public.order_secrets(order_id, otp) values (v_id, lpad((floor(random()*10000))::int::text, 4, '0'));
  insert into public.order_events(order_id, status, by_user) values (v_id, 'placed', auth.uid());
  insert into public.order_events(order_id, status, by_user) values (v_id, v_status, auth.uid());
  return v_id;
end $$;
grant execute on function public.kitchen_set_rush(uuid, int), public.admin_set_kitchen_pin(uuid, double precision, double precision), public.quote_order(uuid, jsonb, uuid, text),
  public.place_order(uuid, jsonb, uuid, text, text, text, text, text) to authenticated;
revoke execute on function public._calc(uuid, jsonb, uuid, text, uuid, uuid), public._dist_fee(uuid, uuid, int), public._night_fee() from public, anon, authenticated;

-- approving kitchen papers also copies the kitchen pin to that person's kitchens that have no pin yet (used for distance fees)
create or replace function public.admin_review_kitchen_kyc(p_user uuid, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.kitchen_kyc;
begin
  perform public.require_perm('kyc');
  select * into k from public.kitchen_kyc where user_id = p_user and status = 'submitted';
  if not found then raise exception 'No papers waiting for this person'; end if;
  update public.kitchen_kyc set status = case when p_ok then 'approved' else 'rejected' end, admin_note = left(coalesce(p_note,''),300), reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
  update public.profiles set kitchen_status = case when p_ok then 'approved' else 'rejected' end where id = p_user;
  if p_ok then update public.restaurants set lat = k.lat, lng = k.lng where lat is null and id in (select restaurant_id from public.kitchen_staff where user_id = p_user); end if;
  perform public.audit(case when p_ok then 'kitchen_kyc_approved' else 'kitchen_kyc_rejected' end, p_user::text, jsonb_build_object('note', p_note));
end $$;
grant execute on function public.admin_review_kitchen_kyc(uuid, boolean, text) to authenticated;

-- ======== 07_v107_ops.sql ========
-- =====================================================================
-- Your Kitchen V1.07 - PHASE 4 (running it). Run AFTER 06_v107_business.sql. Safe to run again.
-- Adds: notification inbox for customers, announcement banner, health check for admin, full backup export.
-- =====================================================================
create table if not exists public.notifications (
  id bigserial primary key, user_id uuid not null references public.profiles(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade, title text not null, body text not null default '',
  read boolean not null default false, created_at timestamptz not null default now()
);
create index if not exists notifications_user on public.notifications(user_id, id desc);
create table if not exists public.announcements (id serial primary key, body text not null, ends_at timestamptz, active boolean not null default true, created_at timestamptz not null default now());
alter table public.notifications enable row level security; alter table public.announcements enable row level security;
drop policy if exists notif_read on public.notifications; create policy notif_read on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists ann_read on public.announcements; create policy ann_read on public.announcements for select to authenticated using (active and (ends_at is null or ends_at > now()));
do $$ begin begin alter publication supabase_realtime add table public.notifications; exception when others then null; end; end $$;

-- every important order step leaves a message in the customer's inbox
create or replace function public._order_notify() returns trigger language plpgsql security definer set search_path = public as $$
declare v_c uuid; v_no text; v_t text;
begin
  v_t := case new.status when 'accepted' then 'The kitchen accepted your order' when 'ready' then 'Your food is ready' when 'picked_up' then 'Your order is on the way'
         when 'delivered' then 'Delivered. Enjoy your meal!' when 'rejected' then 'The kitchen could not take your order' when 'cancelled' then 'Your order was cancelled' else null end;
  if v_t is null then return new; end if;
  select customer_id, order_no into v_c, v_no from public.orders where id = new.order_id;
  if v_c is not null then insert into public.notifications(user_id, order_id, title, body) values (v_c, new.order_id, v_t, 'Order ' || v_no || coalesce(' - ' || nullif(new.note, ''), '')); end if;
  delete from public.notifications where user_id = v_c and id not in (select id from public.notifications where user_id = v_c order by id desc limit 40);
  return new;
end $$;
drop trigger if exists order_notify on public.order_events;
create trigger order_notify after insert on public.order_events for each row execute function public._order_notify();

create or replace function public.mark_notifications_read() returns void language sql security definer set search_path = public as $$
  update public.notifications set read = true where user_id = auth.uid() and not read $$;

create or replace function public.admin_set_announcement(p_body text, p_hours int) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('settings');
  update public.announcements set active = false where active;
  if length(trim(coalesce(p_body, ''))) > 0 then
    insert into public.announcements(body, ends_at) values (left(trim(p_body), 200), case when coalesce(p_hours, 0) > 0 then now() + make_interval(hours => p_hours) end);
  end if;
  perform public.audit('announcement', left(coalesce(p_body, ''), 60), '{}'::jsonb);
end $$;

-- health check: what needs attention right now
create or replace function public.admin_health() returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ph numeric := 0;
begin
  perform public.require_perm('reports');
  begin select coalesce(round(sum((metadata->>'size')::numeric) / 1048576.0, 1), 0) into v_ph from storage.objects; exception when others then v_ph := 0; end;
  return jsonb_build_object(
    'db_mb', round(pg_database_size(current_database()) / 1048576.0, 1),
    'orders_24h', (select count(*) from public.orders where created_at > now() - interval '24 hours'),
    'stuck_payment', (select count(*) from public.orders where status = 'awaiting_payment' and created_at < now() - interval '30 minutes'),
    'not_accepted', (select count(*) from public.orders where status = 'confirmed' and confirmed_at < now() - interval '10 minutes'),
    'no_rider', (select count(*) from public.orders where status = 'ready' and rider_id is null and ready_at < now() - interval '5 minutes'),
    'riders_online', (select count(*) from public.profiles where role = 'rider' and rider_status = 'approved' and rider_available),
    'rider_papers', (select count(*) from public.rider_kyc where status = 'submitted'),
    'kitchen_papers', (select count(*) from public.kitchen_kyc where status = 'submitted'),
    'open_complaints', (select count(*) from public.complaints where status = 'open'),
    'pin_tickets', (select count(*) from public.pin_tickets where status = 'pending'),
    'cash_unsettled', coalesce((select sum(cod_collected) from public.orders where status = 'delivered' and not cash_settled), 0),
    'cash_old', coalesce((select sum(cod_collected) from public.orders where status = 'delivered' and not cash_settled and delivered_at < now() - interval '2 days'), 0),
    'users', (select count(*) from public.profiles),
    'photos_mb', v_ph,
    'email_mode', coalesce((select value from public.private_settings where key = 'email_mode'), 'off'));
end $$;

-- full backup for the main admin (download from Admin > Health). Personal phone numbers and papers are NOT included.
create or replace function public.admin_backup() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  return jsonb_build_object('made_at', now(), 'version', '1.07',
    'settings', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.settings x),
    'zones', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.zones x),
    'categories', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.categories x),
    'restaurants', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.restaurants x),
    'menu_items', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.menu_items x),
    'coupons', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.coupons x),
    'kitchen_staff', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.kitchen_staff x),
    'orders', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select * from public.orders order by created_at desc limit 5000) x),
    'kitchen_payouts', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.kitchen_payouts x),
    'profiles', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role, 'blocked', blocked, 'created_at', created_at)), '[]') from public.profiles));
end $$;

grant execute on function public.mark_notifications_read(), public.admin_set_announcement(text, int), public.admin_health(), public.admin_backup() to authenticated;
revoke execute on function public._order_notify() from public, anon, authenticated;

-- ======== 08_v107_finish.sql ========
-- =====================================================================
-- Your Kitchen V1.07 - PART 5 (finishing). Run AFTER 07_v107_ops.sql. Safe to run again.
-- Adds: scheduled orders, cloud kitchens (cooks own dishes, split payouts), rider cash settlement with mismatch,
--       service radius, zone centres, rider earnings/silent-rider alert, cleanup of old papers/photos/events.
-- =====================================================================
alter table public.orders add column if not exists scheduled_for timestamptz;
alter table public.restaurants add column if not exists preorder_cutoff_min int not null default 60 check (preorder_cutoff_min between 0 and 600);
alter table public.restaurants drop constraint if exists restaurants_kind_check;
alter table public.restaurants add constraint restaurants_kind_check check (kind in ('kitchen','restaurant','shop','cloud'));
alter table public.menu_items add column if not exists maker_id uuid references public.profiles(id) on delete set null;
alter table public.kitchen_staff add column if not exists cook boolean not null default false;
alter table public.zones add column if not exists center_lat double precision;
alter table public.zones add column if not exists center_lng double precision;
alter table public.zones add column if not exists radius_km numeric;

insert into public.settings(key, value) values
  ('service_radius_km', '12'), ('rider_pay_per_delivery', '25'), ('rider_sched_free_min', '60'), ('silent_rider_min', '10'), ('archive_days', '180'),
  ('slot_lunch', '"12:30"'), ('slot_evening', '"17:30"'), ('slot_dinner', '"20:30"')
on conflict (key) do nothing;

create table if not exists public.order_makers (order_id uuid not null references public.orders(id) on delete cascade, maker_id uuid not null references public.profiles(id), ready boolean not null default false, primary key (order_id, maker_id));
create table if not exists public.cash_settlements (id uuid primary key default gen_random_uuid(), rider_id uuid not null references public.profiles(id), expected int not null, received int not null, diff int not null, by_user uuid, at timestamptz not null default now());
alter table public.order_makers enable row level security; alter table public.cash_settlements enable row level security;
drop policy if exists om_read on public.order_makers;
create policy om_read on public.order_makers for select to authenticated using (maker_id = auth.uid() or public.has_perm('orders') or exists (select 1 from public.orders o where o.id = order_id and o.restaurant_id in (select public.my_restaurants())));
drop policy if exists cs_read on public.cash_settlements;
create policy cs_read on public.cash_settlements for select to authenticated using (public.has_perm('payments') or rider_id = auth.uid());

-- window check at a given time (null = now)
create or replace function public.in_window(f time, t time, at_t time) returns boolean language sql stable as $$
  select case when f is null or t is null then true
              when at_t is null then public.in_window(f, t)
              when f <= t then at_t between f and t
              else (at_t >= f or at_t <= t) end $$;

create or replace function public._dist_km(p_rest uuid, p_addr uuid) returns numeric language sql stable security definer set search_path = public as $$
  select case when r.lat is null or a.lat is null then null
    else (1.3 * 6371 * 2 * asin(sqrt(power(sin(radians(a.lat - r.lat) / 2), 2) + cos(radians(r.lat)) * cos(radians(a.lat)) * power(sin(radians(a.lng - r.lng) / 2), 2))))::numeric end
  from public.restaurants r, public.addresses a where r.id = p_rest and a.id = p_addr $$;

drop function if exists public.quote_order(uuid, jsonb, uuid, text);
drop function if exists public.place_order(uuid, jsonb, uuid, text, text, text, text, text);
drop function if exists public._calc(uuid, jsonb, uuid, text, uuid, uuid);
create or replace function public._calc(p_rest uuid, p_items jsonb, p_zone uuid, p_coupon text, p_user uuid, p_addr uuid default null, p_when timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r public.restaurants; z public.zones; c public.coupons; v_items jsonb; v_sub int; v_off int := 0; v_cpn int := 0; v_fee int;
  v_total int; v_base int; v_trust int; v_lim int; v_adv int; v_deliv int; v_trusted boolean; v_cod boolean; v_advcod boolean;
  v_reason text := ''; v_free int; v_cnt int; v_lines int;
begin
  select * into r from public.restaurants where id = p_rest;
  if not found or not r.is_active then raise exception 'Kitchen not found'; end if;
  if p_when is null then
    if not public.rest_is_open(r) then raise exception 'This kitchen is closed right now'; end if;
  else
    if not r.is_active then raise exception 'Kitchen not found'; end if;
    if p_when < now() + make_interval(mins => r.preorder_cutoff_min) then raise exception 'This kitchen needs % minutes notice for a scheduled order', r.preorder_cutoff_min; end if;
    if p_when > now() + interval '2 days' then raise exception 'You can schedule up to 2 days ahead'; end if;
    if r.opens_at is not null and r.closes_at is not null and not public.in_window(r.opens_at, r.closes_at, (p_when at time zone 'Asia/Kolkata')::time) then raise exception 'The kitchen is closed at that time'; end if;
  end if;
  if p_addr is not null and public._dist_km(p_rest, p_addr) > public.num_setting('service_radius_km', 12) and public.num_setting('service_radius_km', 12) > 0 then
    raise exception 'This address is too far from this kitchen for delivery'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Cart is empty'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as q(id uuid, qty int) where q.qty is null or q.qty < 1 or q.qty > 20) then
    raise exception 'Invalid quantity'; end if;

  select coalesce(sum(e.eff * q.qty), 0)::int, count(*),
         jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'price', e.eff, 'mrp', m.price, 'qty', q.qty, 'veg', m.veg, 'maker', m.maker_id))
    into v_sub, v_cnt, v_items
    from jsonb_to_recordset(p_items) as q(id uuid, qty int)
    join public.menu_items m on m.id = q.id and m.restaurant_id = p_rest and m.is_active and m.available and public.in_window(m.avail_from, m.avail_to, case when p_when is null then null else (p_when at time zone 'Asia/Kolkata')::time end)
    cross join lateral (select round(m.price * (100 - m.discount_percent) / 100.0)::int as eff) e;
  v_lines := jsonb_array_length(p_items);
  if v_items is null or v_cnt <> v_lines then raise exception 'Some dishes are not available right now. Please refresh your cart.'; end if;

  if r.offer_percent > 0 and v_sub >= r.offer_min then
    v_off := floor(v_sub * r.offer_percent / 100.0)::int;
    if r.offer_cap > 0 then v_off := least(v_off, r.offer_cap); end if;
  end if;

  select * into z from public.zones where id = p_zone and is_active;
  if not found then raise exception 'Choose a delivery address in a service area'; end if;
  if v_sub < z.min_order then raise exception 'Minimum order for % is Rs %', z.name, z.min_order; end if;
  v_free := coalesce(z.free_above, public.num_setting('free_delivery_above', 500)::int);
  v_fee := case when v_free > 0 and v_sub >= v_free then 0 else z.delivery_fee end;
  v_base := v_sub - v_off;

  if coalesce(trim(p_coupon), '') <> '' then
    select * into c from public.coupons where upper(code) = upper(trim(p_coupon)) and is_active
       and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now());
    if not found then raise exception 'This coupon is invalid or expired'; end if;
    if c.owner_id is not null and c.owner_id <> p_user then raise exception 'This coupon is not for your account'; end if;
    if c.restaurant_id is not null and c.restaurant_id <> p_rest then raise exception 'This coupon is not valid for this kitchen'; end if;
    if v_base < c.min_order then raise exception 'Add Rs % more to use this coupon', c.min_order - v_base; end if;
    if c.kind = 'first_order' and (exists (select 1 from public.orders where customer_id = p_user and status not in ('cancelled','rejected'))
         or public.welcome_used_by(p_user)) then
      raise exception 'This coupon is only for your first order'; end if;
    if (select count(*) from public.coupon_uses where coupon_id = c.id and user_id = p_user) >= c.per_user_limit then
      raise exception 'You have already used this coupon'; end if;
    if c.usage_limit is not null and (select count(*) from public.coupon_uses where coupon_id = c.id) >= c.usage_limit then
      raise exception 'This coupon has been fully used'; end if;
    v_cpn := floor(v_base * c.percent / 100.0)::int + c.flat;
    if c.max_discount > 0 then v_cpn := least(v_cpn, c.max_discount); end if;
    v_cpn := least(v_cpn, v_base);
  end if;

  v_fee := greatest(v_fee, public._dist_fee(p_rest, p_addr, z.delivery_fee)) * case when v_free > 0 and v_sub >= v_free then 0 else 1 end + public._night_fee();
  v_total := v_base - v_cpn + v_fee;
  v_trust := coalesce(z.trust_after, public.num_setting('trust_after', 3)::int);
  v_lim := coalesce(z.cod_limit, public.num_setting('cod_limit', 500)::int);
  v_adv := coalesce(z.advance_percent, public.num_setting('advance_percent', 25)::int);
  select delivered_count into v_deliv from public.profiles where id = p_user;
  v_trusted := coalesce(v_deliv, 0) >= v_trust;
  v_cod := z.cod_allowed and v_trusted and v_total <= v_lim;
  v_advcod := z.cod_allowed and v_trusted and v_total > v_lim;
  if not z.cod_allowed then v_reason := 'Cash on delivery is not available in ' || z.name;
  elsif not v_trusted then v_reason := 'Cash on delivery unlocks after ' || v_trust || ' delivered orders (you have ' || coalesce(v_deliv,0) || ')'; end if;

  return jsonb_build_object('items', v_items, 'subtotal', v_sub, 'offer_discount', v_off, 'coupon_discount', v_cpn,
    'coupon_code', case when c.id is not null then c.code end, 'delivery_fee', v_fee, 'total', v_total,
    'zone_id', z.id, 'area', z.name, 'extra_eta_min', z.extra_eta_min,
    'pay', jsonb_build_object('upi', true, 'cod', v_cod, 'advance_cod', v_advcod,
        'advance_amount', round(v_total * v_adv / 100.0)::int, 'advance_percent', v_adv, 'cod_limit', v_lim, 'reason', v_reason));
end $$;
create or replace function public.quote_order(p_restaurant uuid, p_items jsonb, p_address uuid, p_coupon text default null, p_when timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_zone uuid;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select zone_id into v_zone from public.addresses where id = p_address and user_id = auth.uid();
  if v_zone is null then raise exception 'Choose a delivery address'; end if;
  return public._calc(p_restaurant, p_items, v_zone, p_coupon, auth.uid(), p_address, p_when);
end $$;
create or replace function public.place_order(p_restaurant uuid, p_items jsonb, p_address uuid, p_contact text,
                                              p_kitchen_note text, p_rider_message text, p_pay text, p_coupon text default null, p_when timestamptz default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me public.profiles; v_a public.addresses; v_c public.contacts; v_q jsonb; v_pay jsonb; v_total int; v_now int := 0; v_later int := 0;
  v_status text; v_id uuid; v_no text; v_open int; v_rest_name text; v_call text; v_cid uuid;
begin
  if auth.uid() is null then raise exception 'Please log in'; end if;
  select * into v_me from public.profiles where id = auth.uid();
  if v_me.blocked then raise exception 'Your account is on hold. Please call us.'; end if;
  if not v_me.profile_done then raise exception 'Please complete your profile first'; end if;
  select * into v_a from public.addresses where id = p_address and user_id = auth.uid();
  if not found then raise exception 'Choose a delivery address'; end if;
  select * into v_c from public.contacts where user_id = auth.uid();
  if p_contact = 'alt' then
    if coalesce(v_c.alt_phone,'') = '' then raise exception 'Add an alternative number first'; end if;
    v_call := v_c.alt_phone;
  else v_call := v_c.phone; end if;

  select count(*) into v_open from public.orders where customer_id = auth.uid() and status in ('awaiting_payment','confirmed','accepted','ready','picked_up');
  if v_open >= 3 then raise exception 'You already have 3 orders running. Please wait for them to finish.'; end if;

  v_q := public._calc(p_restaurant, p_items, v_a.zone_id, p_coupon, auth.uid(), p_address, p_when);
  v_pay := v_q->'pay'; v_total := (v_q->>'total')::int;
  if p_pay = 'upi' then v_now := v_total;
  elsif p_pay = 'cod' then
    if not (v_pay->>'cod')::boolean then raise exception '%', coalesce(nullif(v_pay->>'reason',''), 'Cash on delivery is not available for this order'); end if;
    v_later := v_total;
  elsif p_pay = 'advance_cod' then
    if not (v_pay->>'advance_cod')::boolean then raise exception '%', coalesce(nullif(v_pay->>'reason',''), 'Advance + cash is not available for this order'); end if;
    v_now := (v_pay->>'advance_amount')::int; v_later := v_total - v_now;
  else raise exception 'Choose a payment method'; end if;

  v_status := case when v_now > 0 then 'awaiting_payment' else 'confirmed' end;
  v_no := 'YK' || nextval('public.order_seq');
  select name into v_rest_name from public.restaurants where id = p_restaurant;

  insert into public.orders(order_no, customer_id, restaurant_id, status, zone_id, area, rest_name, items, kitchen_note, subtotal, offer_discount,
                            coupon_code, coupon_discount, delivery_fee, total, payment_method, pay_now, pay_later, confirmed_at, scheduled_for)
  values (v_no, auth.uid(), p_restaurant, v_status, (v_q->>'zone_id')::uuid, v_q->>'area', v_rest_name, v_q->'items', left(coalesce(p_kitchen_note,''),200),
          (v_q->>'subtotal')::int, (v_q->>'offer_discount')::int, v_q->>'coupon_code', (v_q->>'coupon_discount')::int, (v_q->>'delivery_fee')::int,
          v_total, p_pay, v_now, v_later, case when v_status = 'confirmed' then now() end, p_when)
  returning id into v_id;

  insert into public.order_contacts(order_id, customer_name, phone, alt_phone, call_phone, address, landmark, lat, lng, maps_url, rider_message)
  values (v_id, v_me.name, v_c.phone, v_c.alt_phone, v_call, v_a.line, v_a.landmark, v_a.lat, v_a.lng, v_a.maps_url, left(coalesce(p_rider_message,''),200));
  if v_q->>'coupon_code' is not null then
    select id into v_cid from public.coupons where upper(code) = upper(v_q->>'coupon_code');
    insert into public.coupon_uses(coupon_id, user_id, order_id) values (v_cid, auth.uid(), v_id);
  end if;
  insert into public.order_secrets(order_id, otp) values (v_id, lpad((floor(random()*10000))::int::text, 4, '0'));
  insert into public.order_events(order_id, status, by_user) values (v_id, 'placed', auth.uid());
  insert into public.order_events(order_id, status, by_user) values (v_id, v_status, auth.uid());
  return v_id;
end $$;

-- ---------- kitchen accept: scheduled orders are promised for their slot; cloud kitchens get one ticket per cook ----------
create or replace function public.kitchen_accept(p_order uuid, p_minutes int) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_k text;
begin
  perform public.require_role('kitchen');
  if not public.kitchen_ok() then raise exception 'Your kitchen papers are not approved yet. Send them in the Papers tab'; end if;
  select * into v_o from public.orders where id = p_order and restaurant_id in (select public.my_restaurants()) for update;
  if not found or v_o.status <> 'confirmed' then raise exception 'Order is not waiting for acceptance'; end if;
  p_minutes := least(greatest(coalesce(p_minutes, 20), 5), 120);
  update public.orders set accepted_at = now(), promised_at = coalesce(v_o.scheduled_for, now() + make_interval(mins => p_minutes)) where id = p_order;
  update public.order_secrets set pickup_code = lpad((floor(random() * 10000))::int::text, 4, '0'), pickup_attempts = 0 where order_id = p_order;
  select kind into v_k from public.restaurants where id = v_o.restaurant_id;
  if v_k = 'cloud' then
    insert into public.order_makers(order_id, maker_id) select distinct p_order, (e->>'maker')::uuid from jsonb_array_elements(v_o.items) e where nullif(e->>'maker','') is not null on conflict do nothing;
  end if;
  perform public.set_status(p_order, 'accepted', case when v_o.scheduled_for is not null then 'scheduled' else p_minutes || ' min' end);
end $$;

create or replace function public.kitchen_ready(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_cook boolean; v_left int; v_orphan boolean;
begin
  perform public.require_role('kitchen');
  select * into v_o from public.orders where id = p_order and restaurant_id in (select public.my_restaurants()) for update;
  if not found or v_o.status <> 'accepted' then raise exception 'Order is not being cooked'; end if;
  select coalesce(bool_or(s.cook), false) into v_cook from public.kitchen_staff s where s.user_id = auth.uid() and s.restaurant_id = v_o.restaurant_id;
  if v_cook then
    update public.order_makers set ready = true where order_id = p_order and maker_id = auth.uid();
    select count(*) into v_left from public.order_makers where order_id = p_order and not ready;
    select exists (select 1 from jsonb_array_elements(v_o.items) e where nullif(e->>'maker','') is null) into v_orphan;
    if v_left > 0 or v_orphan then return; end if;      -- still waiting for other cooks (or the storefront's own items)
  end if;
  update public.orders set ready_at = now() where id = p_order;
  update public.order_makers set ready = true where order_id = p_order;
  perform public.set_status(p_order, 'ready');
end $$;

-- admin: make a person a member (cook) of a cloud kitchen and tick the dishes they make
create or replace function public.admin_set_cloud_member(p_user uuid, p_rest uuid, p_items uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('promote');
  if not exists (select 1 from public.restaurants where id = p_rest and kind = 'cloud') then raise exception 'Choose a cloud kitchen'; end if;
  if coalesce(array_length(p_items, 1), 0) = 0 then raise exception 'Tick at least one dish this person makes'; end if;
  update public.profiles set role = 'kitchen', rider_status = 'none', rider_available = false, perms = '{}' where id = p_user and role not in ('admin','semi_admin');
  if not found then raise exception 'This person cannot be a cook'; end if;
  insert into public.kitchen_staff(user_id, restaurant_id, cook) values (p_user, p_rest, true) on conflict (user_id, restaurant_id) do update set cook = true;
  update public.menu_items set maker_id = null where restaurant_id = p_rest and maker_id = p_user;
  update public.menu_items set maker_id = p_user where restaurant_id = p_rest and id = any(p_items);
  perform public.audit('cloud_member', p_user::text, jsonb_build_object('rest', p_rest, 'items', p_items));
end $$;

-- admin: what each cook earned (split by their own items; commission taken in the same percent)
create or replace function public.admin_maker_report(p_rest uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_pct numeric := coalesce((select commission_percent from public.restaurant_private where restaurant_id = p_rest), 0);
begin
  perform public.require_perm('payouts');
  return coalesce((select jsonb_agg(x) from (
    select coalesce(nullif(e->>'maker',''), 'storefront') as maker,
           sum((e->>'price')::int * (e->>'qty')::int) as food,
           round(sum((e->>'price')::int * (e->>'qty')::int) * (100 - v_pct) / 100.0)::int as payable,
           count(distinct o.id) as orders
      from public.orders o, jsonb_array_elements(o.items) e
     where o.restaurant_id = p_rest and o.status = 'delivered' and not o.kitchen_settled group by 1) x), '[]'::jsonb);
end $$;

-- ---------- rider cash settlement with mismatch ----------
drop function if exists public.admin_settle_cash(uuid);
create or replace function public.admin_settle_cash(p_rider uuid, p_received int default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_sum int; v_got int;
begin
  perform public.require_perm('payments');
  select coalesce(sum(cod_collected), 0) into v_sum from public.orders where rider_id = p_rider and status = 'delivered' and not cash_settled;
  v_got := coalesce(p_received, v_sum);
  if v_got < 0 then raise exception 'Enter the cash you received'; end if;
  update public.orders set cash_settled = true where rider_id = p_rider and status = 'delivered' and not cash_settled;
  insert into public.cash_settlements(rider_id, expected, received, diff, by_user) values (p_rider, v_sum, v_got, v_got - v_sum, auth.uid());
  perform public.audit(case when v_got <> v_sum then 'cash_mismatch' else 'cash_settled' end, p_rider::text, jsonb_build_object('expected', v_sum, 'received', v_got));
  return v_sum;
end $$;

-- ---------- rider gives back an order: scheduled orders are free to give back well in advance ----------
create or replace function public.rider_release_order(p_order uuid, p_reason text) returns int
language plpgsql security definer set search_path = public as $$
declare v_o public.orders; v_fine int := coalesce((select value::text::numeric from public.settings where key = 'rider_cancel_fine'), 0)::int; v_free boolean;
begin
  perform public.require_role('rider');
  select * into v_o from public.orders where id = p_order and rider_id = auth.uid() for update;
  if not found or v_o.status not in ('accepted','ready') then raise exception 'You can only give back an order that is not picked up yet. Call support if you have the food'; end if;
  v_free := v_o.scheduled_for is not null and v_o.scheduled_for > now() + make_interval(mins => public.num_setting('rider_sched_free_min', 60)::int);
  if not v_free then
    insert into public.rider_penalties(rider_id, order_id, fine, reason) values (auth.uid(), p_order, v_fine, left(coalesce(p_reason,''),200));
    update public.profiles set penalty_points = penalty_points + 1 where id = auth.uid();
  else v_fine := 0; end if;
  update public.orders set rider_id = null where id = p_order;
  insert into public.order_events(order_id, status, note, by_user) values (p_order, 'rider_released', left(coalesce(p_reason,''),200), auth.uid());
  if not v_free then perform public.recalc_ratings(null, auth.uid()); end if;
  return v_fine;
end $$;

-- ---------- cleanup ----------
create or replace function public.admin_cleanup_plan() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  return jsonb_build_object(
    'kyc', coalesce((select jsonb_agg(p) from (
        select aadhaar_path as p from public.rider_kyc k where aadhaar_path <> '' and (status = 'rejected' and reviewed_at < now() - interval '30 days' or not exists (select 1 from public.profiles x where x.id = k.user_id and x.role = 'rider' and x.deleted_at is null))
        union all select selfie_path from public.rider_kyc k where selfie_path is not null and (status = 'rejected' and reviewed_at < now() - interval '30 days' or not exists (select 1 from public.profiles x where x.id = k.user_id and x.role = 'rider' and x.deleted_at is null))
        union all select id_path from public.kitchen_kyc k where status = 'rejected' and reviewed_at < now() - interval '30 days' or not exists (select 1 from public.profiles x where x.id = k.user_id and x.role = 'kitchen' and x.deleted_at is null)
        union all select selfie_path from public.kitchen_kyc k where status = 'rejected' and reviewed_at < now() - interval '30 days' or not exists (select 1 from public.profiles x where x.id = k.user_id and x.role = 'kitchen' and x.deleted_at is null)) z), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(photo_path) from public.complaints where photo_path is not null and created_at < now() - interval '90 days'), '[]'::jsonb));
end $$;
create or replace function public.admin_cleanup_apply() returns jsonb language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int;
begin
  perform public.require_admin();
  delete from public.rider_kyc k where (status = 'rejected' and reviewed_at < now() - interval '30 days') or not exists (select 1 from public.profiles x where x.id = k.user_id and x.role = 'rider' and x.deleted_at is null);
  get diagnostics a = row_count;
  delete from public.kitchen_kyc k where (status = 'rejected' and reviewed_at < now() - interval '30 days') or not exists (select 1 from public.profiles x where x.id = k.user_id and x.role = 'kitchen' and x.deleted_at is null);
  get diagnostics b = row_count;
  update public.complaints set photo_path = null where photo_path is not null and created_at < now() - interval '90 days';
  get diagnostics c = row_count;
  delete from public.order_events e using public.orders o where o.id = e.order_id and o.status in ('delivered','cancelled','rejected','refused_at_door') and e.at < now() - make_interval(days => public.num_setting('archive_days', 180)::int);
  get diagnostics d = row_count;
  perform public.audit('cleanup', 'data', jsonb_build_object('rider_kyc', a, 'kitchen_kyc', b, 'photos', c, 'events', d));
  return jsonb_build_object('rider_kyc', a, 'kitchen_kyc', b, 'photos', c, 'events', d);
end $$;

-- ---------- health: add cash mismatches and silent riders ----------
create or replace function public.admin_health2() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('reports');
  return public.admin_health() || jsonb_build_object(
    'cash_mismatch_7d', (select count(*) from public.cash_settlements where diff <> 0 and at > now() - interval '7 days'),
    'cash_short_7d', coalesce((select sum(diff) from public.cash_settlements where diff < 0 and at > now() - interval '7 days'), 0),
    'silent_riders', (select count(*) from public.orders o where o.status = 'picked_up' and o.picked_up_at < now() - make_interval(mins => public.num_setting('silent_rider_min', 10)::int)
        and coalesce((select l.at from public.rider_locations l where l.rider_id = o.rider_id), 'epoch'::timestamptz) < now() - make_interval(mins => public.num_setting('silent_rider_min', 10)::int)),
    'scheduled_today', (select count(*) from public.orders where scheduled_for is not null and status not in ('delivered','cancelled','rejected','refused_at_door') and (scheduled_for at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date));
end $$;

grant execute on function public.quote_order(uuid, jsonb, uuid, text, timestamptz), public.place_order(uuid, jsonb, uuid, text, text, text, text, text, timestamptz),
  public.kitchen_accept(uuid, int), public.kitchen_ready(uuid), public.admin_set_cloud_member(uuid, uuid, uuid[]), public.admin_maker_report(uuid),
  public.admin_settle_cash(uuid, int), public.rider_release_order(uuid, text), public.admin_cleanup_plan(), public.admin_cleanup_apply(), public.admin_health2() to authenticated;
revoke execute on function public._calc(uuid, jsonb, uuid, text, uuid, uuid, timestamptz), public._dist_km(uuid, uuid) from public, anon, authenticated;
-- =====================================================================
-- Your Kitchen V1.07 - MAINTENANCE MODE. Run AFTER 08_v107_finish.sql. Safe to run again.
-- Admin can switch maintenance on or off for customers, kitchens and riders separately.
-- While it is on for a group, those people see the maintenance page and cannot place / accept / claim orders.
-- =====================================================================
insert into public.settings(key, value) values
  ('maint_customer', 'false'), ('maint_kitchen', 'false'), ('maint_rider', 'false'),
  ('maint_message', to_jsonb('We are improving Your Kitchen. Please come back soon.'::text))
on conflict (key) do nothing;

create or replace function public._maint_on(p_group text) returns boolean language sql stable security definer set search_path = public as $$
  select trim('"' from coalesce((select value::text from public.settings where key = 'maint_' || p_group), 'false')) = 'true' $$;

-- anyone (even before login) may ask whether maintenance is on
create or replace function public.maintenance_status() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('customer', public._maint_on('customer'), 'kitchen', public._maint_on('kitchen'), 'rider', public._maint_on('rider'),
    'message', trim('"' from coalesce((select value::text from public.settings where key = 'maint_message'), ''))) $$;

create or replace function public.admin_set_maintenance(p_group text, p_on boolean, p_message text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('settings');
  if p_group not in ('customer','kitchen','rider') then raise exception 'Unknown group'; end if;
  update public.settings set value = to_jsonb(coalesce(p_on, false)) where key = 'maint_' || p_group;
  if p_message is not null then update public.settings set value = to_jsonb(left(trim(p_message), 200)) where key = 'maint_message'; end if;
  perform public.audit('maintenance_' || case when p_on then 'on' else 'off' end, p_group, jsonb_build_object('message', p_message));
end $$;

-- the guard: new orders (customers), accepting (kitchens) and claiming (riders) stop while maintenance is on. Admins are never blocked.
create or replace function public._maint_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text := public.me_role();
begin
  if v_role is null or v_role in ('admin','semi_admin') then return new; end if;
  if tg_op = 'INSERT' then
    if public._maint_on('customer') then raise exception 'Your Kitchen is under maintenance. Please try again later.'; end if;
  elsif v_role = 'kitchen' and old.accepted_at is null and new.accepted_at is not null and public._maint_on('kitchen') then
    raise exception 'Your Kitchen is under maintenance for kitchens. Please try again later.';
  elsif v_role = 'rider' and old.rider_id is null and new.rider_id is not null and public._maint_on('rider') then
    raise exception 'Your Kitchen is under maintenance for riders. Please try again later.';
  end if;
  return new;
end $$;
drop trigger if exists maint_guard on public.orders;
create trigger maint_guard before insert or update on public.orders for each row execute function public._maint_guard();

grant execute on function public.maintenance_status() to anon, authenticated;
grant execute on function public.admin_set_maintenance(text, boolean, text) to authenticated;
revoke execute on function public._maint_on(text), public._maint_guard() from public, anon, authenticated;

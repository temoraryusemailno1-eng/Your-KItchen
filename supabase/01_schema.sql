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

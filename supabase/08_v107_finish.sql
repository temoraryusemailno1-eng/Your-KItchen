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

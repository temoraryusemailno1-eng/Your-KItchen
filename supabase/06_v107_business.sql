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

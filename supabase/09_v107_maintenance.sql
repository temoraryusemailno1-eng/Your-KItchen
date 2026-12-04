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

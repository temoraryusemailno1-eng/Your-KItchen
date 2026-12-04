-- =====================================================================
--  YOUR KITCHEN  -  00_reset_v1.sql
--  ⚠️  Run this ONCE, only if you already installed Version 1.
--  It DELETES all V1 test data (orders, menus, profiles AND the test login accounts)
--  so the V2 database can be installed cleanly. After it, run 01_schema.sql, then 02_seed.sql.
--  Do NOT run this after you have real customers.
-- =====================================================================
drop trigger if exists on_auth_user_created on auth.users;

do $$
declare r record;
begin
  for r in select p.oid::regprocedure as f
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f'
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute 'drop function if exists ' || r.f || ' cascade';
  end loop;
end $$;

drop table if exists
  public.audit_log, public.rider_locations, public.kitchen_payouts, public.coupon_uses, public.coupons,
  public.change_requests, public.complaints, public.reviews, public.order_events, public.order_secrets,
  public.order_contacts, public.orders, public.rider_kyc, public.menu_items, public.kitchen_staff,
  public.addresses, public.contacts, public.profiles, public.restaurant_private, public.restaurants,
  public.categories, public.zones, public.private_settings, public.settings cascade;
drop sequence if exists public.order_seq;

delete from auth.users;   -- old test logins (V2 uses phone OTP)

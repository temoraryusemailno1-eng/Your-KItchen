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

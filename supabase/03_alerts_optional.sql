-- =====================================================================
--  YOUR KITCHEN V2  -  03_alerts_optional.sql   (OPTIONAL: Telegram alerts)
--  Gives you:  • each kitchen gets "New order" in its OWN Telegram group (no customer details)
--              • you get payment-to-verify, refused-at-door, delivered alerts
--              • you get "kitchen has not accepted in N minutes" alerts
--  1. Telegram -> @BotFather -> /newbot -> copy the TOKEN.
--  2. Create a group per kitchen (and one for you), add the bot, send a message, open
--       https://api.telegram.org/bot<TOKEN>/getUpdates   and copy each  "chat":{"id": -100...}
--  3. Paste the token + YOUR chat id below, run this file.
--  4. Put each kitchen's chat id in  Admin app -> Kitchens -> (kitchen) -> Telegram chat id.
--  The token lives in a private table; the browser can never read it.
-- =====================================================================
create extension if not exists pg_net with schema extensions;

insert into public.private_settings(key, value) values
  ('telegram_token',      'PASTE_BOT_TOKEN_HERE'),
  ('telegram_admin_chat', 'PASTE_YOUR_CHAT_ID_HERE')
on conflict (key) do update set value = excluded.value;

create or replace function public.tg_send(p_chat text, p_text text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_t text;
begin
  select value into v_t from public.private_settings where key = 'telegram_token';
  if v_t is null or v_t like 'PASTE%' or p_chat is null or p_chat = '' or p_chat like 'PASTE%' then return; end if;
  perform net.http_post(url := 'https://api.telegram.org/bot' || v_t || '/sendMessage',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object('chat_id', p_chat, 'text', p_text));
exception when others then null;   -- an alert failure must never block an order
end $$;

create or replace function public.tg_admin(p_text text) returns void
language sql security definer set search_path = public as
$$ select public.tg_send((select value from public.private_settings where key = 'telegram_admin_chat'), p_text) $$;

create or replace function public.tg_order_alert() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_chat text;
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'confirmed' then      -- reached the kitchen (UPI verified, or cash order)
      select telegram_chat_id into v_chat from public.restaurant_private where restaurant_id = new.restaurant_id;
      perform public.tg_send(v_chat, '🔔 New order ' || new.order_no || E'\n' ||
        (select string_agg((i->>'qty') || '× ' || (i->>'name'), E'\n') from jsonb_array_elements(new.items) i) ||
        case when coalesce(new.kitchen_note,'') <> '' then E'\n📝 ' || new.kitchen_note else '' end);
      perform public.tg_admin('🆕 ' || new.order_no || ' · ' || new.rest_name || ' · Rs ' || new.total);
    elsif new.status = 'refused_at_door' then
      perform public.tg_admin('🚫 REFUSED at door ' || new.order_no || ' · Rs ' || new.total);
    elsif new.status = 'delivered' then
      perform public.tg_admin('📦 Delivered ' || new.order_no || ' · cash Rs ' || new.cod_collected);
    end if;
  end if;
  if tg_op = 'UPDATE' and new.payment_status = 'submitted' and old.payment_status is distinct from 'submitted' then
    perform public.tg_admin('💸 Verify payment ' || new.order_no || ' · Rs ' || new.pay_now || ' · UTR ' || new.utr);
  end if;
  return new;
end $$;

drop trigger if exists orders_tg_alert on public.orders;
create trigger orders_tg_alert after insert or update on public.orders for each row execute function public.tg_order_alert();

-- "kitchen has not accepted" alert. Run every minute by pg_cron (below) or by the Admin app when it is open.
create or replace function public.alert_stale_orders() returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0;
begin
  for r in select id, order_no, rest_name from public.orders
            where status = 'confirmed' and not stale_alerted
              and coalesce(confirmed_at, created_at) < now() - make_interval(mins => public.num_setting('kitchen_alert_min', 3)::int)
            for update skip locked
  loop
    update public.orders set stale_alerted = true where id = r.id;
    perform public.tg_admin('⚠️ ' || r.rest_name || ' has not accepted ' || r.order_no || ' for ' || public.num_setting('kitchen_alert_min', 3)::int || ' min');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
grant execute on function public.alert_stale_orders() to authenticated;
revoke all on function public.tg_send(text, text), public.tg_admin(text), public.tg_order_alert() from public, anon, authenticated;

-- OPTIONAL (Database -> Extensions -> turn on pg_cron), then run:
-- select cron.schedule('yk-expire', '* * * * *', $$ select public.expire_unpaid_orders(); select public.alert_stale_orders(); $$);

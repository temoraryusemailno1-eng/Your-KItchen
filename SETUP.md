# Your Kitchen V2.05.10 – Setup guide

Free stack: Supabase (database, login, storage) + any static host (or just `localhost`).

## 1. Database (Supabase → SQL Editor)

**New project:** open `supabase/00_ALL_IN_ONE_new_project.sql`, paste it all, press Run. This is everything (all parts plus sample kitchens and dishes). Done.

**Upgrading from V2:** run, one by one and in this order, `04_v107_foundation.sql`, `05_v107_trust.sql`, `06_v107_business.sql`, `07_v107_ops.sql`, `08_v107_finish.sql`, `09_v107_maintenance.sql`. Do not run 01 or 02.

Optional: `03_alerts_optional.sql` (Telegram alerts; needs a bot token, instructions inside).

## 2. Login by phone OTP
Supabase → Authentication → Providers → **Phone** → enable.
- **Free testing:** in the Phone provider, add *test phone numbers with fixed OTPs* (e.g. 9999999999 = 123456). No SMS needed.
- **Real SMS for customers:** needs an SMS provider (Twilio, MessageBird, Vonage, …). This costs money, and in India SMS must be registered (DLT). Plan this before launch.
- **No SMS at all (prototype):** in `js/config.js` set `AUTH_MODE: "pin"` (phone + PIN; turn off “Confirm email” in Auth settings).

## 3. Connect the app
Edit `js/config.js`: `SUPABASE_URL` and `SUPABASE_ANON_KEY` (Project Settings → API → the **anon public** key, copied as one line).

## 4. Make yourself main admin
Log in once in the app and finish the profile, then in SQL Editor:
```sql
update public.profiles set role='admin'
where id=(select user_id from public.contacts where phone='YOUR10DIGITNUMBER');
```
Reload the app. You get the admin dashboard.

## 5. Run
`npx serve .` or VS Code Live Server (port 5500). Host free later on Netlify / Cloudflare Pages / GitHub Pages (upload the folder).

## 6. First test (10 minutes)
1. Admin → **Kitchens**: open a kitchen, add a dish with a photo (optional).
2. Second phone/test number: sign up as a customer (profile + address), order. Pay by UPI or COD.
3. Admin → **People**: open that user → role **Kitchen** → choose the kitchen(s) (one person can have several).
4. Another user → **Rider**. They accept the agreement and upload Aadhaar + selfie; you approve in **Riders**. Only then they can deliver.
5. Staff who also want to order get a *mode* choice after login.

## 7. Semi-admins
Admin → People → open user → role **Semi-admin**, then **Powers**: tick exactly what they may do (16 switches, plain wording). They can never promote admins/semi-admins. Block/unblock is logged with their name. UPI and private phone/address data are off unless you switch them on.

## 8. Things to know
- Kitchens never see customer phone/address. Only the assigned rider does, and calls the number the customer chose.
- Aadhaar photos are sensitive: they sit in a private bucket, visible only to you and staff with the *kyc* power. Collect only what you need and tell riders why.
- “Kitchen has not accepted in 3 min” shows in Live as *Kitchen slow*; Telegram push needs step 4.
- Hindi toggle, dark mode, keep-screen-awake, live rider map, coupons, birthday coupon, area-wise fees/COD rules, commission and payouts, reports + heatmap are all inside.
- Not built yet: auto-nearest-rider, scheduled orders, referrals, Power BI file.


## 9. V1.07 extras

**Email codes (free).** Gmail verification and "Forgot PIN" by email use Brevo's free plan (300 mails a day). Create a Brevo account, verify a sender address, copy an API key, then in the Supabase SQL Editor run:
```sql
update private_settings set value='brevo' where key='email_mode';
update private_settings set value='YOUR-BREVO-API-KEY' where key='brevo_key';
update private_settings set value='you@gmail.com' where key='email_from';
```
Until `email_mode` is `brevo`, the app skips the email code step (the Gmail is still saved and must be a lowercase `@gmail.com`).

**Forgot PIN.** Needs `AUTH_MODE: "pin"`. Customers reset by an email code, or send a help ticket that you approve in Admin > PIN help (there is an auto-approve switch, off by default).

**Google Maps links.** Pasting a full `google.com/maps` link fills the pin by itself. Short `maps.app.goo.gl` links need the optional function in `supabase/functions/resolve-map` (deploy with the Supabase CLI); without it the customer drags the pin on the map.

**Safety switches** (Admin > Settings, type `true` or `false`): kitchens need approved papers (off by default, so existing kitchens keep working), rider pickup code (on), distance fee (off until kitchens have a map pin; the pin is copied from approved kitchen papers), late-night extra (off), fine for a rider who gives back an order (₹20).

**Delivery areas.** Admin > Offers & areas has Kenjakura town, Near villages and Far villages (off). Switch each on or off there.

**Scheduled orders.** In the cart the customer picks Now, Lunch, Evening, Dinner or a custom time (up to 2 days ahead). Each kitchen sets the notice it needs (Admin > Kitchens, default 60 minutes). Slot times are in Admin > Settings. A rider may give back a scheduled order without a fine until the number of minutes set in Settings before the slot.

**Cloud kitchens.** Create a storefront in Admin > Kitchens with type "cloud". In People, change a user's role to "Cloud kitchen member (cook)", choose the storefront and tick the dishes that person makes. The cook sees only their own dishes and marks them ready; the order becomes ready when every cook is done. Admin > Money > "Cook split" shows what each cook earns. Dishes with no cook belong to the storefront staff.

**Cash settlement.** When you press "I received this cash" you type the amount you counted. Any difference is saved and shown in Money and in the Health warnings.

**Delivery range.** Settings > "Do not deliver beyond" blocks orders too far from a kitchen (needs the kitchen map pin). Each area can have a centre point and radius (Admin > Offers & areas); a customer whose pin is farther away is asked to confirm it.

**Clean up.** Admin > Health > Clean up deletes papers of rejected or former riders and kitchens, complaint photos older than 90 days and old order history. Take a backup first.

**Not in this version:** online payment gateway and refunds, part-delivery, push notifications while the app is closed, editing tile text and distance bands from the admin screen (the `home_tiles` and `dist_bands` settings, in SQL), and priority for higher-rated cooks when several make the same dish.

**Running it (Phase 4).** Admin > Health shows what needs attention (orders not accepted, ready orders with no rider, old unsettled cash, papers waiting, database and photo size against the free limits), lets you publish a banner message for customers, and downloads CSV files and a full JSON backup (main admin only). Download the backup once a week. Customers get an inbox under Account > Messages for every order step.

**Android app.** Wrapping this site with Capacitor is a separate step done on your computer; see the earlier explanation. Push notifications while the app is closed need Firebase and are not included. The inbox and in-app alerts work while the app is open.

## 10. Opening animation, offline screen and Maintenance mode
- **Opening animation:** plays once per visit (tap to skip). Videos are in `assets/` (`splash.mp4`, `offline.mp4`, `maintenance.gif`); replace a file with the same name to change it.
- **No internet:** a full-screen "No internet" page with the chef video appears when the phone goes offline and goes away by itself when it is back. The cart stays saved.
- **Maintenance mode:** Admin → **Maintenance**. Three switches: Customers, Kitchens, Riders (tap or swipe). Switched-on groups see the maintenance page and cannot order, accept or take deliveries (enforced in the database, not just the screen). Admins are never blocked. Pages re-check by themselves every 25-45 seconds. Run `09_v107_maintenance.sql` first (the ALL_IN_ONE file already has it).


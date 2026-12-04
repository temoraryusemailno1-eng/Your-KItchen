# Your-KItchen
Food Ordering app .
# Your Kitchen  ·  Version 1.07.0

A free local food-delivery app for a village or small town. Four roles in one app: **customer, kitchen, rider, admin**.
Built with plain HTML, CSS and JavaScript (no build step) and **Supabase** (database, login, live updates, file storage). Everything runs on free plans.

## What is inside
| Folder / file | What it is |
|---|---|
| `index.html`, `manifest.webmanifest`, `sw.js` | The app page, install info, offline/cache worker |
| `js/` | App code (`app.js`, `customer.js`, `kitchen.js`, `rider.js`, `admin*.js`, `helpers.js`, `shell-extras.js`, languages) |
| `css/` | Styles (orange theme) |
| `assets/` | Opening animation, no-internet video, maintenance image |
| `icons/` | App icon |
| `supabase/` | SQL files. New project: run `00_ALL_IN_ONE_new_project.sql`. Upgrading from V2: run `04` to `09` in order |
| `SETUP.md` | Detailed setup, Brevo email, safety switches, scheduled orders, cloud kitchens, cash settlement, maintenance |

## Features
- Customers: browse kitchens, cart (saved on the phone), UPI or cash, scheduled orders, live tracking, ratings, complaints, Hindi / Bangla / English.
- Kitchens: accept orders, menu and prices, open/busy mode, papers (KYC), cloud-kitchen cooks, payouts.
- Riders: online/offline, claim deliveries, navigation, daily earnings, cash settlement, selfie check.
- Admin: live board, people and roles, semi-admin powers, KYC approval, zones and service radius, offers, reports, health, audit log, backup, **Maintenance mode** (separate switches for customers, kitchens, riders).
- Opening animation, login hero, no-internet screen, installable on the home screen.

## Quick start
1. **Supabase:** create a free project. SQL Editor, paste and run `supabase/00_ALL_IN_ONE_new_project.sql`.
2. **Login:** Authentication, Providers. For PIN login (`AUTH_MODE: "pin"`) turn **Confirm email** off.
3. **Connect:** open `js/config.js`, paste your **Project URL** and **anon key** (never the service_role key).
4. **Main admin:** follow `SETUP.md`, Step 4.
5. **Test locally:** open the folder in VS Code, run with Live Server (`http://localhost`). GPS and camera need localhost or HTTPS, not `file://`.

## Publish (free)
1. Push the folder to a GitHub repository.
2. Cloudflare Pages (or Netlify): connect the repo, no build command, output directory `/`. You get an HTTPS link.
3. Supabase, Authentication, URL Configuration: set Site URL and Redirect URLs to that link.
4. On a phone open the link, then Chrome menu, **Add to Home screen** (iPhone: Safari, Share, Add to Home Screen).

## Updating the app
1. Edit the code in VS Code and push to GitHub; the site redeploys itself.
2. Change the version in `js/helpers.js` (`YK.VERSION`).
3. Bump the cache name in `sw.js` (`yk-v7` to `yk-v8`) and the `?v=` numbers in `index.html` for changed files, so phones load the new files.
4. Database changes: add a new numbered SQL file in `supabase/` and run it once in the SQL Editor.

## Location
No API key needed. GPS comes from the phone, the map from OpenStreetMap (Leaflet), address text from Nominatim. The site must be on HTTPS. Set each zone's centre and radius in Admin.

## Maintenance mode
Admin, **Maintenance**: three switches (Customers, Kitchens, Riders). A switched-on group sees the maintenance page and cannot order, accept or take deliveries. Admins are never blocked.

## Good habits
- Download a **backup** from Admin, Health, every week.
- Keep the service_role key and Brevo key out of the app and out of GitHub.
- Watch Supabase free limits (database 500 MB, storage 1 GB); Admin, Health shows sizes.

## Not built yet
Online payment gateway and refunds, part (relay) delivery, push notifications while the app is closed, admin screen for editing home tiles and distance bands (SQL only), order-again strip, "+" buttons on dish cards, bottom navigation.

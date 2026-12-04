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

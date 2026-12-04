/* Your Kitchen V2 - Customer app: home, kitchens, cart, payment, live tracking, ratings, account */
YK.views.customer = (function () {
  'use strict';
  const { html, raw, $, $$ } = YK;
  const t = (s, v) => YK.t(s, v);
  const money = (n) => YK.fmt.money(n);
  const LS = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} return null; };

  /* ---------------- state ---------------- */
  let T, stopLive, mapTimer, qTimer, root;
  let rests = [], items = [], orders = [], addrs = [], coupons = [], complaints = [], reviews = [];
  let cart = {}, cartRest = null, couponCode = '', payChoice = 'upi', contactPref = 'primary';
  let vegMode = LS('yk-veg') || 'all', q = '', catSel = null, viewRest = null, kCat = null, addrId = LS('yk-addr');
  let quote = null, quoteErr = '', qSeq = 0, loaded = false;
  let schedKey = 'now', schedAt = null;
  let prev = {}, otps = {}, riders = {}, birthday = null, firstLoad = true, meDelivered = null;
  let mapObj = null, mapOrderId = null, mapMarks = {};

  const zoneOf = (a) => (YK.state.zones || []).find((z) => z.id === (a && a.zone_id));
  const curAddr = () => addrs.find((a) => a.id === addrId) || addrs.find((a) => a.is_default) || addrs[0] || null;
  const itemById = (id) => items.find((i) => i.id === id);
  const restById = (id) => rests.find((r) => r.id === id);
  const catById = (id) => (YK.state.cats || []).find((c) => c.id === id);
  const passVeg = (it) => vegMode === 'all' || (vegMode === 'veg' ? it.veg : !it.veg);
  const cartLines = () => Object.keys(cart).map((id) => ({ it: itemById(id), qty: cart[id] })).filter((l) => l.it && l.qty > 0);
  const cartCount = () => cartLines().reduce((s, l) => s + l.qty, 0);
  const cartMrp = () => cartLines().reduce((s, l) => s + YK.effPrice(l.it) * l.qty, 0);
  const saveCart = () => LS('yk-cart', JSON.stringify({ cart, restId: cartRest }));
  const loadCart = () => { try { const c = JSON.parse(LS('yk-cart') || '{}'); cart = c.cart || {}; cartRest = c.restId || null; } catch (e) { cart = {}; } };
  const etaMin = (r) => { const z = zoneOf(curAddr()); return (r.prep_minutes || 20) + (r.rush_extra || 0) + (z ? z.extra_eta_min || 0 : 0) + Number(YK.set('travel_minutes', 10)); };
  const hasOrdered = () => orders.some((o) => !['cancelled', 'rejected'].includes(o.status)) || (YK.me.delivered_count || 0) > 0;
  const catEmoji = (it) => (catById(it.category_id) || {}).emoji || '🍽️';

  /* ================= GREETING + SUGGESTION ================= */
  const FEST = { '1-1': 'Happy New Year!', '1-26': 'Happy Republic Day!', '8-15': 'Happy Independence Day!', '10-2': 'Happy Gandhi Jayanti!', '12-25': 'Merry Christmas!' };
  function greeting(h) {
    const o = String(YK.set('greeting_override', '')).replace(/^"|"$/g, '').trim(); if (o) return o;
    const d = new Date(Date.now() + 5.5 * 3600e3), f = FEST[(d.getUTCMonth() + 1) + '-' + d.getUTCDate()];
    if (f) return t(f);
    const day = d.getUTCDay(), base = t(h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');
    return day === 5 && h >= 16 ? t('Happy Friday') : day === 0 ? t('Happy Sunday') : base;
  }
  function renderSuggest() {
    const box = $('#c-sug'); if (!box) return;
    const done = orders.filter((o) => o.status === 'delivered').slice(0, 20); if (done.length < 3) { box.innerHTML = ''; return; }
    let v = 0, n = 0; done.forEach((o) => (o.items || []).forEach((i) => { n++; if (i.veg) v++; }));
    const share = n ? v / n : 0, kind = share >= 0.8 ? 'veg' : share <= 0.2 ? 'non' : null;
    if (!kind || vegMode === kind) { box.innerHTML = ''; return; }
    box.innerHTML = String(html`<button class="chip" data-act="c.veg" data-v="${kind}">✨ ${kind === 'veg' ? t('You mostly order veg. Show veg only') : t('You mostly order non-veg. Show non-veg only')}</button>`);
  }

  /* ================= HOME ================= */
  function renderTop() {
    const a = curAddr(), h = +YK.istHM().slice(0, 2);
    $('#c-greet').textContent = greeting(h) + ', ' + (YK.me.name || '').split(' ')[0];
    renderSuggest();
    $('#c-chip-t').innerHTML = a ? String(html`<b>${t(a.label)}</b> <span class="muted">${a.line}</span>`) : String(html`<b>${t('Add delivery address')}</b>`);
    const vs = $('#c-veg'); vs.dataset.idx = { all: 0, veg: 1, non: 2 }[vegMode];
    $$('#c-veg button').forEach((b) => b.classList.toggle('on', b.dataset.v === vegMode));
  }

  async function renderAnn() {
    const box = $('#c-ann'); if (!box) return;
    try { const a = await YK.db(YK.sb.from('announcements').select('body').order('id', { ascending: false }).limit(1)); box.innerHTML = a.length ? '<div class="note mb">📢 ' + YK.esc(a[0].body) + '</div>' : ''; } catch (e) { /* table missing: ignore */ }
  }
  async function renderInbox() {
    const box = $('#me-inbox'); if (!box) return;
    try {
      const n = await YK.db(YK.sb.from('notifications').select('*').order('id', { ascending: false }).limit(15));
      box.innerHTML = n.length ? n.map((x) => String(html`<div class="row between small mb"><div><b>${t(x.title)}</b> ${x.read ? '' : html`<span class="pill info">${t('new')}</span>`}<div class="muted">${x.body}</div></div><span class="muted">${YK.fmt.time(x.created_at)}</span></div>`)).join('') : '<p class="small muted">' + YK.esc(t('No messages yet.')) + '</p>';
      if (n.some((x) => !x.read)) YK.rpc('mark_notifications_read').catch(() => {});
    } catch (e) { /* table missing: ignore */ }
  }
  function renderTiles() {
    const box = $('#c-tiles'); if (!box) return;
    const on = String(YK.set('tiles_on', true)) !== 'false'; let tl = YK.set('home_tiles', []);
    if (typeof tl === 'string') { try { tl = JSON.parse(tl); } catch (e) { tl = []; } }
    if (!on || !Array.isArray(tl) || !tl.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="hscroll tiles">' + tl.slice(0, 6).map((x) => String(html`<div class="tile"><span class="te">${x.emoji || '⭐'}</span><b>${x.title}</b><small class="muted">${x.sub || ''}</small></div>`)).join('') + '</div>';
  }
  function renderBday() {
    renderTiles(); renderAnn(); renderInbox();
    const box = $('#c-bday');
    if (!birthday || LS('yk-bday-' + birthday.code)) { box.innerHTML = ''; return; }
    const b = birthday;
    box.innerHTML = String(html`<div class="bday enter"><div class="bday-i">🎂</div><div class="grow"><b>${t('Happy Birthday, {n}!', { n: (YK.me.name || '').split(' ')[0] })}</b>
      <div class="small">${t('A gift from us: {p}% off (up to {c}). Code', { p: b.percent, c: money(b.max_discount) })} <b>${b.code}</b></div>
      <div class="row gap mt"><button class="btn gold sm" data-act="c.usebday">${t('Use now')}</button><button class="btn ghost sm" data-act="c.hidebday">${t('Dismiss')}</button></div></div></div>`);
  }
  YK.act('c.usebday', () => { if (birthday) { couponCode = birthday.code; YK.toast(t('Birthday coupon added to your cart'), 'ok'); T.show('cart'); requestQuote(); } });
  YK.act('c.hidebday', () => { if (birthday) LS('yk-bday-' + birthday.code, '1'); renderBday(); });

  function orderableCats() {
    const ok = new Set(items.filter((i) => YK.itemState(i) === 'ok' && passVeg(i) && (restById(i.restaurant_id) || {}).is_active !== false).map((i) => i.category_id));
    return (YK.state.cats || []).filter((c) => c.is_active !== false && ok.has(c.id));
  }
  function renderCats() {
    const cs = orderableCats();
    if (catSel && !cs.some((c) => c.id === catSel)) catSel = null;
    $('#c-cats').innerHTML = cs.length ? cs.map((c) => String(html`<button class="catc ${c.id === catSel ? 'on' : ''}" data-act="c.cat" data-id="${c.id}"><span class="cc-i">${c.emoji}</span><span class="cc-n">${c.name}</span></button>`)).join('') : '';
  }
  YK.act('c.cat', (b) => { catSel = catSel === b.dataset.id ? null : b.dataset.id; renderCats(); renderLists(); });
  YK.act('c.veg', (b) => { vegMode = b.dataset.v; LS('yk-veg', vegMode); renderTop(); renderCats(); renderLists(); renderKPage(true); });

  function offersList() {
    const out = [];
    rests.filter((r) => r.is_active !== false && r.offer_percent > 0).forEach((r) =>
      out.push({ k: 'r' + r.id, kind: 'rest', title: r.offer_text || t('{p}% off above {m}', { p: r.offer_percent, m: money(r.offer_min) }), sub: r.name, id: r.id }));
    eligibleCoupons().forEach((c) => out.push({ k: 'c' + c.id, kind: 'cpn', title: c.title || c.code, sub: t('Code') + ' ' + c.code, code: c.code }));
    return out;
  }
  function eligibleCoupons() {
    return coupons.filter((c) => c.is_active !== false && (c.kind !== 'first_order' || !hasOrdered()) && (!c.restaurant_id || c.restaurant_id === cartRest || !cartRest));
  }
  function renderOffers() {
    const o = offersList(), w = $('#c-offers-w');
    w.hidden = !o.length || !!q || !!catSel;
    $('#c-offers').innerHTML = o.map((x) => String(html`<button class="offc ${x.kind}" data-act="${x.kind === 'rest' ? 'c.open' : 'c.usecpn'}" data-id="${x.id || ''}" data-code="${x.code || ''}">
      <span class="of-i">${x.kind === 'rest' ? '🏷️' : '🎟️'}</span><span><b>${x.title}</b><small>${x.sub}</small></span></button>`)).join('');
  }
  YK.act('c.usecpn', (b) => { couponCode = b.dataset.code; YK.toast(t('Coupon {c} will be applied in your cart', { c: couponCode }), 'ok'); requestQuote(); renderCartDyn(); });

  function kitchenCard(r) {
    const open = YK.restOpen(r);
    const off = r.offer_percent > 0 ? (r.offer_text || t('{p}% OFF', { p: r.offer_percent })) : '';
    return html`<div class="kc-in ${open ? '' : 'closed'}" data-act="c.open" data-id="${r.id}" role="button" tabindex="0">
      <div class="kc-img">${YK.photo(r.image_url, r.name, '🍳')}${off ? html`<span class="ribbon">${off}</span>` : ''}
        ${open ? '' : html`<div class="kc-closed"><b>${t('Closed now')}</b>${r.opens_at ? html`<small>${t('Opens at {x}', { x: YK.hm12(r.opens_at) })}</small>` : ''}</div>`}</div>
      <div class="kc-b"><div class="row between gap"><b class="kc-n">${r.name}</b>${YK.ratingChip(r)}</div>
      <div class="small muted">${r.cuisine || ''}${r.cuisine ? ' · ' : ''}⏱ ${etaMin(r)} ${t('min')}</div></div></div>`;
  }

  function dishCard(it, withRest) {
    const st = YK.itemState(it), r = restById(it.restaurant_id), open = YK.restOpen(r), eff = YK.effPrice(it), n = cart[it.id] || 0;
    let act;
    if (st === 'out') act = html`<span class="pill bad">${t('Out of stock')}</span>`;
    else if (st === 'later') act = html`<span class="pill gold">${t('Available {w}', { w: YK.windowText(it.avail_from, it.avail_to) })}</span>`;
    else if (!open) act = html`<span class="pill done">${t('Closed')}</span>`;
    else if (n) act = html`<div class="step"><button data-act="c.dec" data-id="${it.id}" aria-label="−">−</button><span>${n}</span><button data-act="c.inc" data-id="${it.id}" aria-label="+">+</button></div>`;
    else act = html`<button class="addbtn" data-act="c.inc" data-id="${it.id}">${t('ADD')}</button>`;
    return html`<div class="dish-t"><div class="row gap"><span class="veg ${it.veg ? '' : 'nv'}"></span>${YK.rate(it) ? YK.ratingChip(it) : ''}</div>
        <div class="dn">${it.name}</div>
        ${withRest && r ? html`<div class="small muted">${t('from')} ${r.name}</div>` : ''}
        <div class="dp">${it.discount_percent > 0 ? html`<s class="muted">${money(it.price)}</s> ` : ''}<b>${money(eff)}</b>${it.discount_percent > 0 ? html` <span class="off">${t('{p}% OFF', { p: it.discount_percent })}</span>` : ''}</div>
        <div class="dd muted">${it.description || ''}</div></div>
      <div class="dish-i"><div class="dimg">${YK.photo(it.image_url, it.name, catEmoji(it))}</div><div class="dact">${act}</div></div>`;
  }
  const dishSort = (a, b) => ((YK.itemState(a) === 'ok' ? 0 : 1) - (YK.itemState(b) === 'ok' ? 0 : 1)) || (a.sort_order - b.sort_order) || a.name.localeCompare(b.name);

  function renderLists() {
    const word = q.trim().toLowerCase(), results = !!(word || catSel);
    const kbox = $('#c-kitchens'), dbox = $('#c-dishes'), title = $('#c-list-title');
    $('#c-cats').hidden = !!word; $('#c-offers-w').hidden = results;
    const act = rests.filter((r) => r.is_active !== false);
    const hasDish = (r) => items.some((i) => i.restaurant_id === r.id && i.is_active !== false && passVeg(i));
    if (!results) {
      title.textContent = t('Kitchens near you');
      dbox.hidden = true; kbox.hidden = false;
      const list = act.filter((r) => vegMode === 'all' || hasDish(r)).sort((a, b) => (YK.restOpen(b) - YK.restOpen(a)) || (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
      if (loaded) YK.patchList(kbox, list, (r) => r.id, kitchenCard, { cls: 'kc card', empty: String(html`<div class="big">🍽️</div><p>${t('No kitchens match this filter yet.')}</p>`) });
      return;
    }
    kbox.hidden = true; dbox.hidden = false;
    title.textContent = word ? t('Results for “{q}”', { q: q.trim() }) : ((catById(catSel) || {}).name || '');
    const okItem = (i) => i.is_active !== false && passVeg(i) && (restById(i.restaurant_id) || {}).is_active !== false
      && (!catSel || i.category_id === catSel)
      && (!word || (i.name + ' ' + (i.description || '') + ' ' + ((restById(i.restaurant_id) || {}).name || '')).toLowerCase().includes(word));
    const list = items.filter(okItem).sort(dishSort);
    YK.patchList(dbox, list, (i) => i.id, (i) => dishCard(i, true), { cls: 'dish card', stateOf: (i) => (YK.itemState(i) === 'ok' ? '' : 'dim'),
      empty: String(html`<div class="big">🔍</div><p>${t('Nothing found. Try another word.')}</p>`) });
  }

  /* ---------------- kitchen page ---------------- */
  YK.act('c.open', (b) => { viewRest = b.dataset.id; kCat = null; q = ''; $('#c-q').value = ''; $('#c-hmain').hidden = true; $('#c-kpage').hidden = false; renderKPage(false); T.show('home'); window.scrollTo(0, 0); renderBar(); });
  YK.act('c.back', () => { viewRest = null; $('#c-kpage').hidden = true; $('#c-hmain').hidden = false; renderBar(); renderLists(); });
  YK.act('c.kcat', (b) => { kCat = b.dataset.id || null; renderKPage(true); });
  function renderKPage(keep) {
    if (!viewRest) return;
    const r = restById(viewRest), box = $('#c-kpage'); if (!r) { box.hidden = true; $('#c-hmain').hidden = false; viewRest = null; return; }
    const its = items.filter((i) => i.restaurant_id === r.id && i.is_active !== false && passVeg(i));
    const cids = [...new Set(its.map((i) => i.category_id).filter(Boolean))];
    if (kCat && !cids.includes(kCat)) kCat = null;
    if (!keep || !$('#c-kd')) {
      box.innerHTML = String(html`<button class="backbtn" data-act="c.back">← ${t('Back')}</button>
        <div class="kh"><div class="kh-img">${YK.photo(r.image_url, r.name, '🍳')}</div>
        <div class="kh-b"><div class="row between gap"><h2 id="kh-n"></h2>${YK.ratingChip(r)}</div>
        <div class="muted small">${r.cuisine || ''}</div><div class="muted small">${r.description || ''}</div>
        <div class="row gap wrap mt"><span class="pill info">⏱ ${etaMin(r)} ${t('min')}</span>${YK.restOpen(r) ? '' : html`<span class="pill bad">${t('Closed now')}${r.opens_at ? ' · ' + t('Opens at {x}', { x: YK.hm12(r.opens_at) }) : ''}</span>`}
        ${r.offer_percent > 0 ? html`<span class="pill gold">🏷️ ${r.offer_text || t('{p}% OFF', { p: r.offer_percent })}</span>` : ''}</div></div></div>
        <div class="chips" id="c-kchips"></div><div class="list" id="c-kd"></div>`);
      $('#kh-n').textContent = r.name;
    }
    $('#c-kchips').innerHTML = cids.length > 1 ? [html`<button class="chip ${kCat ? '' : 'on'}" data-act="c.kcat" data-id=""><b>${t('All')}</b></button>`]
      .concat(cids.map((id) => html`<button class="chip ${kCat === id ? 'on' : ''}" data-act="c.kcat" data-id="${id}"><b>${(catById(id) || {}).emoji || ''} ${(catById(id) || {}).name || t('Other')}</b></button>`)).map(String).join('') : '';
    const list = its.filter((i) => !kCat || i.category_id === kCat).sort(dishSort);
    YK.patchList($('#c-kd'), list, (i) => i.id, (i) => dishCard(i, false), { cls: 'dish card', stateOf: (i) => (YK.itemState(i) === 'ok' ? '' : 'dim'),
      empty: String(html`<p>${t('No dishes here for this filter.')}</p>`) });
  }

  /* ---------------- add / remove dishes ---------------- */
  const redrawDishes = () => { renderLists(); if (viewRest) renderKPage(true); renderBar(); renderCartDyn(); };
  function addOne(it) { cart[it.id] = Math.min((cart[it.id] || 0) + 1, 20); cartRest = it.restaurant_id; saveCart(); redrawDishes(); requestQuote(); }
  YK.act('c.inc', (b) => {
    const it = itemById(b.dataset.id); if (!it) return;
    if (YK.itemState(it) !== 'ok') return YK.toast(t('This dish is not available right now'), 'err');
    const keys = Object.keys(cart).filter((k) => cart[k] > 0 && itemById(k));
    if (keys.length && itemById(keys[0]).restaurant_id !== it.restaurant_id) {
      YK.confirm(t('Start a new cart?'), t('Your cart has dishes from another kitchen. One order can have one kitchen.'), t('Clear and add')).then((ok) => { if (ok) { cart = {}; addOne(it); } });
      return;
    }
    addOne(it);
  });
  YK.act('c.dec', (b) => {
    const id = b.dataset.id; cart[id] = (cart[id] || 0) - 1; if (cart[id] <= 0) delete cart[id];
    if (!Object.keys(cart).length) { cartRest = null; couponCode = ''; }
    saveCart(); redrawDishes(); requestQuote();
  });
  YK.act('c.rm', (b) => { delete cart[b.dataset.id]; if (!Object.keys(cart).length) { cartRest = null; couponCode = ''; } saveCart(); redrawDishes(); requestQuote(); });
  YK.act('c.gocart', () => T.show('cart'));

  /* ---------------- address chooser ---------------- */
  YK.act('c.addr', () => chooseAddress());
  function chooseAddress() {
    const cur = curAddr();
    const w = YK.sheet(String(html`<h3>${t('Deliver to')}</h3>
      ${addrs.length ? addrs.map((a) => html`<label class="opt"><input type="radio" name="pa" value="${a.id}" ${cur && cur.id === a.id ? 'checked' : ''}><span><b>${t(a.label)}</b> · ${(zoneOf(a) || {}).name || ''}<br><span class="small muted">${a.line}</span></span></label>`) : html`<p class="muted">${t('No saved address yet.')}</p>`}
      <button class="btn ghost block mt" data-add>＋ ${t('Add new address')}</button>`));
    w.addEventListener('change', (e) => { if (e.target.name === 'pa') { addrId = e.target.value; LS('yk-addr', addrId); w.close(); afterAddrChange(); } });
    w.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-add]')) return;
      w.close();
      const id = await YK.addressSheet({});
      if (id) { await loadAddrs(); addrId = id; LS('yk-addr', id); afterAddrChange(); }
    });
  }
  function afterAddrChange() { renderTop(); renderLists(); if (viewRest) renderKPage(true); renderCartDyn(); renderAddrList(); requestQuote(); }

  /* ================= CART ================= */
  function renderCartDyn() {
    const lines = cartLines(), full = lines.length > 0;
    $('#cart-empty').hidden = full; $('#cart-full').hidden = !full;
    T.badge('cart', cartCount());
    if (!full) return;
    const rn = (restById(cartRest) || restById(lines[0].it.restaurant_id) || {}).name || '';
    $('#cart-rest').textContent = t('From {r}', { r: rn });
    renderSched();
    $('#cart-lines').innerHTML = lines.map((l) => {
      const st = YK.itemState(l.it);
      return String(html`<div class="item cl ${st === 'ok' ? '' : 'bad'}"><span class="veg ${l.it.veg ? '' : 'nv'}"></span>
        <div class="grow"><div class="nm">${l.it.name}</div><div class="small ${st === 'ok' ? 'muted' : ''}" ${st === 'ok' ? '' : 'style="color:var(--bad)"'}>${st === 'ok' ? money(YK.effPrice(l.it)) : t('Not available right now')}</div></div>
        ${st === 'ok' ? html`<div class="step"><button data-act="c.dec" data-id="${l.it.id}">−</button><span>${l.qty}</span><button data-act="c.inc" data-id="${l.it.id}">+</button></div>
          <b class="lt">${money(YK.effPrice(l.it) * l.qty)}</b>` : html`<button class="btn ghost sm" data-act="c.rm" data-id="${l.it.id}">${t('Remove')}</button>`}</div>`);
    }).join('');
    // address
    const a = curAddr(), z = zoneOf(a);
    $('#cart-addr').innerHTML = a ? String(html`<div class="row between gap"><div><div class="sec-mini">📍 ${t('Deliver to')} · ${t(a.label)}</div><div>${a.line}</div>
      <div class="small muted">${z ? z.name : ''}${a.landmark ? ' · ' + a.landmark : ''}${a.lat != null ? ' · 📌' : ''}</div></div><button class="btn ghost sm" data-act="c.addr">${t('Change')}</button></div>`)
      : String(html`<div class="sec-mini">📍 ${t('Deliver to')}</div><button class="btn block" data-act="c.addr">＋ ${t('Add delivery address')}</button>`);
    // contact
    const alt = YK.me.alt_phone;
    if (contactPref === 'alt' && !alt) contactPref = 'primary';
    $('#cart-contact').innerHTML = String(html`<div class="sec-mini">📞 ${t('Rider will call')}</div>
      <label class="opt"><input type="radio" name="cp" value="primary" ${contactPref === 'primary' ? 'checked' : ''}><span><b>+91 ${YK.me.phone}</b><br><span class="small muted">${t('My number')}</span></span></label>
      ${alt ? html`<label class="opt"><input type="radio" name="cp" value="alt" ${contactPref === 'alt' ? 'checked' : ''}><span><b>+91 ${alt}</b><br><span class="small muted">${t('Alternative number')}</span></span></label>
        <button class="linkbtn small" data-act="c.alt">${t('Change alternative number')}</button>`
        : html`<button class="btn ghost sm" data-act="c.alt">＋ ${t('Add alternative number')}</button>`}`);
    renderCoupons(); renderBill(); renderPay(); updatePlace();
  }
  YK.act('c.alt', async () => {
    const v = await YK.ask(t('Alternative number'), t('A family member or neighbour (10 digits, numbers only)'), t('Save'), '9876543210');
    if (v === null) return;
    if (v.trim() && !/^\d{10}$/.test(v.trim())) throw new Error(t('Alternative number must be exactly 10 digits (numbers only)'));
    await YK.rpc('save_profile', { p_name: YK.me.name, p_email: YK.me.email || '', p_alt_phone: v.trim(), p_dob: YK.me.dob || null, p_gender: YK.me.gender || null });
    await YK.refreshMe(); YK.toast(t('Saved'), 'ok'); if (v) contactPref = 'alt'; renderCartDyn(); renderMe();
  });

  function renderCoupons() {
    const cs = eligibleCoupons();
    $('#cart-cpn-chips').innerHTML = cs.map((c) => String(html`<button class="chip ${couponCode.toUpperCase() === c.code.toUpperCase() ? 'on' : ''}" data-act="c.cpn" data-code="${c.code}"><b>${c.code}</b><span class="small muted">${c.title || ''}</span></button>`)).join('');
    const inp = $('#c-cpn'); if (document.activeElement !== inp) inp.value = couponCode;
    $('#c-cpn-x').hidden = !couponCode;
  }
  YK.act('c.cpn', (b) => { couponCode = couponCode.toUpperCase() === b.dataset.code.toUpperCase() ? '' : b.dataset.code; renderCoupons(); requestQuote(); });
  YK.act('c.cpnapply', () => { couponCode = $('#c-cpn').value.trim().toUpperCase(); renderCoupons(); requestQuote(); });
  YK.act('c.cpnclear', () => { couponCode = ''; renderCoupons(); requestQuote(); });

  function renderBill() {
    const box = $('#cart-bill'), err = $('#cart-err');
    err.textContent = quoteErr || '';
    $('#cart-err-w').hidden = !quoteErr;
    if (!quote) { box.innerHTML = quoteErr ? '' : YK.skeleton(1); return; }
    const save = (quote.items || []).reduce((s, i) => s + (i.mrp - i.price) * i.qty, 0);
    box.innerHTML = String(html`<div><span>${t('Items')}</span><span>${money(quote.subtotal)}</span></div>
      ${save > 0 ? html`<div class="saving"><span>🎉 ${t('You save on dishes')}</span><span>${money(save)}</span></div>` : ''}
      ${quote.offer_discount > 0 ? html`<div class="saving"><span>${t('Kitchen offer')}</span><span>− ${money(quote.offer_discount)}</span></div>` : ''}
      ${quote.coupon_discount > 0 ? html`<div class="saving"><span>${t('Coupon')} ${quote.coupon_code}</span><span>− ${money(quote.coupon_discount)}</span></div>` : ''}
      <div><span>${t('Delivery')} · ${quote.area}</span><span>${quote.delivery_fee ? money(quote.delivery_fee) : t('Free')}</span></div>
      <div class="tot"><span>${t('Total')}</span><span>${money(quote.total)}</span></div>`);
  }
  function renderPay() {
    const box = $('#cart-pay');
    if (!quote) { box.innerHTML = ''; return; }
    const p = quote.pay;
    if (payChoice === 'cod' && !p.cod) payChoice = 'upi';
    if (payChoice === 'advance_cod' && !p.advance_cod) payChoice = 'upi';
    box.innerHTML = String(html`<h3>${t('How will you pay?')}</h3>
      <label class="opt"><input type="radio" name="pay" value="upi" ${payChoice === 'upi' ? 'checked' : ''}><span><b>${t('Pay now by UPI')}</b><br><span class="small muted">${t('GPay, PhonePe or Paytm. Pay {m} and enter the transaction ID.', { m: money(quote.total) })}</span></span></label>
      ${p.cod ? html`<label class="opt"><input type="radio" name="pay" value="cod" ${payChoice === 'cod' ? 'checked' : ''}><span><b>${t('Cash on delivery')}</b><br><span class="small muted">${t('Pay {m} to the rider.', { m: money(quote.total) })}</span></span></label>` : ''}
      ${p.advance_cod ? html`<label class="opt"><input type="radio" name="pay" value="advance_cod" ${payChoice === 'advance_cod' ? 'checked' : ''}><span><b>${t('Advance + cash')}</b><br><span class="small muted">${t('Pay {a} ({p}%) now by UPI, {r} in cash.', { a: money(p.advance_amount), p: p.advance_percent, r: money(quote.total - p.advance_amount) })}</span></span></label>` : ''}
      ${!p.cod && !p.advance_cod ? html`<div class="opt off"><span>🔒</span><span><b>${t('Cash on delivery')}</b><br><span class="small muted">${p.reason || ''}</span></span></div>` : ''}`);
  }
  function updatePlace() {
    const b = $('#c-place'), bad = cartLines().some((l) => YK.itemState(l.it) !== 'ok');
    b.disabled = !quote || bad || !curAddr();
    b.firstChild.nodeValue = quote ? t('Place order · {m}', { m: money(payChoice === 'advance_cod' && quote.pay.advance_cod ? quote.pay.advance_amount : quote.total) }) : t('Place order');
  }
  /* ================= SCHEDULED ORDERS ================= */
  const dayLabel = (ts) => { const d = new Date(ts), ist = (x) => new Date(x.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10), td = ist(new Date()), tm = ist(new Date(Date.now() + 864e5));
    const k = ist(d); return (k === td ? t('Today') : k === tm ? t('Tomorrow') : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })) + ', ' + YK.fmt.time(ts); };
  function slotTime(hhmm) {
    const m = String(hhmm).replace(/"/g, '').split(':'), now = Date.now(), ist = new Date(now + 5.5 * 3600e3);
    let t0 = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), +m[0], +m[1]) - 5.5 * 3600e3;
    const rest = restById(cartRest), gap = ((rest && rest.preorder_cutoff_min) || 60) * 60000;
    if (t0 < now + gap) t0 += 864e5;
    return new Date(t0).toISOString();
  }
  function renderSched() {
    const box = $('#cart-sched'); if (!box) return;
    const opts = [['now', t('Now')], ['lunch', t('Lunch')], ['evening', t('Evening')], ['dinner', t('Dinner')], ['custom', t('Pick time')]];
    box.innerHTML = String(html`<div class="sec-mini">🗓 ${t('When do you want it?')}</div><div class="chips">${opts.map((o) => html`<button class="chip ${schedKey === o[0] ? 'on' : ''}" data-act="c.sched" data-k="${o[0]}"><b>${o[1]}</b></button>`)}</div>
      ${schedKey === 'custom' ? html`<input type="datetime-local" id="c-sched-t" class="mt">` : ''}
      ${schedAt ? html`<p class="small mt">✅ ${t('Delivery planned for')} <b>${dayLabel(schedAt)}</b>. ${t('The kitchen needs notice, so it can only be booked some time ahead.')}</p>` : ''}`);
    const ct = $('#c-sched-t', box); if (ct) ct.onchange = () => { schedAt = ct.value ? new Date(ct.value).toISOString() : null; renderSched(); requestQuote(); };
  }
  YK.act('c.sched', (b) => {
    schedKey = b.dataset.k;
    schedAt = schedKey === 'now' ? null : schedKey === 'custom' ? null : slotTime(YK.set('slot_' + schedKey, schedKey === 'lunch' ? '12:30' : schedKey === 'evening' ? '17:30' : '20:30'));
    renderSched(); requestQuote();
  });
  function requestQuote() {
    clearTimeout(qTimer);
    if (!cartLines().length) { quote = null; quoteErr = ''; return; }
    quote = null; renderBill(); updatePlace();
    qTimer = setTimeout(doQuote, 300);
  }
  async function doQuote() {
    const lines = cartLines(), a = curAddr();
    if (!lines.length) return;
    if (!a) { quote = null; quoteErr = t('Add a delivery address to see the final bill.'); renderBill(); renderPay(); updatePlace(); return; }
    const seq = ++qSeq;
    try {
      const r = await YK.rpc('quote_order', { p_restaurant: lines[0].it.restaurant_id, p_items: lines.map((l) => ({ id: l.it.id, qty: l.qty })), p_address: a.id, p_coupon: couponCode || null, p_when: schedAt });
      if (seq !== qSeq) return; quote = r; quoteErr = '';
    } catch (e) { if (seq !== qSeq) return; quote = null; quoteErr = e.message; }
    renderBill(); renderPay(); updatePlace();
  }

  YK.act('c.place', async () => {
    const lines = cartLines(), a = curAddr();
    if (!lines.length || !a || !quote) return;
    const id = await YK.rpc('place_order', {
      p_restaurant: lines[0].it.restaurant_id, p_items: lines.map((l) => ({ id: l.it.id, qty: l.qty })), p_address: a.id,
      p_contact: contactPref, p_kitchen_note: $('#c-note').value.trim(), p_rider_message: $('#c-msg').value.trim(), p_pay: payChoice, p_coupon: couponCode || null, p_when: schedAt });
    schedKey = 'now'; schedAt = null; renderSched();
    cart = {}; cartRest = null; couponCode = ''; quote = null; saveCart();
    $('#c-note').value = ''; $('#c-msg').value = '';
    YK.toast(t('Order placed!'), 'ok'); YK.chime();
    await refresh(); redrawDishes(); T.show('orders');
    const o = orders.find((x) => x.id === id);
    if (o && o.status === 'awaiting_payment') paySheet(o);
  });

  /* ---------------- payment sheet ---------------- */
  function paySheet(o) {
    const upi = YK.set('upi_id', ''), name = YK.set('upi_name', 'Your Kitchen');
    const link = 'upi://pay?pa=' + encodeURIComponent(upi) + '&pn=' + encodeURIComponent(name) + '&am=' + o.pay_now + '&cu=INR&tn=' + encodeURIComponent(o.order_no);
    const qr = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=0&data=' + encodeURIComponent(link);
    const until = new Date(Date.parse(o.created_at) + YK.set('pay_timeout_min', 15) * 60000).toISOString();
    const w = YK.sheet(String(html`<h3>${t('Pay {m} for {n}', { m: money(o.pay_now), n: o.order_no })}</h3>
      <p class="muted small">${t('Pay within')} <span class="timer" data-until="${until}"></span>. ${t('The order is cancelled automatically if payment is not received.')}</p>
      <img class="qr" src="${qr}" alt="UPI QR" width="190" height="190">
      <p class="center small muted">UPI ID: <b>${upi}</b></p>
      <a class="btn block mb" href="${link}">${t('Open UPI app')}</a>
      <label class="fld"><span>${t('After paying, enter the UTR / transaction ID')}</span><input id="utr" maxlength="24" placeholder="412345678901" autocapitalize="characters"></label>
      <button class="btn ok block lg" data-sub>${t('I have paid')}</button>`));
    w.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-sub]'); if (!btn) return;
      btn.disabled = true;
      try { await YK.rpc('submit_payment', { p_order: o.id, p_utr: $('#utr', w).value.trim() }); w.close(); YK.toast(t('Payment sent for checking'), 'ok'); refresh(); }
      catch (ex) { YK.toast(ex.message, 'err'); btn.disabled = false; }
    });
  }
  YK.act('c.pay', (b) => { const o = orders.find((x) => x.id === b.dataset.id); if (o) paySheet(o); });
  YK.act('c.cancel', async (b) => {
    const o = orders.find((x) => x.id === b.dataset.id); if (!o) return;
    const fee = o.status === 'ready' ? Math.round((o.subtotal * YK.set('cancel_fee_percent', 50)) / 100) : 0;
    const msg = fee ? t('The food is already cooked, so a cancellation fee of {f} applies.', { f: money(fee) }) : t('This will cancel {n}.', { n: o.order_no });
    if (!(await YK.confirm(t('Cancel order?'), msg, t('Cancel order'), true))) return;
    await YK.rpc('cancel_order', { p_order: o.id }); YK.toast(t('Order cancelled')); refresh();
  });

  /* ================= ORDERS ================= */
  const STEPS = ['Placed', 'Accepted', 'Cooking', 'Ready', 'On the way', 'Delivered'];
  const stepIdx = (o) => ({ awaiting_payment: 0, confirmed: 1, accepted: 2, ready: 3, picked_up: 4, delivered: 5 }[o.status]);
  function etaTarget(o) {
    const now = Date.now(), z = (YK.state.zones || []).find((x) => x.id === o.zone_id), travel = (Number(YK.set('travel_minutes', 10)) + (z ? z.extra_eta_min || 0 : 0)) * 60000;
    const r = restById(o.restaurant_id), prep = ((r && r.prep_minutes) || 20) * 60000;
    let v = null;
    if (o.status === 'confirmed') v = now + prep + travel;
    else if (o.status === 'accepted') v = Math.max(Date.parse(o.promised_at), now) + travel;
    else if (o.status === 'ready') v = now + 3 * 60000 + travel;
    else if (o.status === 'picked_up') v = Math.max(Date.parse(o.picked_up_at) + travel, now + 3 * 60000);
    return v ? Math.ceil(v / 60000) * 60000 : null; // rounded to the minute so the card does not redraw every refresh
  }
  const reviewOf = (o) => reviews.find((r) => r.order_id === o.id);
  const rateDue = (o) => o.status === 'delivered' && !reviewOf(o) && Date.now() >= Date.parse(o.delivered_at) + YK.set('review_delay_min', 20) * 60000
    && Date.now() < Date.parse(o.delivered_at) + 3 * 86400000;

  function orderCard(o) {
    const active = YK.ACTIVE.includes(o.status), eta = o.status !== 'awaiting_payment' && active ? etaTarget(o) : null, idx = stepIdx(o);
    const rv = reviewOf(o), cps = complaints.filter((c) => c.order_id === o.id), ri = riders[o.id] && riders[o.id].data;
    return html`<div class="row between gap"><div><b>${o.order_no}</b> <span class="muted small">· ${o.rest_name}</span></div>${YK.pill(o)}</div>
      <div class="lines mt">${YK.itemsText(o)}</div>
      <div class="row between small mt"><span class="muted">${YK.fmt.date(o.created_at)}, ${YK.fmt.time(o.created_at)}</span><b>${money(o.total)}</b></div>
      ${o.scheduled_for ? html`<div class="note mt">🗓 ${t('Scheduled')}: <b>${dayLabel(o.scheduled_for)}</b></div>` : ''}
      ${idx !== undefined ? html`<div class="prog"><i style="transform:scaleX(${(idx + 0.15) / 5.15})"></i></div><div class="steps">${STEPS.map((s, i) => html`<span class="${i <= idx ? 'on' : ''}">${t(s)}</span>`)}</div>` : ''}
      ${eta ? html`<p class="mt">⏱ ${t('Arriving in')} <b class="timer" data-eta="${new Date(eta).toISOString()}"></b></p>` : ''}
      ${o.status === 'awaiting_payment' && o.payment_status !== 'submitted' ? html`<div class="row gap mt">${o.payment_status === 'rejected' ? html`<span class="small" style="color:var(--bad)">${t('Payment could not be verified. Try again.')}</span>` : ''}<button class="btn sm grow" data-act="c.pay" data-id="${o.id}">${t('Pay {m}', { m: money(o.pay_now) })}</button></div>` : ''}
      ${o.status === 'awaiting_payment' && o.payment_status === 'submitted' ? html`<p class="small muted mt">${t('We are checking your payment (UTR {u}). Usually a minute or two.', { u: o.utr })}</p>` : ''}
      ${ri ? html`<div class="riderbox">${ri.photo ? html`<img class="avatar" src="${ri.photo}" alt="">` : html`<span class="ri">🛵</span>`}<div class="grow"><b>${ri.name || t('Your rider')}</b>${ri.count ? html` <span class="rate hi">★ ${Number(ri.rating).toFixed(1)}</span>` : ''}<div class="small muted">${t('Your delivery partner')}</div></div>
        <a class="btn sm" href="tel:+91${ri.phone}">📞 ${t('Call rider')}</a></div>` : ''}
      ${['accepted', 'ready', 'picked_up'].includes(o.status) && otps[o.id] ? html`<div class="small muted mt">${t('Delivery OTP – tell it to the rider only when you receive the food:')}</div><div class="otp">${otps[o.id]}</div>` : ''}
      ${o.pay_later > 0 && active ? html`<p class="small mt">💵 ${t('Keep {m} cash ready for the rider.', { m: money(o.pay_later) })}</p>` : ''}
      ${o.status === 'delivered' ? html`<p class="small muted mt">${t('Delivered in {d} ✓', { d: YK.fmt.dur(Date.parse(o.delivered_at) - Date.parse(o.created_at)) })}</p>` : ''}
      ${['rejected', 'cancelled', 'refused_at_door'].includes(o.status) ? html`<p class="small mt" style="color:var(--bad)">${o.reason || ''}${o.refund_due ? ' · ' + t('Refund of {m} {s}', { m: money(o.refund_due), s: o.refund_done ? t('sent') : t('will be sent to your UPI') }) : ''}${o.cancel_fee ? ' · ' + t('Cancel fee {m}', { m: money(o.cancel_fee) }) : ''}</p>` : ''}
      ${rateDue(o) ? html`<div class="rateprompt"><div class="grow"><b>${t('How was your order?')}</b><div class="small">${t('Your rating helps the kitchen and rider.')}</div></div><button class="btn gold sm" data-act="c.rate" data-id="${o.id}">★ ${t('Rate')}</button></div>` : ''}
      ${rv ? html`<p class="small mt">${t('You rated')} <span class="rate ${rv.kitchen_stars >= 4 ? 'hi' : rv.kitchen_stars >= 3 ? 'mid' : 'low'}">★ ${rv.kitchen_stars}</span>${rv.rider_stars ? html` ${t('Rider')} <span class="rate ${rv.rider_stars >= 4 ? 'hi' : rv.rider_stars >= 3 ? 'mid' : 'low'}">★ ${rv.rider_stars}</span>` : ''}</p>` : ''}
      ${cps.map((c) => html`<div class="cpl"><div class="row between gap"><b class="small">${t('Your complaint')}</b><span class="pill ${c.status === 'resolved' ? 'ok' : 'warn'}">${t(c.status === 'resolved' ? 'Resolved' : 'Open')}</span></div>
        <div class="small">${c.body}</div>${c.admin_reply ? html`<div class="small reply">💬 ${c.admin_reply}</div>` : ''}</div>`)}
      <div class="row gap wrap mt">
        ${['awaiting_payment', 'confirmed', 'accepted', 'ready'].includes(o.status) ? html`<button class="btn ghost sm" data-act="c.cancel" data-id="${o.id}">${t('Cancel order')}</button>` : ''}
        ${['delivered', 'cancelled', 'rejected'].includes(o.status) ? html`<button class="btn ghost sm" data-act="c.again" data-id="${o.id}">${t('Order again')}</button>` : ''}
        ${o.status !== 'awaiting_payment' || o.payment_status === 'submitted' ? html`<button class="linkbtn small" data-act="c.complain" data-id="${o.id}">${t('Report a problem')}</button>` : ''}</div>`;
  }
  function renderOrders() {
    YK.patchList($('#c-orders'), orders, (o) => o.id, orderCard, { empty: String(html`<div class="big">🍛</div><p>${t('No orders yet. Pick something tasty!')}</p>`) });
    T.badge('orders', orders.filter((o) => YK.ACTIVE.includes(o.status)).length);
  }
  YK.act('c.again', (b) => {
    const o = orders.find((x) => x.id === b.dataset.id); if (!o) return;
    cart = {}; let n = 0; (o.items || []).forEach((i) => { const it = itemById(i.id); if (it && YK.itemState(it) === 'ok') { cart[i.id] = i.qty; n++; } });
    cartRest = o.restaurant_id; saveCart();
    if (!n) { cart = {}; cartRest = null; saveCart(); return YK.toast(t('These dishes are not available right now'), 'err'); }
    redrawDishes(); requestQuote(); T.show('cart');
  });

  /* ---------------- rating + complaints ---------------- */
  YK.act('c.rate', (b) => {
    const o = orders.find((x) => x.id === b.dataset.id); if (!o) return;
    const w = YK.sheet(String(html`<h3>${t('Rate your order')} ${o.order_no}</h3>
      <div class="sec-mini">${t('Kitchen')} · ${o.rest_name}</div>${YK.starInput('rv-k', 0)}
      ${o.rider_id ? html`<div class="sec-mini mt">${t('Delivery rider')}</div>${YK.starInput('rv-r', 0)}` : ''}
      <div class="sec-mini mt">${t('Dishes (optional)')}</div>
      ${(o.items || []).map((i, n) => html`<div class="row between gap rvi"><span>${i.name}</span><span class="stars-sm">${YK.starInput('rv-i-' + n, 0)}</span></div>`)}
      <label class="fld mt"><span>${t('Comment for the kitchen (optional)')}</span><textarea id="rv-c" rows="2" maxlength="400"></textarea></label>
      ${o.rider_id ? html`<label class="fld"><span>${t('Comment for the rider (optional)')}</span><input id="rv-rc" maxlength="400"></label>` : ''}
      <button class="btn block lg" data-send>${t('Submit rating')}</button>`));
    w.addEventListener('click', async (e) => {
      const s = e.target.closest('[data-send]'); if (!s) return;
      const k = +$('#rv-k', w).dataset.value; if (!k) return YK.toast(t('Please give the kitchen 1 to 5 stars'), 'err');
      const rr = o.rider_id ? +$('#rv-r', w).dataset.value : 0;
      const its = (o.items || []).map((i, n) => ({ item_id: i.id, stars: +$('#rv-i-' + n, w).dataset.value })).filter((x) => x.stars > 0);
      s.disabled = true;
      try {
        await YK.rpc('submit_review', { p_order: o.id, p_kitchen: k, p_rider: rr || null, p_comment: $('#rv-c', w).value.trim(), p_rider_comment: o.rider_id ? $('#rv-rc', w).value.trim() : '', p_items: its });
        w.close(); YK.toast(t('Thank you for rating!'), 'ok'); refresh();
      } catch (ex) { YK.toast(ex.message, 'err'); s.disabled = false; }
    });
  });
  YK.act('c.complain', (b) => {
    const o = orders.find((x) => x.id === b.dataset.id); if (!o) return;
    const w = YK.sheet(String(html`<h3>${t('Report a problem')} · ${o.order_no}</h3>
      <label class="fld"><span>${t('What is it about?')}</span><select id="cp-a"><option value="kitchen">${t('Food or kitchen')}</option><option value="rider">${t('Rider or delivery')}</option>
        <option value="payment">${t('Payment or refund')}</option><option value="other">${t('Something else')}</option></select></label>
      <label class="fld"><span>${t('Tell us what happened')}</span><textarea id="cp-t" rows="3" maxlength="500"></textarea></label>
      <div class="row gap mb"><button class="btn ghost grow" data-photo>📷 ${t('Add a photo (optional)')}</button><span class="small muted" id="cp-p">${t('Not added')}</span></div>
      <button class="btn block lg" data-send>${t('Send to Your Kitchen team')}</button>`));
    let photo = null;
    w.addEventListener('click', async (e) => {
      if (e.target.closest('[data-photo]')) { const f = await YK.pickFile('image/*'); if (f) { photo = f; YK.pickedLine($('#cp-p', w), f); } return; }
      const s = e.target.closest('[data-send]'); if (!s) return; s.disabled = true;
      try {
        let path = null;
        if (photo) path = (await YK.upload('reports', YK.me.id + '/rp-' + YK.uid() + '.jpg', photo, { max: 1200 })).path;
        await YK.rpc('file_complaint', { p_order: o.id, p_against: $('#cp-a', w).value, p_text: $('#cp-t', w).value, p_photo: path }); w.close(); YK.toast(t('We have received your complaint'), 'ok'); refresh(); }
      catch (ex) { YK.toast(ex.message, 'err'); s.disabled = false; }
    });
  });

  /* ---------------- live map (OpenStreetMap, only while a rider is on the way) ---------------- */
  function destroyMap() {
    clearInterval(mapTimer); mapTimer = null;
    if (mapObj) { try { mapObj.remove(); } catch (e) {} }
    mapObj = null; mapOrderId = null; mapMarks = {};
  }
  async function syncMap() {
    const o = orders.find((x) => x.status === 'picked_up'), card = $('#c-map');
    if (!o) { card.hidden = true; destroyMap(); return; }
    if (T.cur !== 'orders') { card.hidden = false; $('#c-map-t').textContent = o.order_no; return; }
    card.hidden = false; $('#c-map-t').textContent = o.order_no;
    if (mapOrderId === o.id && mapObj) { mapObj.invalidateSize(); return; }
    destroyMap(); mapOrderId = o.id;
    try {
      const L = await YK.loadMap();
      if (mapOrderId !== o.id || T.cur !== 'orders') return;
      const box = $('#c-map-box'); box.innerHTML = '';
      mapObj = L.map(box, { zoomControl: false, attributionControl: true }).setView([22.5, 78.9], 5);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapObj);
      const icon = (e) => L.divIcon({ html: e, className: 'mk', iconSize: [34, 34], iconAnchor: [17, 17] });
      mapMarks.mk = icon;
      try {
        const c = await YK.db(YK.sb.from('order_contacts').select('lat,lng').eq('order_id', o.id));
        if (c[0] && c[0].lat != null) { mapMarks.dest = L.marker([c[0].lat, c[0].lng], { icon: icon('🏠') }).addTo(mapObj); mapObj.setView([c[0].lat, c[0].lng], 15); }
      } catch (e) {}
      mapMarks.L = L;
      await pollLoc();
      mapTimer = setInterval(pollLoc, 15000);
    } catch (e) { card.hidden = true; destroyMap(); }
  }
  async function pollLoc() {
    if (!mapObj || !mapOrderId) return;
    let loc = null;
    try { loc = await YK.rpc('order_rider_location', { p_order: mapOrderId }); } catch (e) {}
    const s = $('#c-map-s');
    if (!loc) { s.textContent = t('Waiting for the rider’s location…'); return; }
    const ll = [loc.lat, loc.lng];
    if (mapMarks.rider) mapMarks.rider.setLatLng(ll);
    else mapMarks.rider = mapMarks.L.marker(ll, { icon: mapMarks.mk('🛵') }).addTo(mapObj);
    if (mapMarks.dest) mapObj.fitBounds(mapMarks.L.latLngBounds([ll, mapMarks.dest.getLatLng()]), { padding: [40, 40], maxZoom: 16 });
    else mapObj.setView(ll, 16);
    s.textContent = t('Updated {x}', { x: YK.fmt.time(loc.at) });
  }

  /* ================= ACCOUNT ================= */
  function renderTrust() {
    const need = YK.set('trust_after', 3), have = YK.me.delivered_count || 0, ok = have >= need;
    $('#me-trust').innerHTML = String(html`<div class="bold">${ok ? '✅ ' + t('Cash on delivery unlocked') : '🔒 ' + t('Cash on delivery locked')}</div>
      <p class="muted small">${ok ? t('Thanks for being a trusted customer! Refusing a delivered order locks this again.') : t('Complete {n} orders paid by UPI to unlock cash on delivery. Delivered so far: {h}.', { n: need, h: have })}</p>
      <div class="prog"><i style="transform:scaleX(${Math.min(1, have / need)})"></i></div>`);
  }
  function renderPrefs() {
    const th = YK.theme();
    $('#me-prefs').innerHTML = String(html`<div class="sec-mini">${t('Language')}</div><div class="chips">
      ${YK.LANGS.map((l) => html`<button class="chip ${YK.lang === l[0] ? 'on' : ''}" data-act="c.lang" data-l="${l[0]}"><b>${l[1]}</b></button>`)}</div>
      <div class="sec-mini">${t('Theme')}</div><div class="chips">
      ${[['light', '☀️ ' + t('Light')], ['dark', '🌙 ' + t('Dark')], ['auto', '🌓 ' + t('Auto')]].map((x) => html`<button class="chip ${th === x[0] ? 'on' : ''}" data-act="c.theme" data-m="${x[0]}"><b>${x[1]}</b></button>`)}</div>`);
  }
  YK.act('c.lang', (b) => { if (b.dataset.l !== YK.lang) YK.setLang(b.dataset.l); });
  YK.act('c.delacct', async () => {
    const v = await YK.ask(t('Delete my account'), t('This erases your name, phone, Gmail and addresses. Past orders stay without your name. You cannot get the welcome reward again. Type DELETE to confirm.'), t('Delete forever'), 'DELETE');
    if (v === null) return;
    if (v.trim() !== 'DELETE') throw new Error(t('Type DELETE in capital letters to confirm'));
    await YK.rpc('delete_my_account'); await YK.sb.auth.signOut(); location.reload();
  });
  YK.act('c.theme', (b) => { YK.setTheme(b.dataset.m); renderPrefs(); });

  function renderAddrList() {
    const box = $('#me-addrs'); if (!box) return;
    box.innerHTML = addrs.length ? addrs.map((a) => String(html`<div class="addr-row"><div class="grow"><b>${t(a.label)}</b> ${a.is_default ? html`<span class="pill ok">${t('Main')}</span>` : ''}
      <div class="small">${a.line}</div><div class="small muted">${(zoneOf(a) || {}).name || ''}${a.lat != null ? ' · 📌' : ''}</div></div>
      <div class="col-btn"><button class="btn ghost sm" data-act="c.aedit" data-id="${a.id}">${t('Edit')}</button>
      ${a.is_default ? '' : html`<button class="linkbtn small" data-act="c.adef" data-id="${a.id}">${t('Make main')}</button>`}
      <button class="linkbtn small" style="color:var(--bad)" data-act="c.adel" data-id="${a.id}">${t('Delete')}</button></div></div>`)).join('')
      : `<p class="muted small">${esc(t('No saved address yet.'))}</p>`;
  }
  const esc = YK.esc;
  YK.act('c.aadd', async () => { const id = await YK.addressSheet({}); if (id) { await loadAddrs(); if (!addrId) addrId = id; afterAddrChange(); } });
  YK.act('c.aedit', async (b) => { const a = addrs.find((x) => x.id === b.dataset.id); const id = await YK.addressSheet({ address: a }); if (id) { await loadAddrs(); afterAddrChange(); } });
  YK.act('c.adef', async (b) => {
    const a = addrs.find((x) => x.id === b.dataset.id); if (!a) return;
    await YK.rpc('save_address', { p_id: a.id, p_label: a.label, p_line: a.line, p_landmark: a.landmark, p_zone: a.zone_id, p_lat: a.lat, p_lng: a.lng, p_maps_url: a.maps_url, p_default: true });
    await loadAddrs(); addrId = a.id; LS('yk-addr', a.id); afterAddrChange();
  });
  YK.act('c.adel', async (b) => {
    if (!(await YK.confirm(t('Delete this address?'), t('You can add it again any time.'), t('Delete'), true))) return;
    await YK.rpc('delete_address', { p_id: b.dataset.id }); if (addrId === b.dataset.id) { addrId = null; LS('yk-addr', null); }
    await loadAddrs(); afterAddrChange();
  });
  YK.act('c.save', async () => {
    const n = $('#m-name').value.trim();
    if (n.length < 2) throw new Error(t('Please enter your name'));
    const mail = $('#m-email').value.trim(), alt = $('#m-alt').value.trim();
    if (!/^[a-z0-9.]{6,30}@gmail\.com$/.test(mail)) throw new Error(t('Use your Gmail address in small letters, like name@gmail.com'));
    if (alt && !/^\d{10}$/.test(alt)) throw new Error(t('Alternative number must be exactly 10 digits (numbers only)'));
    await YK.rpc('save_profile', { p_name: n, p_email: mail, p_alt_phone: alt, p_dob: $('#m-dob').value || null, p_gender: $('#m-gen').value || YK.me.gender });
    await YK.refreshMe(); YK.toast(mail !== (YK.me.email || '') ? t('Saved. Please confirm your new Gmail next time you log in.') : t('Saved'), 'ok'); renderTop(); renderCartDyn();
  });
  function renderMe() {
    const p = $('#me-profile'); if (!p) return;
    if (document.activeElement && p.contains(document.activeElement)) return; // never overwrite what the person is typing
    p.innerHTML = String(html`<h3>${YK.me.name}</h3><div class="muted small mb">+91 ${YK.me.phone}</div>
      <label class="fld"><span>${t('Your name')}</span><input id="m-name" maxlength="60" value="${YK.me.name}"></label>
      <label class="fld"><span>${t('Gmail')} ${YK.me.email_verified ? '✓' : ''}</span><input id="m-email" type="email" maxlength="60" autocapitalize="none" value="${YK.me.email || ''}"></label>
      <label class="fld"><span>${t('Alternative number (optional)')}</span><input id="m-alt" type="tel" inputmode="numeric" maxlength="10" value="${YK.me.alt_phone || ''}"></label>
      <div class="grid2"><label class="fld"><span>${t('Gender')}</span><select id="m-gen">${[['male', 'Male'], ['female', 'Female'], ['other', 'Other']].map((g) => html`<option value="${g[0]}" ${YK.me.gender === g[0] ? 'selected' : ''}>${t(g[1])}</option>`)}</select></label>
        <label class="fld"><span>${t('Date of birth')}</span><input id="m-dob" type="date" value="${YK.me.dob || ''}"></label></div>
      <button class="btn block" data-act="c.save">${t('Save')}</button>`);
  }

  /* ================= DATA ================= */
  async function loadAddrs() { addrs = await YK.db(YK.sb.from('addresses').select('*').eq('user_id', YK.me.id).order('created_at')); if (addrId && !addrs.some((a) => a.id === addrId)) addrId = null; }
  const TOAST = { confirmed: 'Payment confirmed ✓', accepted: 'Kitchen accepted your order 👨‍🍳', ready: 'Your food is ready!', picked_up: 'Rider is on the way 🛵', delivered: 'Delivered. Enjoy! 😋', rejected: 'Kitchen could not take your order', cancelled: 'Order cancelled' };
  async function refresh() {
    const [r, i, o, a, cp, cm, rv] = await Promise.all([
      YK.db(YK.sb.from('restaurants').select('*').order('sort_order').order('name')),
      YK.db(YK.sb.from('menu_items').select('*').order('sort_order').order('created_at')),
      YK.db(YK.sb.from('orders').select('*').eq('customer_id', YK.me.id).order('created_at', { ascending: false }).limit(30)),
      YK.db(YK.sb.from('addresses').select('*').eq('user_id', YK.me.id).order('created_at')),
      YK.db(YK.sb.from('coupons').select('*')),
      YK.db(YK.sb.from('complaints').select('*').eq('customer_id', YK.me.id).order('created_at', { ascending: false })),
      YK.db(YK.sb.from('reviews').select('*').eq('customer_id', YK.me.id)),
    ]);
    rests = r; items = i; orders = o; addrs = a; coupons = cp; complaints = cm; reviews = rv; YK.state.rests = r;
    if (addrId && !addrs.some((x) => x.id === addrId)) addrId = null;
    loaded = true;
    // drop dishes that no longer exist from the cart
    let cut = false; Object.keys(cart).forEach((id) => { const it = itemById(id); if (!it || it.is_active === false) { delete cart[id]; cut = true; } });
    if (cut) { if (!Object.keys(cart).length) cartRest = null; saveCart(); }
    // OTP + rider info for live orders
    await Promise.all(o.filter((x) => ['accepted', 'ready', 'picked_up'].includes(x.status)).map(async (x) => {
      if (!otps[x.id]) otps[x.id] = await YK.rpc('get_my_otp', { p_order: x.id }).catch(() => null);
      if (x.rider_id && (!riders[x.id] || riders[x.id].rider !== x.rider_id)) riders[x.id] = { rider: x.rider_id, data: await YK.rpc('order_rider_info', { p_order: x.id }).catch(() => null) };
    }));
    // status-change notifications
    let changed = false;
    o.forEach((x) => {
      const was = prev[x.id];
      if (was && was !== x.status) {
        changed = true;
        const m = TOAST[x.status];
        if (m) { YK.toast(t(m), ['rejected', 'cancelled'].includes(x.status) ? 'err' : 'ok'); YK.chime(); YK.notify('Your Kitchen', t(m)); }
      }
      prev[x.id] = x.status;
    });
    if (changed || meDelivered === null) { try { await YK.refreshMe(); } catch (e) {} }
    if (meDelivered !== YK.me.delivered_count) { meDelivered = YK.me.delivered_count; renderTrust(); }
    firstLoad = false;
    renderTop(); renderCats(); renderOffers(); renderLists(); if (viewRest) renderKPage(true);
    renderBar(); renderOrders(); renderCartDyn(); renderAddrList(); renderMe(); syncMap();
    if (cartLines().length && !quote && !quoteErr) requestQuote();
  }

  function renderBar() {
    const n = cartCount(), bar = $('#c-bar');
    $('#c-bar-t').textContent = t('{n} items · {m}', { n, m: money(cartMrp()) });
    bar.hidden = !n || (T && T.cur === 'cart');
  }

  /* ================= MOUNT ================= */
  function mount(el) {
    root = el; loadCart();
    T = YK.tabs(root, [{ id: 'home', label: t('Home'), icon: '🏠' }, { id: 'cart', label: t('Cart'), icon: '🛒' }, { id: 'orders', label: t('Orders'), icon: '📦' }, { id: 'me', label: t('Account'), icon: '👤' }], 'home');

    T.panel('home').innerHTML = String(html`<div id="c-hmain">
      <div class="hm-top"><small id="c-greet" class="muted"></small>
        <button class="addr-chip" data-act="c.addr"><span class="pin">📍</span><span id="c-chip-t" class="chip-t"></span><span class="caret">▾</span></button></div>
      <div class="hm-srch"><label class="srch"><span>🔍</span><input id="c-q" type="search" placeholder="${t('Search dishes or kitchens')}" autocomplete="off"></label>
        <div class="vegseg" id="c-veg" data-idx="0"><i></i><button data-act="c.veg" data-v="all">${t('All')}</button><button data-act="c.veg" data-v="veg"><span class="veg"></span>${t('Veg')}</button><button data-act="c.veg" data-v="non"><span class="veg nv"></span>${t('Non-veg')}</button></div></div>
      <div id="c-bday"></div>
      <div id="c-ann"></div><div id="c-sug"></div>
      <div id="c-tiles"></div>
      <div id="c-cats" class="hscroll cats"></div>
      <div id="c-offers-w" hidden><div class="sec-title">${t('Offers for you')}</div><div id="c-offers" class="hscroll"></div></div>
      <div id="c-list-title" class="sec-title"></div>
      <div id="c-kitchens" class="list">${raw(YK.skeleton(3))}</div><div id="c-dishes" class="list" hidden></div></div>
      <div id="c-kpage" hidden></div>`);
    $('#c-q').addEventListener('input', (e) => { q = e.target.value; renderLists(); renderOffers(); });

    T.panel('cart').innerHTML = String(html`<div id="cart-empty"><div class="empty"><div class="big">🛒</div><p>${t('Your cart is empty')}</p><button class="btn mt" data-act="c.gohome">${t('Browse kitchens')}</button></div></div>
      <div id="cart-full" hidden><h2>${t('Your cart')}</h2><p class="muted mb" id="cart-rest"></p>
        <div class="card" id="cart-lines"></div><div class="card" id="cart-addr"></div><div class="card" id="cart-contact"></div>
        <div class="card" id="cart-sched"></div>
        <div class="card"><label class="fld"><span>${t('Note for the kitchen')}</span><input id="c-note" maxlength="200" placeholder="${t('Less spicy, no onion…')}"></label>
          <label class="fld" style="margin:0"><span>${t('Message for the rider')}</span><input id="c-msg" maxlength="200" placeholder="${t('Call at the gate, 2nd floor…')}"></label></div>
        <div class="card"><div class="sec-mini">🎟️ ${t('Have a coupon?')}</div><div class="row gap"><input id="c-cpn" maxlength="20" placeholder="CODE" style="text-transform:uppercase">
          <button class="btn sm" data-act="c.cpnapply">${t('Apply')}</button><button class="btn ghost sm" id="c-cpn-x" data-act="c.cpnclear" hidden>✕</button></div><div class="chips mt" id="cart-cpn-chips"></div></div>
        <div class="card bill" id="cart-bill"></div><div id="cart-err-w" hidden><p class="err" id="cart-err" role="alert"></p></div>
        <div id="cart-pay"></div>
        <button class="btn block lg mt" id="c-place" data-act="c.place" disabled>${t('Place order')}</button></div>`);
    T.panel('cart').addEventListener('change', (e) => {
      if (e.target.name === 'pay') { payChoice = e.target.value; updatePlace(); }
      if (e.target.name === 'cp') contactPref = e.target.value;
    });

    T.panel('orders').innerHTML = String(html`<h2>${t('My orders')}</h2>
      <div class="card mapcard" id="c-map" hidden><div class="row between"><b>📍 ${t('Live tracking')} <span id="c-map-t" class="muted"></span></b><span class="small muted" id="c-map-s"></span></div><div id="c-map-box"></div></div>
      <div class="list" id="c-orders">${raw(YK.skeleton(3))}</div>`);

    T.panel('me').innerHTML = String(html`<h2>${t('My account')}</h2>
      <div class="card" id="me-trust"></div><div class="card" id="me-profile"></div>
      <div class="card"><div class="row between mb"><h3 style="margin:0">${t('My addresses')}</h3><button class="btn sm" data-act="c.aadd">＋ ${t('Add')}</button></div><div id="me-addrs"></div></div>
      <div class="card" id="me-prefs"></div>
      ${YK.set('support_phone', '') ? html`<a class="btn ghost block mb" href="tel:${YK.set('support_phone', '')}">📞 ${t('Call Your Kitchen')}</a>` : ''}
      <div class="card"><h3>${t('Messages')}</h3><div id="me-inbox"></div></div>
      <div class="card" id="me-about"><h3>${t('About')}</h3><div class="small muted">${YK.set('business_name', 'Your Kitchen')} · ${t('Version')} ${YK.VERSION}</div>
        ${YK.set('support_email', '') ? html`<div class="small mt">✉️ <a href="mailto:${YK.set('support_email', '')}">${YK.set('support_email', '')}</a></div>` : ''}
        ${YK.set('support_phone', '') ? html`<div class="small">📞 ${YK.set('support_phone', '')}</div>` : ''}</div>
      <button class="btn ghost block mb" data-act="logout">${t('Log out')}</button>
      <button class="linkbtn small" style="color:var(--bad)" data-act="c.delacct">${t('Delete my account')}</button>`);

    document.body.insertAdjacentHTML('beforeend', '<div class="cartbar" id="c-bar" hidden data-act="c.gocart" role="button"><span id="c-bar-t"></span><span>' + esc(t('View cart')) + ' ›</span></div>');
    T.onShow = (id) => { if (id === 'cart') { renderCartDyn(); if (cartLines().length && !quote && !quoteErr) requestQuote(); } if (id === 'orders') syncMap(); renderBar(); };

    renderTop(); renderBday(); renderTrust(); renderPrefs(); renderMe(); renderAddrList();
    YK.act('c.gohome', () => T.show('home'));
    YK.rpc('claim_birthday_coupon').then((c) => { if (c && c.code) { birthday = c; renderBday(); } }).catch(() => {});
    stopLive = YK.live(['orders', 'menu_items', 'restaurants', 'reviews', 'complaints', 'coupons', 'zones'], refresh, 12000);
    return () => {
      if (stopLive) stopLive(); clearTimeout(qTimer); destroyMap();
      const b = $('#c-bar'); if (b) b.remove();
    };
  }

  /* ---------------- Hindi ---------------- */
  YK.addLang('hi', {
    'Good morning': 'सुप्रभात', 'Good afternoon': 'नमस्कार', 'Good evening': 'शुभ संध्या', 'Add delivery address': 'डिलीवरी का पता जोड़ें',
    'Happy Birthday, {n}!': 'जन्मदिन मुबारक, {n}!', 'A gift from us: {p}% off (up to {c}). Code': 'हमारी ओर से तोहफ़ा: {p}% छूट ({c} तक)। कोड', 'Use now': 'अभी इस्तेमाल करें', 'Dismiss': 'हटाएँ',
    'Birthday coupon added to your cart': 'जन्मदिन कूपन आपके कार्ट में जुड़ गया', 'Offers for you': 'आपके लिए ऑफ़र', '{p}% off above {m}': '{m} से ऊपर {p}% छूट', 'Code': 'कोड',
    'Coupon {c} will be applied in your cart': 'कूपन {c} आपके कार्ट में लगेगा', '{p}% OFF': '{p}% छूट', 'Closed now': 'अभी बंद', 'Opens at {x}': '{x} बजे खुलेगा', 'min': 'मिनट',
    'Out of stock': 'स्टॉक में नहीं', 'Available {w}': 'उपलब्ध {w}', 'from': 'से', 'Kitchens near you': 'आपके पास के किचन', 'No kitchens match this filter yet.': 'इस फ़िल्टर में अभी कोई किचन नहीं।',
    'Results for “{q}”': '“{q}” के नतीजे', 'Nothing found. Try another word.': 'कुछ नहीं मिला। दूसरा शब्द आज़माएँ।', 'Back': 'वापस', 'All': 'सभी', 'No dishes here for this filter.': 'इस फ़िल्टर में कोई डिश नहीं।',
    'This dish is not available right now': 'यह डिश अभी उपलब्ध नहीं है', 'Start a new cart?': 'नया कार्ट शुरू करें?', 'Your cart has dishes from another kitchen. One order can have one kitchen.': 'आपके कार्ट में दूसरे किचन की डिश हैं। एक ऑर्डर में एक ही किचन हो सकता है।',
    'Clear and add': 'खाली करके जोड़ें', 'Deliver to': 'डिलीवरी का पता', 'No saved address yet.': 'अभी कोई सेव पता नहीं।', 'Add new address': 'नया पता जोड़ें',
    'From {r}': '{r} से', 'Not available right now': 'अभी उपलब्ध नहीं', 'Remove': 'हटाएँ', 'Change': 'बदलें', 'Rider will call': 'राइडर इस नंबर पर कॉल करेगा', 'My number': 'मेरा नंबर',
    'Alternative number': 'दूसरा नंबर', 'Change alternative number': 'दूसरा नंबर बदलें', 'Add alternative number': 'दूसरा नंबर जोड़ें', 'A family member or neighbour (10 digits)': 'परिवार का सदस्य या पड़ोसी (10 अंक)',
    'Saved': 'सेव हो गया', 'Have a coupon?': 'कूपन है?', 'Apply': 'लगाएँ', 'Items': 'आइटम', 'You save on dishes': 'डिश पर बचत', 'Kitchen offer': 'किचन ऑफ़र', 'Coupon': 'कूपन', 'Delivery': 'डिलीवरी', 'Free': 'मुफ़्त', 'Total': 'कुल',
    'How will you pay?': 'भुगतान कैसे करेंगे?', 'Pay now by UPI': 'UPI से अभी भुगतान', 'GPay, PhonePe or Paytm. Pay {m} and enter the transaction ID.': 'GPay, PhonePe या Paytm से {m} दें और ट्रांज़ैक्शन ID डालें।',
    'Cash on delivery': 'कैश ऑन डिलीवरी', 'Pay {m} to the rider.': '{m} राइडर को दें।', 'Advance + cash': 'एडवांस + कैश', 'Pay {a} ({p}%) now by UPI, {r} in cash.': '{a} ({p}%) अभी UPI से, {r} कैश में दें।',
    'Place order': 'ऑर्डर करें', 'Place order · {m}': 'ऑर्डर करें · {m}', 'Add a delivery address to see the final bill.': 'फ़ाइनल बिल देखने के लिए डिलीवरी का पता जोड़ें।',
    'Order placed!': 'ऑर्डर हो गया!', 'Pay {m} for {n}': '{n} के लिए {m} दें', 'Pay within': 'भुगतान करें', 'The order is cancelled automatically if payment is not received.': 'भुगतान न मिलने पर ऑर्डर अपने आप रद्द हो जाएगा।',
    'Open UPI app': 'UPI ऐप खोलें', 'After paying, enter the UTR / transaction ID': 'भुगतान के बाद UTR / ट्रांज़ैक्शन ID डालें', 'I have paid': 'मैंने भुगतान कर दिया', 'Payment sent for checking': 'भुगतान जाँच के लिए भेजा गया',
    'The food is already cooked, so a cancellation fee of {f} applies.': 'खाना बन चुका है, इसलिए {f} रद्दीकरण शुल्क लगेगा।', 'This will cancel {n}.': 'यह {n} को रद्द कर देगा।', 'Cancel order?': 'ऑर्डर रद्द करें?', 'Cancel order': 'ऑर्डर रद्द करें', 'Order cancelled': 'ऑर्डर रद्द हो गया',
    'Placed': 'दिया गया', 'Accepted': 'स्वीकार', 'Cooking': 'बन रहा है', 'Ready': 'तैयार', 'On the way': 'रास्ते में', 'Delivered': 'पहुँच गया', 'Arriving in': 'पहुँचने में', 'Payment could not be verified. Try again.': 'भुगतान की पुष्टि नहीं हुई। दोबारा कोशिश करें।',
    'Pay {m}': '{m} दें', 'We are checking your payment (UTR {u}). Usually a minute or two.': 'हम आपका भुगतान जाँच रहे हैं (UTR {u})। आमतौर पर एक-दो मिनट लगते हैं।', 'Your rider': 'आपका राइडर', 'Your delivery partner': 'आपका डिलीवरी पार्टनर', 'Call rider': 'राइडर को कॉल करें',
    'Delivery OTP – tell it to the rider only when you receive the food:': 'डिलीवरी OTP – खाना मिलने पर ही राइडर को बताएँ:', 'Keep {m} cash ready for the rider.': 'राइडर के लिए {m} कैश तैयार रखें।', 'Delivered in {d} ✓': '{d} में पहुँचा ✓',
    'Refund of {m} {s}': '{m} का रिफ़ंड {s}', 'sent': 'भेज दिया गया', 'will be sent to your UPI': 'आपके UPI पर भेजा जाएगा', 'Cancel fee {m}': 'रद्दीकरण शुल्क {m}', 'How was your order?': 'आपका ऑर्डर कैसा रहा?', 'Your rating helps the kitchen and rider.': 'आपकी रेटिंग से किचन और राइडर को मदद मिलती है।',
    'Rate': 'रेटिंग दें', 'You rated': 'आपकी रेटिंग', 'Rider': 'राइडर', 'Your complaint': 'आपकी शिकायत', 'Resolved': 'हल हो गई', 'Open': 'खुली', 'Order again': 'दोबारा ऑर्डर करें', 'Report a problem': 'समस्या बताएँ',
    'No orders yet. Pick something tasty!': 'अभी कोई ऑर्डर नहीं। कुछ स्वादिष्ट चुनें!', 'These dishes are not available right now': 'ये डिश अभी उपलब्ध नहीं हैं', 'My orders': 'मेरे ऑर्डर', 'Live tracking': 'लाइव ट्रैकिंग',
    'Rate your order': 'अपने ऑर्डर को रेट करें', 'Kitchen': 'किचन', 'Delivery rider': 'डिलीवरी राइडर', 'Dishes (optional)': 'डिश (ज़रूरी नहीं)', 'Comment for the kitchen (optional)': 'किचन के लिए टिप्पणी (ज़रूरी नहीं)', 'Comment for the rider (optional)': 'राइडर के लिए टिप्पणी (ज़रूरी नहीं)',
    'Submit rating': 'रेटिंग भेजें', 'Please give the kitchen 1 to 5 stars': 'कृपया किचन को 1 से 5 स्टार दें', 'Thank you for rating!': 'रेटिंग देने के लिए धन्यवाद!', 'What is it about?': 'यह किस बारे में है?', 'Food or kitchen': 'खाना या किचन', 'Rider or delivery': 'राइडर या डिलीवरी',
    'Payment or refund': 'भुगतान या रिफ़ंड', 'Something else': 'कुछ और', 'Tell us what happened': 'बताएँ क्या हुआ', 'Send to Your Kitchen team': 'Your Kitchen टीम को भेजें', 'We have received your complaint': 'हमें आपकी शिकायत मिल गई',
    'Waiting for the rider’s location…': 'राइडर की लोकेशन का इंतज़ार…', 'Updated {x}': '{x} को अपडेट', 'Cash on delivery unlocked': 'कैश ऑन डिलीवरी चालू', 'Cash on delivery locked': 'कैश ऑन डिलीवरी बंद',
    'Thanks for being a trusted customer! Refusing a delivered order locks this again.': 'भरोसेमंद ग्राहक बनने के लिए धन्यवाद! पहुँचा हुआ ऑर्डर मना करने पर यह फिर बंद हो जाएगा।', 'Complete {n} orders paid by UPI to unlock cash on delivery. Delivered so far: {h}.': 'कैश ऑन डिलीवरी खोलने के लिए UPI से {n} ऑर्डर पूरे करें। अब तक पहुँचे: {h}।',
    'Language': 'भाषा', 'Theme': 'थीम', 'Light': 'लाइट', 'Dark': 'डार्क', 'Auto': 'ऑटो', 'Main': 'मुख्य', 'Edit': 'बदलें', 'Make main': 'मुख्य बनाएँ', 'Delete': 'हटाएँ', 'Delete this address?': 'यह पता हटाएँ?', 'You can add it again any time.': 'आप इसे कभी भी दोबारा जोड़ सकते हैं।',
    'Please enter your name': 'कृपया अपना नाम डालें', 'My account': 'मेरा खाता', 'My addresses': 'मेरे पते', 'Add': 'जोड़ें', 'Call Your Kitchen': 'Your Kitchen को कॉल करें', 'Log out': 'लॉग आउट', 'View cart': 'कार्ट देखें', '{n} items · {m}': '{n} आइटम · {m}',
    'Search dishes or kitchens': 'डिश या किचन खोजें', 'Your cart is empty': 'आपका कार्ट खाली है', 'Browse kitchens': 'किचन देखें', 'Your cart': 'आपका कार्ट', 'Note for the kitchen': 'किचन के लिए नोट', 'Less spicy, no onion…': 'कम मसालेदार, प्याज़ नहीं…',
    'Message for the rider': 'राइडर के लिए संदेश', 'Call at the gate, 2nd floor…': 'गेट पर कॉल करें, दूसरी मंज़िल…', 'Home': 'होम', 'Cart': 'कार्ट', 'Orders': 'ऑर्डर', 'Account': 'खाता', 'Payment confirmed ✓': 'भुगतान की पुष्टि ✓',
    'Kitchen accepted your order 👨‍🍳': 'किचन ने आपका ऑर्डर स्वीकार किया 👨‍🍳', 'Your food is ready!': 'आपका खाना तैयार है!', 'Rider is on the way 🛵': 'राइडर रास्ते में है 🛵', 'Delivered. Enjoy! 😋': 'पहुँच गया। आनंद लें! 😋', 'Kitchen could not take your order': 'किचन आपका ऑर्डर नहीं ले सका', 'Order cancelled ': 'ऑर्डर रद्द'
  });

  return { mount };
})();

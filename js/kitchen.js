/* Kitchen app V2 - one person can run several kitchens. Kitchens never see customer details. */
YK.views.kitchen = (function () {
  'use strict';
  const { html, $, fmt } = YK;
  const t = (s, v) => YK.t(s, v);
  let T, stopLive, alarm = null, refresh, tick = null;
  let ids = [], rests = [], orders = [], items = [], reqs = [], payouts = [], reviews = [];
  let filter = 'all', menuRest = null, known = null;
  let codes = {}, riders = {}, replies = [], kyc = null, kFiles = { id: null, selfie: null }, kPin = null;

  const rname = (id) => (rests.find((r) => r.id === id) || {}).name || '';
  const mine = (id) => id === 'all' || ids.includes(id);
  const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
  const time5 = (s) => (s ? String(s).slice(0, 5) : '');

  /* ================= ORDERS ================= */
  let cooks = {};                                             // restaurant id -> true when I am a cook of that cloud kitchen
  const isCook = (o) => !!cooks[o.restaurant_id];
  const mineItems = (o) => (isCook(o) ? (o.items || []).filter((i) => i.maker === YK.me.id) : o.items || []);
  const dayLbl = (ts) => { const ist = (x) => new Date(new Date(x).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10), k = ist(ts);
    return (k === ist(Date.now()) ? t('Today') : k === ist(Date.now() + 864e5) ? t('Tomorrow') : fmt.date(ts)) + ', ' + fmt.time(ts); };
  const blocked = () => String(YK.set('kitchen_kyc_required', false)) === 'true' && YK.me.kitchen_status !== 'approved';
  const rinfo = (o) => {
    const r = (riders[o.id] || {}).d;
    if (!o.rider_id) return html`<button class="btn ghost sm mt" data-act="k.assign" data-id="${o.id}">🛵 ${t('Choose a rider')}</button>`;
    if (!r) return html`<div class="small muted mt">🛵 ${t('Rider assigned')}</div>`;
    return html`<div class="row gap mt ridline">${r.photo ? html`<img class="avatar" src="${r.photo}" alt="">` : html`<span class="avatar">🛵</span>`}
      <div class="grow"><b>${r.name || t('Rider')}</b>${r.count > 0 ? html` <span class="small">★ ${Number(r.rating).toFixed(1)}</span>` : ''}</div>
      <a class="btn ghost sm" href="tel:${r.phone}">📞 ${t('Call')}</a></div>`;
  };
  const codeBox = (o) => codes[o.id] ? html`<div class="pickcode mt"><small>${t('Pickup code. Show it to the rider')}</small><b>${codes[o.id]}</b></div>` : '';
  const chat = (o) => (o.rider_id ? YK.raw(YK.chatHtml(o.id, 'kitchen', replies)) : '');
  function orderCard(o) {
    const multi = ids.length > 1;
    const pay = o.payment_method === 'upi' ? t('Paid online') : o.payment_method === 'cod' ? t('Cash on delivery') : t('Part paid online');
    const food = o.subtotal - o.offer_discount;
    const head = html`<div class="row between"><div><b>${o.order_no}</b> <span class="muted small">· ${fmt.time(o.created_at)}</span>
        ${multi ? html`<span class="pill info">${o.rest_name}</span>` : ''}</div>${YK.pill(o)}</div>
      ${o.scheduled_for ? html`<div class="note mt">🗓 ${t('Scheduled for')} <b>${dayLbl(o.scheduled_for)}</b></div>` : ''}
      <div class="mt">${mineItems(o).map((i) => html`<div class="row gap dl"><span class="veg ${i.veg ? '' : 'nv'}"></span><b>${i.qty}×</b><span>${i.name}</span></div>`)}</div>
      ${o.kitchen_note ? html`<div class="note mt">📝 ${o.kitchen_note}</div>` : ''}`;
    if (o.status === 'confirmed') {
      const r = rests.find((x) => x.id === o.restaurant_id) || {};
      const opts = [...new Set([10, 15, 20, 30, 45, r.prep_minutes].filter(Boolean))].sort((a, b) => a - b);
      return html`${head}
        <div class="row between small mt"><span class="muted">${pay} · ${t('Food')} ${fmt.money(food)}</span><span>${t('Waiting')} <b class="timer" data-since="${o.confirmed_at || o.created_at}"></b></span></div>
        <div class="small muted mt">${t('Accept and set cooking time:')}</div>
        ${blocked() ? html`<div class="note mt">🔒 ${t('Your kitchen papers are not approved yet. Send them in the Papers tab.')}</div>` : html`<div class="row gap wrap mt">${opts.map((m) => html`<button class="btn lg ${m === r.prep_minutes ? '' : 'ghost'}" data-act="k.acc" data-id="${o.id}" data-min="${m}">${m} ${t('min')}</button>`)}</div>`}
        <button class="btn ghost sm mt" data-act="k.rej" data-id="${o.id}">${t('Reject')}</button>`;
    }
    if (o.status === 'accepted') return html`${head}
      <div class="row between mt"><span class="muted small">${t('Cooking, due')} ${fmt.time(o.promised_at)}</span><span class="timer big" data-until="${o.promised_at}"></span></div>
      <div class="row gap mt"><button class="btn ok lg grow" data-act="k.ready" data-id="${o.id}">✓ ${isCook(o) ? t('My dishes are ready') : t('Food is ready')}</button>
      <button class="btn ghost sm" data-act="k.rej" data-id="${o.id}">${t('Reject')}</button></div>${codeBox(o)}${rinfo(o)}${chat(o)}`;
    if (o.status === 'ready') return html`${head}
      <div class="row between mt"><span class="small">${o.rider_id ? '🛵 ' + t('Rider assigned') : '⏳ ' + t('Waiting for a rider')}</span>
      <span class="small">${t('Ready')} <b class="timer" data-since="${o.ready_at}"></b> ${t('ago')}</span></div>${codeBox(o)}${rinfo(o)}${chat(o)}`;
    return html`${head}<div class="small muted mt">🛵 ${t('Out for delivery')}</div>${rinfo(o)}`;
  }

  function renderOrders() {
    const visible = orders.filter((o) => (filter === 'all' || o.restaurant_id === filter) && (!isCook(o) || mineItems(o).length));
    const act = visible.filter((o) => ['confirmed', 'accepted', 'ready', 'picked_up'].includes(o.status));
    const groups = [['confirmed', 'k-new'], ['accepted', 'k-cook'], ['ready', 'k-ready'], ['picked_up', 'k-out']];
    groups.forEach(([st, id]) => {
      const list = act.filter((o) => o.status === st).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      YK.patchList($('#' + id), list, (o) => o.id, orderCard, { stateOf: (o) => (YK.isLate(o) ? 'late' : o.status === 'confirmed' ? 'new' : '') });
      $('#' + id + '-n').textContent = list.length;
      $('#' + id + '-w').hidden = !list.length;
    });
    $('#k-idle').hidden = act.length > 0;
    YK.chatLoad($('#k-cook-w').parentElement, 'kitchen');
    // chips with new-order counts
    const chips = $('#k-chips');
    chips.hidden = ids.length < 2;
    if (ids.length > 1) {
      const cnt = (id) => orders.filter((o) => o.status === 'confirmed' && (id === 'all' || o.restaurant_id === id)).length;
      chips.innerHTML = [{ id: 'all', name: t('All kitchens') }, ...rests].map((r) => String(html`<button class="chip ${r.id === filter ? 'on' : ''}" data-act="k.filter" data-id="${r.id}">
        <b>${r.name}</b>${cnt(r.id) ? html`<span class="pill bad">${cnt(r.id)} ${t('new')}</span>` : ''}</button>`)).join('');
    }
    // per-kitchen quick controls
    YK.patchList($('#k-ctrl'), rests.filter((r) => filter === 'all' || r.id === filter), (r) => r.id, (r) => html`<div class="row between gap">
        <div class="grow"><b>${r.name}</b><div class="small muted">${r.is_open ? t('Open for orders') : t('Closed')} · ${t('Usual cooking time')}: ${r.prep_minutes} ${t('min')}</div></div>
        <button class="btn ${r.rush_extra ? '' : 'ghost'} sm" data-act="k.rush" data-id="${r.id}">🔥 ${r.rush_extra ? t('Busy +{n} min', { n: r.rush_extra }) : t('Busy mode')}</button>
        <button class="btn ghost sm" data-act="k.prep" data-id="${r.id}">⏱ ${t('Change')}</button>
        <label class="switch" title="${t('Open for orders')}"><input type="checkbox" data-act="k.open" data-id="${r.id}" ${r.is_open ? 'checked' : ''}><i></i></label></div>`,
      { cls: 'card kctl' });

    const allNew = orders.filter((o) => o.status === 'confirmed');
    T.badge('orders', allNew.length);
    const hasNew = allNew.length > 0;
    if (hasNew && !alarm) { YK.chime('alarm'); alarm = setInterval(() => YK.chime('alarm'), 8000); }
    if (!hasNew && alarm) { clearInterval(alarm); alarm = null; }
    const ns = new Set(allNew.map((o) => o.id));
    if (known) allNew.forEach((o) => { if (!known.has(o.id)) { YK.toast('🔔 ' + t('New order') + ' ' + o.order_no, 'ok'); YK.notify(t('New order') + ' ' + o.order_no, YK.itemsText(o)); } });
    known = ns;
  }
  YK.act('k.filter', (b) => { filter = b.dataset.id; renderOrders(); });
  YK.act('k.acc', async (b) => {
    const o = orders.find((x) => x.id === b.dataset.id); if (!o) return;
    const ok = await YK.confirm(t('Accept order') + ' ' + o.order_no + '?', t('You will cook this in {n} minutes. The customer and rider will see this time.', { n: b.dataset.min }) + ' ' + YK.itemsText(o), t('Yes, accept'));
    if (!ok) return;
    await YK.rpc('kitchen_accept', { p_order: b.dataset.id, p_minutes: +b.dataset.min }); YK.toast(t('Accepted') + ' · ' + b.dataset.min + ' ' + t('min'), 'ok'); refresh();
  });
  YK.act('k.assign', async (b) => {
    const id = b.dataset.id, list = await YK.rpc('available_riders');
    const w = YK.sheet(String(html`<h3>${t('Choose a rider')}</h3>${list.length ? '' : html`<p class="muted">${t('No rider is available now. Riders can also take this order themselves.')}</p>`}
      ${list.map((r) => html`<div class="row gap ridline mb">${r.photo ? html`<img class="avatar" src="${r.photo}" alt="">` : html`<span class="avatar">🛵</span>`}
        <div class="grow"><b>${r.name || t('Rider')}</b><div class="small muted">${r.count > 0 ? '★ ' + Number(r.rating).toFixed(1) + ' · ' : ''}${r.busy} ${t('active')}</div></div>
        <button class="btn sm" data-pick="${r.id}">${t('Assign')}</button></div>`)}`));
    w.addEventListener('click', async (e) => {
      const pb = e.target.closest('[data-pick]'); if (!pb) return; pb.disabled = true;
      try { await YK.rpc('kitchen_assign_rider', { p_order: id, p_rider: pb.dataset.pick }); w.close(); YK.toast(t('Rider assigned'), 'ok'); refresh(); }
      catch (ex) { pb.disabled = false; YK.toast(ex.message, 'err'); }
    });
  });
  YK.act('k.ready', async (b) => { await YK.rpc('kitchen_ready', { p_order: b.dataset.id }); YK.toast(t('Marked ready'), 'ok'); refresh(); });
  YK.act('k.rej', async (b) => {
    const why = await YK.ask(t('Reject order'), t('Reason (shown to customer)'), t('Reject'), t('Out of stock / closing'));
    if (why === null) return;
    await YK.rpc('kitchen_reject', { p_order: b.dataset.id, p_reason: why }); YK.toast(t('Order rejected')); refresh();
  });
  YK.act('k.open', async (b) => { await YK.rpc('kitchen_set_open', { p_rest: b.dataset.id, p_open: b.checked }); refresh(); });
  YK.act('k.rush', async (b) => {
    const r = rests.find((x) => x.id === b.dataset.id); if (!r) return;
    const v = await YK.ask(t('Busy mode'), t('Extra minutes to show customers (0 turns it off)'), t('Save'), String(r.rush_extra || 15));
    if (v === null) return;
    const m = parseInt(v, 10); if (!(m >= 0 && m <= 90)) throw new Error(t('Enter 0 to 90 minutes'));
    await YK.rpc('kitchen_set_rush', { p_rest: r.id, p_extra: m }); YK.toast(m ? t('Busy mode on') : t('Busy mode off'), 'ok'); refresh();
  });
  YK.act('k.prep', async (b) => {
    const r = rests.find((x) => x.id === b.dataset.id); if (!r) return;
    const v = await YK.ask(t('Usual cooking time'), t('Minutes shown to customers'), t('Save'), String(r.prep_minutes));
    if (v === null) return;
    const m = parseInt(v, 10);
    if (!(m >= 5 && m <= 120)) throw new Error(t('Enter 5 to 120 minutes'));
    await YK.rpc('kitchen_set_prep', { p_rest: r.id, p_min: m }); YK.toast(t('Saved'), 'ok'); refresh();
  });

  /* ================= MENU ================= */
  function dishRow(it) {
    const st = YK.itemState(it), win = YK.windowText(it.avail_from, it.avail_to);
    const badge = st === 'ok' ? html`<span class="pill ok">${t('Live now')}</span>` : st === 'out' ? html`<span class="pill bad">${t('Out of stock')}</span>`
      : html`<span class="pill warn">${t('Only')} ${win}</span>`;
    const cat = (YK.state.cats || []).find((c) => c.id === it.category_id);
    return html`<div class="dish">
      <div class="thumb">${YK.photo(it.image_url, it.name, cat ? cat.emoji : '🍽️')}</div>
      <div class="grow">
        <div class="row gap"><span class="veg ${it.veg ? '' : 'nv'}"></span><b>${it.name}</b></div>
        <div class="small">${it.discount_percent ? html`<s class="muted">${fmt.money(it.price)}</s> ` : ''}<b>${fmt.money(YK.effPrice(it))}</b>
          ${it.discount_percent ? html` <span class="pill gold">-${it.discount_percent}%</span>` : ''} ${YK.ratingChip(it)}</div>
        <div class="row gap wrap mt">${badge}${win && st === 'ok' ? html`<span class="pill info">🕐 ${win}</span>` : ''}</div>
        <div class="row gap wrap mt">
          <button class="btn ghost sm" data-act="k.win" data-id="${it.id}">🕐 ${t('Day / night time')}</button>
          <button class="btn ghost sm" data-act="k.edit" data-id="${it.id}">✎ ${t('Request change')}</button></div>
      </div>
      <label class="switch stock" title="${t('In stock')}"><input type="checkbox" data-act="k.stock" data-id="${it.id}" ${it.available ? 'checked' : ''}><i></i></label></div>`;
  }
  function renderMenu() {
    if (!menuRest || !ids.includes(menuRest)) menuRest = ids[0];
    const chips = $('#m-chips'); chips.hidden = ids.length < 2;
    if (ids.length > 1) chips.innerHTML = rests.map((r) => String(html`<button class="chip ${r.id === menuRest ? 'on' : ''}" data-act="k.mrest" data-id="${r.id}"><b>${r.name}</b></button>`)).join('');
    const r = rests.find((x) => x.id === menuRest) || {};
    $('#m-offer').innerHTML = String(html`<div class="row between gap"><div><b>${t('Kitchen offer')}</b><div class="small muted">${r.offer_percent ? (r.offer_text || r.offer_percent + '% ' + t('off')) : t('No offer running')}</div></div>
      <button class="btn ghost sm" data-act="k.offer">${t('Request offer')}</button></div>`);
    const its = items.filter((i) => i.restaurant_id === menuRest && i.is_active);
    const cats = [...(YK.state.cats || []), { id: '', name: t('Other'), emoji: '🍽️' }];
    const groups = cats.map((c) => ({ id: c.id || 'none', c, list: its.filter((i) => (i.category_id || '') === (c.id || '')) })).filter((g) => g.list.length);
    YK.patchList($('#m-list'), groups, (g) => g.id, (g) => html`<div class="grp-h">${g.c.emoji} ${g.c.name} <span class="muted small">(${g.list.length})</span></div>${g.list.map(dishRow)}`,
      { empty: '<p>' + YK.esc(t('No dishes yet. Tap “Suggest a new dish”.')) + '</p>' });
  }
  YK.act('k.mrest', (b) => { menuRest = b.dataset.id; renderMenu(); });
  YK.act('k.stock', async (b) => {
    const it = items.find((x) => x.id === b.dataset.id); if (!it) return;
    await YK.rpc('kitchen_set_item', { p_item: it.id, p_available: b.checked, p_from: it.avail_from, p_to: it.avail_to });
    it.available = b.checked; YK.toast(b.checked ? t('Back in stock') : t('Marked out of stock'), 'ok'); refresh();
  });

  function onSave(w, fn) {
    w.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-save]'); if (!b) return;
      b.disabled = true; b.classList.add('busy');
      try { await fn(); } catch (ex) { YK.toast(ex.message || String(ex), 'err'); b.disabled = false; b.classList.remove('busy'); }
    });
  }

  YK.act('k.win', (b) => {
    const it = items.find((x) => x.id === b.dataset.id); if (!it) return;
    const w = YK.sheet(String(html`<h3>${it.name}</h3><p class="muted small mb">${t('Show this dish only at certain hours (India time). Outside these hours customers see it as not available.')}</p>
      <div class="chips"><button class="chip" data-p="11:00|16:00"><b>☀️ ${t('Day menu')}</b><small class="muted">11 am – 4 pm</small></button>
        <button class="chip" data-p="18:00|23:30"><b>🌙 ${t('Night menu')}</b><small class="muted">6 pm – 11:30 pm</small></button>
        <button class="chip" data-p="|"><b>🔁 ${t('All day')}</b></button></div>
      <div class="row gap"><label class="fld grow"><span>${t('From')}</span><input type="time" id="w-from" value="${time5(it.avail_from)}"></label>
        <label class="fld grow"><span>${t('To')}</span><input type="time" id="w-to" value="${time5(it.avail_to)}"></label></div>
      <button class="btn block lg" data-save>${t('Save')}</button>`));
    w.addEventListener('click', (e) => {
      const p = e.target.closest('[data-p]'); if (!p) return;
      const [f, to] = p.dataset.p.split('|'); $('#w-from', w).value = f; $('#w-to', w).value = to;
    });
    onSave(w, async () => {
      const f = $('#w-from', w).value, to = $('#w-to', w).value;
      if (!!f !== !!to) throw new Error(t('Set both start and end time, or neither'));
      await YK.rpc('kitchen_set_item', { p_item: it.id, p_available: it.available, p_from: f || null, p_to: to || null });
      w.close(); YK.toast(t('Saved'), 'ok'); refresh();
    });
  });

  // new dish suggestion  /  change request for an existing dish
  function dishSheet(it, restId) {
    const isNew = !it; let file = null;
    const cats = (YK.state.cats || []).filter((c) => c.is_active);
    const w = YK.sheet(String(html`<h3>${t(isNew ? 'Suggest a new dish' : 'Request a change')}</h3>
      <p class="small muted mb">ℹ️ ${t('The manager will check this and approve it. After approval it goes live.')}</p>
      <label class="fld"><span>${t('Dish name')}</span><input id="d-name" maxlength="60" value="${it ? it.name : ''}"></label>
      <label class="fld"><span>${t('Short description')}</span><input id="d-desc" maxlength="120" value="${it ? it.description : ''}"></label>
      <div class="row gap"><label class="fld grow"><span>${t('Price')} (₹)</span><input id="d-price" type="number" inputmode="numeric" min="1" value="${it ? it.price : ''}"></label>
        <label class="fld grow"><span>${t('Discount')} %</span><input id="d-disc" type="number" inputmode="numeric" min="0" max="90" value="${it ? it.discount_percent : 0}"></label></div>
      <div class="row gap"><label class="fld grow"><span>${t('Type')}</span><select id="d-veg"><option value="1" ${!it || it.veg ? 'selected' : ''}>${t('Veg')}</option><option value="0" ${it && !it.veg ? 'selected' : ''}>${t('Non-veg')}</option></select></label>
        <label class="fld grow"><span>${t('Category')}</span><select id="d-cat"><option value="">${t('Other')}</option>${cats.map((c) => html`<option value="${c.id}" ${it && it.category_id === c.id ? 'selected' : ''}>${c.emoji} ${c.name}</option>`)}</select></label></div>
      ${isNew ? html`<div class="row gap"><label class="fld grow"><span>${t('Available from (optional)')}</span><input type="time" id="d-from"></label>
        <label class="fld grow"><span>${t('Until')}</span><input type="time" id="d-to"></label></div>` : ''}
      <div class="row gap mb"><div class="thumb big" id="d-prev">${YK.photo(it ? it.image_url : null, it ? it.name : '', '📷')}</div>
        <button type="button" class="btn ghost" data-photo>📷 ${t('Add photo (optional)')}</button></div>
      <label class="fld"><span>${t('Note for the manager (optional)')}</span><input id="d-note" maxlength="200"></label>
      <button class="btn block lg" data-save>${t('Send to manager')}</button>
      ${isNew ? '' : html`<button class="btn ghost block mt" data-remove>${t('Ask to remove this dish')}</button>`}`));
    const g = (id) => $('#' + id, w).value;
    w.addEventListener('click', async (e) => {
      if (e.target.closest('[data-photo]')) {
        const f = await YK.pickFile('image/*'); if (!f) return; file = f;
        $('#d-prev', w).innerHTML = ''; const im = document.createElement('img'); im.className = 'photo'; im.src = URL.createObjectURL(f); $('#d-prev', w).appendChild(im);
      }
      if (e.target.closest('[data-remove]')) {
        if (!(await YK.confirm(t('Ask to remove?'), t('The manager will remove {n} after checking.', { n: it.name }), t('Send request'), true))) return;
        try { await YK.rpc('kitchen_request', { p_rest: it.restaurant_id, p_kind: 'remove_item', p_item: it.id, p_payload: {}, p_note: g('d-note') }); w.close(); YK.toast(t('Request sent to manager'), 'ok'); refresh(); }
        catch (ex) { YK.toast(ex.message, 'err'); }
      }
    });
    onSave(w, async () => {
      const name = g('d-name').trim(), price = parseInt(g('d-price'), 10), disc = parseInt(g('d-disc') || '0', 10);
      if (!name) throw new Error(t('Enter the dish name'));
      if (!(price > 0)) throw new Error(t('Enter a valid price'));
      if (!(disc >= 0 && disc <= 90)) throw new Error(t('Discount must be 0 to 90'));
      let image_url = null;
      if (file) image_url = (await YK.upload('food', 'requests/' + YK.me.id + '/' + YK.uid() + '.jpg', file)).url;
      if (isNew) {
        const p = { name, description: g('d-desc').trim(), price, veg: g('d-veg') === '1', category_id: g('d-cat'), discount_percent: disc };
        if (image_url) p.image_url = image_url;
        if (g('d-from') || g('d-to')) { if (!(g('d-from') && g('d-to'))) throw new Error(t('Set both start and end time, or neither')); p.avail_from = g('d-from'); p.avail_to = g('d-to'); }
        await YK.rpc('kitchen_request', { p_rest: restId, p_kind: 'new_item', p_item: null, p_payload: p, p_note: g('d-note') });
      } else {
        const ch = {};
        if (name !== it.name) ch.name = name;
        if (g('d-desc').trim() !== (it.description || '')) ch.description = g('d-desc').trim();
        if (price !== it.price) ch.price = price;
        if (disc !== (it.discount_percent || 0)) ch.discount_percent = disc;
        if ((g('d-veg') === '1') !== it.veg) ch.veg = g('d-veg') === '1';
        if (g('d-cat') && g('d-cat') !== (it.category_id || '')) ch.category_id = g('d-cat');
        if (image_url) ch.image_url = image_url;
        const keys = Object.keys(ch);
        if (!keys.length) throw new Error(t('Change something first'));
        await YK.rpc('kitchen_request', { p_rest: it.restaurant_id, p_kind: keys.length === 1 && keys[0] === 'discount_percent' ? 'discount' : 'edit_item', p_item: it.id, p_payload: ch, p_note: g('d-note') });
      }
      w.close(); YK.toast(t('Request sent to manager'), 'ok'); refresh(); T.show('requests');
    });
  }
  YK.act('k.edit', (b) => { const it = items.find((x) => x.id === b.dataset.id); if (it) dishSheet(it, it.restaurant_id); });
  YK.act('k.new', () => dishSheet(null, menuRest));
  YK.act('k.offer', () => {
    const r = rests.find((x) => x.id === menuRest) || {};
    const w = YK.sheet(String(html`<h3>${t('Request a kitchen offer')}</h3><p class="small muted mb">ℹ️ ${t('The manager will check this and approve it. After approval it goes live.')}</p>
      <div class="row gap"><label class="fld grow"><span>${t('Discount')} %</span><input id="o-pct" type="number" inputmode="numeric" min="0" max="90" value="${r.offer_percent || 10}"></label>
        <label class="fld grow"><span>${t('On orders above')} ₹</span><input id="o-min" type="number" inputmode="numeric" min="0" value="${r.offer_min || 0}"></label></div>
      <label class="fld"><span>${t('Maximum discount')} ₹ (${t('0 = no limit')})</span><input id="o-cap" type="number" inputmode="numeric" min="0" value="${r.offer_cap || 0}"></label>
      <label class="fld"><span>${t('Text shown to customers')}</span><input id="o-text" maxlength="80" value="${r.offer_text || ''}" placeholder="10% off above ₹250"></label>
      <label class="fld"><span>${t('Note for the manager (optional)')}</span><input id="o-note" maxlength="200"></label>
      <button class="btn block lg" data-save>${t('Send to manager')}</button>`));
    const g = (id) => $('#' + id, w).value;
    onSave(w, async () => {
      const pct = parseInt(g('o-pct') || '0', 10);
      if (!(pct >= 0 && pct <= 90)) throw new Error(t('Discount must be 0 to 90'));
      await YK.rpc('kitchen_request', { p_rest: menuRest, p_kind: 'kitchen_offer', p_item: null,
        p_payload: { offer_percent: pct, offer_min: parseInt(g('o-min') || '0', 10), offer_cap: parseInt(g('o-cap') || '0', 10), offer_text: g('o-text').trim() }, p_note: g('o-note') });
      w.close(); YK.toast(t('Request sent to manager'), 'ok'); refresh(); T.show('requests');
    });
  });

  /* ================= REQUESTS ================= */
  const KIND = { new_item: 'New dish', edit_item: 'Dish change', discount: 'Discount change', remove_item: 'Remove dish', kitchen_offer: 'Kitchen offer', other: 'Other' };
  const ST = { pending: ['Waiting for manager', 'warn'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'bad'], cancelled: ['Cancelled', 'done'] };
  function summary(q) {
    const p = q.payload || {}, it = items.find((x) => x.id === q.item_id);
    if (q.kind === 'new_item') return (p.name || '') + (p.price ? ' · ' + fmt.money(p.price) : '');
    if (q.kind === 'kitchen_offer') return (p.offer_percent || 0) + '% · ' + t('above') + ' ' + fmt.money(p.offer_min || 0);
    if (q.kind === 'remove_item') return it ? it.name : '';
    return (it ? it.name + ': ' : '') + Object.keys(p).map((k) => (k === 'image_url' ? t('new photo') : k + ' ' + p[k])).join(', ');
  }
  function renderReqs() {
    YK.patchList($('#q-list'), reqs, (q) => q.id, (q) => html`<div class="row between"><div><b>${t(KIND[q.kind] || 'Other')}</b> <span class="muted small">· ${rname(q.restaurant_id)}</span></div>
        <span class="pill ${ST[q.status][1]}">${t(ST[q.status][0])}</span></div>
      <div class="small mt">${summary(q)}</div>${q.note ? html`<div class="small muted">“${q.note}”</div>` : ''}
      ${q.decision_note ? html`<div class="note mt">💬 ${q.decision_note}</div>` : ''}
      <div class="row between small muted mt"><span>${fmt.date(q.created_at)}, ${fmt.time(q.created_at)}</span>
      ${q.status === 'pending' && q.requested_by === YK.me.id ? html`<button class="btn ghost sm" data-act="k.qcancel" data-id="${q.id}">${t('Cancel request')}</button>` : ''}</div>`,
      { empty: '<p>' + YK.esc(t('No requests yet. Ask the manager for a new dish, a price change or an offer from the Menu tab.')) + '</p>' });
    T.badge('requests', reqs.filter((q) => q.status === 'pending').length);
  }
  YK.act('k.qcancel', async (b) => { await YK.rpc('kitchen_cancel_request', { p_id: b.dataset.id }); YK.toast(t('Request cancelled')); refresh(); });

  /* ================= EARNINGS ================= */
  function renderEarn() {
    const del = orders.filter((o) => o.status === 'delivered'), week = Date.now() - 7 * 864e5;
    const sum = (list) => ({ n: list.length, food: list.reduce((s, o) => s + o.subtotal - o.offer_discount, 0), com: list.reduce((s, o) => s + o.commission_amount, 0) });
    YK.patchList($('#e-cards'), rests, (r) => r.id, (r) => {
      const mineO = del.filter((o) => o.restaurant_id === r.id);
      const a = sum(mineO.filter((o) => YK.isToday(o.delivered_at))), b = sum(mineO.filter((o) => Date.parse(o.delivered_at) >= week)), c = sum(mineO.filter((o) => !o.kitchen_settled));
      const row = (label, s) => html`<tr><td>${label}</td><td>${s.n}</td><td>${fmt.money(s.food)}</td><td>${fmt.money(s.com)}</td><td><b>${fmt.money(s.food - s.com)}</b></td></tr>`;
      return html`<h3>${r.name}</h3><table><tr><th></th><th>${t('Orders')}</th><th>${t('Food')}</th><th>${t('Commission')}</th><th>${t('You get')}</th></tr>
        ${row(t('Today'), a)}${row(t('Last 7 days'), b)}${row(t('Waiting for payout'), c)}</table>`;
    });
    YK.patchList($('#e-pay'), payouts, (p) => p.id, (p) => html`<div class="row between"><div><b>${fmt.money(p.amount_paid)}</b> <span class="muted small">${rname(p.restaurant_id)}</span>
      <div class="small muted">${p.orders_count} ${t('orders')} · ${t('Food')} ${fmt.money(p.food_total)} − ${t('Commission')} ${fmt.money(p.commission)}</div></div>
      <span class="small muted">${fmt.date(p.paid_at)}</span></div>`, { empty: '<p>' + YK.esc(t('No payouts yet.')) + '</p>' });
    YK.patchList($('#e-rev'), reviews, (r) => r.id, (r) => html`<div class="row between"><span class="stars">${stars(r.kitchen_stars)}</span><span class="small muted">${rname(r.restaurant_id)} · ${fmt.date(r.created_at)}</span></div>
      ${r.comment ? html`<div class="small mt">“${r.comment}”</div>` : ''}`, { empty: '<p>' + YK.esc(t('No customer ratings yet.')) + '</p>' });
  }

  /* ================= PAPERS (kitchen KYC) ================= */
  function renderPapers() {
    const box = $('#p-box'); if (!box) return;
    const st = YK.me.kitchen_status || 'none', need = String(YK.set('kitchen_kyc_required', false)) === 'true';
    if (st === 'approved') { box.innerHTML = String(html`<div class="card gate"><div class="bigemoji">✅</div><h3>${t('Your kitchen papers are approved')}</h3></div>`); return; }
    if (st === 'submitted') { box.innerHTML = String(html`<div class="card gate"><div class="bigemoji">⏳</div><h3>${t('Your papers are being checked')}</h3><p class="muted">${t('The manager will approve them soon.')}</p></div>`); return; }
    if (box.dataset.shown === st) return;           // do not wipe a form the person is typing in
    box.dataset.shown = st;
    kFiles = { id: null, selfie: null }; kPin = null;
    box.innerHTML = String(html`<h2>${t('Kitchen papers')}</h2>
      <p class="small muted mb">${need ? t('The manager needs these before you can accept orders.') : t('The manager may ask for these. You can send them now.')}</p>
      ${st === 'rejected' ? html`<div class="note mb">❌ ${t('Your papers were not approved.')} ${kyc && kyc.admin_note ? kyc.admin_note : ''}<br>${t('Please correct and send again.')}</div>` : ''}
      <div class="card"><h3>1. ${t('Kitchen agreement')}</h3><div class="agree">${YK.set('kitchen_agreement', '')}</div>
        <label class="row gap mt"><input type="checkbox" id="kk-agree" class="chk"> <span><b>${t('I have read and I accept the agreement')}</b></span></label></div>
      <div class="card"><h3>2. ${t('Kitchen address')}</h3>
        <label class="fld"><span>${t('Full address')} *</span><textarea id="kk-home" rows="2" maxlength="300"></textarea></label>
        <div class="row gap"><button class="btn ghost grow" data-act="kk.gps">📍 ${t('Use my location now')}</button><span class="small muted" id="kk-pin">${t('Not added')}</span></div>
        <label class="fld mt"><span>${t('FSSAI licence number (if you have)')}</span><input id="kk-fssai" maxlength="30" inputmode="numeric"></label></div>
      <div class="card"><h3>3. ${t('Your ID and selfie')}</h3>
        <label class="fld"><span>${t('ID type')} *</span><select id="kk-idt">${YK.ID_TYPES.map((x) => '<option value="' + x[0] + '">' + YK.esc(t(x[1])) + '</option>').join('')}</select></label>
        <div class="row gap mb"><button class="btn ghost grow lg" data-act="kk.id">📄 ${t('Photo of ID')} *</button><span class="small muted" id="kk-a">${t('Not added')}</span></div>
        <div class="row gap"><button class="btn ghost grow lg" data-act="kk.selfie">🤳 ${t('Take selfie now')} *</button><span class="small muted" id="kk-s">${t('Not added')}</span></div></div>
      <button class="btn block lg" data-act="kk.send">${t('Send for approval')}</button>`);
  }
  YK.act('kk.gps', async () => { const g = await YK.getGPS(); kPin = g; $('#kk-pin').textContent = '✓ ' + g.lat.toFixed(4) + ', ' + g.lng.toFixed(4); });
  YK.act('kk.id', async () => { const f = await YK.pickFile('image/*'); if (!f) return; kFiles.id = f; YK.pickedLine($('#kk-a'), f); });
  YK.act('kk.selfie', async () => { const f = await YK.liveSelfie(); if (!f) return; kFiles.selfie = f; YK.pickedLine($('#kk-s'), f); });
  YK.act('kk.send', async () => {
    if (!$('#kk-agree').checked) throw new Error(t('Please accept the kitchen agreement'));
    if ($('#kk-home').value.trim().length < 10) throw new Error(t('Enter the full kitchen address'));
    if (!kPin) throw new Error(t('Set the kitchen location pin'));
    if (!kFiles.id) throw new Error(t('Add a photo of your ID'));
    if (!kFiles.selfie) throw new Error(t('Take your selfie now'));
    const k = YK.uid();
    const a = await YK.upload('kyc', YK.me.id + '/kid-' + k + '.jpg', kFiles.id, { max: 1400 });
    const s = await YK.upload('kyc', YK.me.id + '/kselfie-' + k + '.jpg', kFiles.selfie, { max: 1000 });
    const av = await YK.upload('avatars', YK.me.id + '/avatar-' + k + '.jpg', kFiles.selfie, { max: 360 });
    await YK.rpc('submit_kitchen_kyc', { p_home: $('#kk-home').value, p_lat: kPin.lat, p_lng: kPin.lng, p_id_type: $('#kk-idt').value, p_id_path: a.path, p_selfie_path: s.path,
      p_avatar_url: av.url, p_fssai: $('#kk-fssai').value, p_agree: true });
    YK.toast(t('Sent. The manager will check it.'), 'ok'); await YK.refreshMe(); $('#p-box').dataset.shown = ''; renderPapers();
  });

  /* ================= DATA ================= */
  async function loadIds() {
    const r = await YK.db(YK.sb.from('kitchen_staff').select('restaurant_id,cook').eq('user_id', YK.me.id));
    ids = r.map((x) => x.restaurant_id); cooks = {}; r.forEach((x) => { if (x.cook) cooks[x.restaurant_id] = true; });
  }
  refresh = async function () {
    if (!ids.length) return;
    const [rs, os, its, rq, po, rv] = await Promise.all([
      YK.db(YK.sb.from('restaurants').select('*').in('id', ids).order('name')),
      YK.db(YK.sb.from('orders').select('*').in('restaurant_id', ids).order('created_at', { ascending: false }).limit(300)),
      YK.db(YK.sb.from('menu_items').select('*').in('restaurant_id', ids).order('sort_order').order('created_at')),
      YK.db(YK.sb.from('change_requests').select('*').in('restaurant_id', ids).order('created_at', { ascending: false }).limit(60)),
      YK.db(YK.sb.from('kitchen_payouts').select('*').in('restaurant_id', ids).order('paid_at', { ascending: false }).limit(20)),
      YK.db(YK.sb.from('reviews').select('id,restaurant_id,kitchen_stars,comment,created_at').in('restaurant_id', ids).eq('hidden', false).order('created_at', { ascending: false }).limit(15)),
    ]);
    rests = rs; orders = os; items = its; reqs = rq; payouts = po; reviews = rv;
    await Promise.all(os.filter((o) => ['accepted', 'ready'].includes(o.status) && codes[o.id] === undefined).map(async (o) => { codes[o.id] = await YK.rpc('kitchen_pickup_code', { p_order: o.id }).catch(() => null); }));
    await Promise.all(os.filter((o) => o.rider_id && ['accepted', 'ready', 'picked_up'].includes(o.status) && (!riders[o.id] || riders[o.id].rid !== o.rider_id))
      .map(async (o) => { riders[o.id] = { rid: o.rider_id, d: await YK.rpc('kitchen_rider_info', { p_order: o.id }).catch(() => null) }; }));
    if (String(YK.set('kitchen_kyc_required', false)) === 'true') { await YK.refreshMe(); kyc = await YK.db(YK.sb.from('kitchen_kyc').select('*').eq('user_id', YK.me.id).maybeSingle()).catch(() => null); }
    renderPapers();
    renderOrders(); renderMenu(); renderReqs(); renderEarn();
  };

  function mount(root) {
    YK.keepAwake(true); YK.askNotify();
    T = YK.tabs(root, [{ id: 'orders', label: t('Orders'), icon: '🔔' }, { id: 'menu', label: t('Menu'), icon: '📋' },
      { id: 'requests', label: t('Requests'), icon: '📨' }, { id: 'papers', label: t('Papers'), icon: '🪪' }, { id: 'earnings', label: t('Earnings'), icon: '💰' }], 'orders');
    const sk = YK.raw(YK.skeleton(2));
    T.panel('orders').innerHTML = String(html`<div class="chips" id="k-chips" hidden></div><div id="k-ctrl"></div>
      <div id="k-idle" class="empty" hidden>😌 ${t('No orders right now.')}<br>${t('New orders will ring here.')}</div>
      <div id="k-new-w"><div class="sec-title">${t('New orders')} <b id="k-new-n">0</b></div><div id="k-new">${sk}</div></div>
      <div id="k-cook-w" hidden><div class="sec-title">${t('Cooking')} <b id="k-cook-n">0</b></div><div id="k-cook"></div></div>
      <div id="k-ready-w" hidden><div class="sec-title">${t('Ready for pickup')} <b id="k-ready-n">0</b></div><div id="k-ready"></div></div>
      <div id="k-out-w" hidden><div class="sec-title">${t('Out for delivery')} <b id="k-out-n">0</b></div><div id="k-out"></div></div>`);
    T.panel('menu').innerHTML = String(html`<div class="chips" id="m-chips" hidden></div><div class="card" id="m-offer"></div>
      <button class="btn block mb" data-act="k.new">＋ ${t('Suggest a new dish')}</button>
      <div class="note mb">ℹ️ ${t('You can switch dishes in or out of stock and set day / night timing yourself. Price, photo and offers are changed by the manager after you send a request.')}</div>
      <div id="m-list">${sk}</div>`);
    T.panel('requests').innerHTML = String(html`<h2>${t('My requests')}</h2><div id="q-list">${sk}</div>`);
    T.panel('papers').innerHTML = '<div id="p-box"></div>';
    T.panel('earnings').innerHTML = String(html`<h2>${t('Earnings')}</h2><p class="small muted mb">${t('Food total after your own offers, minus the Your Kitchen commission.')}</p><div id="e-cards"></div>
      <div class="sec-title">${t('Payouts received')}</div><div id="e-pay"></div><div class="sec-title">${t('Recent customer ratings')}</div><div id="e-rev"></div>`);
    loadIds().then(() => {
      if (!ids.length) { root.innerHTML = '<div class="empty">' + YK.esc(t('Your account is not linked to a kitchen yet. Ask the manager to assign you.')) + '</div>'; return; }
      YK.quickReplies().then((q) => { replies = q; });
      stopLive = YK.live(['orders', 'restaurants', 'menu_items', 'change_requests', 'order_chat', 'profiles'], refresh, 10000);
    }).catch((e) => YK.toast(e.message, 'err'));
    return () => { if (stopLive) stopLive(); if (alarm) clearInterval(alarm); alarm = null; known = null; YK.keepAwake(false); };
  }
  return { mount };
})();

YK.addLang('hi', {
  'Paid online': 'ऑनलाइन भुगतान हो गया', 'Cash on delivery': 'डिलीवरी पर नकद', 'Part paid online': 'आंशिक ऑनलाइन भुगतान', 'Food': 'खाना', 'Waiting': 'इंतज़ार',
  'Accept and set cooking time:': 'स्वीकार करें और पकाने का समय चुनें:', 'min': 'मिनट', 'Reject': 'अस्वीकार करें', 'Cooking, due': 'बन रहा है, समय', 'Food is ready': 'खाना तैयार है',
  'Rider assigned': 'राइडर तय हो गया', 'Waiting for a rider': 'राइडर का इंतज़ार', 'Ready': 'तैयार', 'ago': 'पहले', 'Out for delivery': 'डिलीवरी के लिए निकला',
  'All kitchens': 'सभी किचन', 'new': 'नया', 'Open for orders': 'ऑर्डर के लिए खुला', 'Closed': 'बंद', 'Usual cooking time': 'सामान्य पकाने का समय', 'Change': 'बदलें',
  'New order': 'नया ऑर्डर', 'Accepted': 'स्वीकार किया', 'Marked ready': 'तैयार चिह्नित किया', 'Reject order': 'ऑर्डर अस्वीकार करें', 'Reason (shown to customer)': 'कारण (ग्राहक को दिखेगा)',
  'Out of stock / closing': 'स्टॉक ख़त्म / बंद हो रहे हैं', 'Order rejected': 'ऑर्डर अस्वीकार किया', 'Minutes shown to customers': 'ग्राहकों को दिखने वाले मिनट', 'Save': 'सेव करें',
  'Enter 5 to 120 minutes': '5 से 120 मिनट डालें', 'Saved': 'सेव हो गया',
  'Live now': 'अभी चालू', 'Out of stock': 'स्टॉक ख़त्म', 'Only': 'सिर्फ़', 'Day / night time': 'दिन / रात का समय', 'Request change': 'बदलाव का अनुरोध', 'In stock': 'स्टॉक में',
  'Kitchen offer': 'किचन ऑफ़र', 'off': 'छूट', 'No offer running': 'कोई ऑफ़र नहीं', 'Request offer': 'ऑफ़र का अनुरोध', 'Other': 'अन्य',
  'No dishes yet. Tap “Suggest a new dish”.': 'अभी कोई डिश नहीं। “नई डिश सुझाएँ” दबाएँ।', 'Back in stock': 'फिर स्टॉक में', 'Marked out of stock': 'स्टॉक ख़त्म चिह्नित किया',
  'Show this dish only at certain hours (India time). Outside these hours customers see it as not available.': 'इस डिश को सिर्फ़ तय समय (भारतीय समय) पर दिखाएँ। बाकी समय ग्राहक को “उपलब्ध नहीं” दिखेगा।',
  'Day menu': 'दिन का मेन्यू', 'Night menu': 'रात का मेन्यू', 'All day': 'पूरे दिन', 'From': 'से', 'To': 'तक', 'Set both start and end time, or neither': 'शुरू और ख़त्म दोनों समय डालें, या दोनों खाली छोड़ें',
  'Suggest a new dish': 'नई डिश सुझाएँ', 'Request a change': 'बदलाव का अनुरोध', 'The manager will check this and approve it. After approval it goes live.': 'मैनेजर इसे जाँचकर मंज़ूर करेंगे। मंज़ूरी के बाद यह चालू हो जाएगा।',
  'Dish name': 'डिश का नाम', 'Short description': 'छोटा विवरण', 'Price': 'कीमत', 'Discount': 'छूट', 'Type': 'प्रकार', 'Veg': 'शाकाहारी', 'Non-veg': 'मांसाहारी', 'Category': 'श्रेणी',
  'Available from (optional)': 'कब से उपलब्ध (ज़रूरी नहीं)', 'Until': 'कब तक', 'Add photo (optional)': 'फ़ोटो जोड़ें (ज़रूरी नहीं)', 'Note for the manager (optional)': 'मैनेजर के लिए नोट (ज़रूरी नहीं)',
  'Send to manager': 'मैनेजर को भेजें', 'Ask to remove this dish': 'इस डिश को हटाने को कहें', 'Ask to remove?': 'हटाने को कहें?', 'The manager will remove {n} after checking.': 'मैनेजर जाँच के बाद {n} हटा देंगे।',
  'Send request': 'अनुरोध भेजें', 'Request sent to manager': 'अनुरोध मैनेजर को भेज दिया', 'Enter the dish name': 'डिश का नाम डालें', 'Enter a valid price': 'सही कीमत डालें', 'Discount must be 0 to 90': 'छूट 0 से 90 के बीच हो',
  'Change something first': 'पहले कुछ बदलें', 'Request a kitchen offer': 'किचन ऑफ़र का अनुरोध', 'On orders above': 'इससे ऊपर के ऑर्डर पर', 'Maximum discount': 'अधिकतम छूट', '0 = no limit': '0 = कोई सीमा नहीं',
  'Text shown to customers': 'ग्राहकों को दिखने वाला टेक्स्ट',
  'New dish': 'नई डिश', 'Dish change': 'डिश में बदलाव', 'Discount change': 'छूट में बदलाव', 'Remove dish': 'डिश हटाएँ', 'Waiting for manager': 'मैनेजर के जवाब का इंतज़ार', 'Approved': 'मंज़ूर', 'Rejected': 'अस्वीकार',
  'Cancelled': 'रद्द', 'above': 'ऊपर', 'new photo': 'नई फ़ोटो', 'Cancel request': 'अनुरोध रद्द करें', 'Request cancelled': 'अनुरोध रद्द किया',
  'No requests yet. Ask the manager for a new dish, a price change or an offer from the Menu tab.': 'अभी कोई अनुरोध नहीं। मेन्यू टैब से नई डिश, कीमत बदलाव या ऑफ़र माँगें।',
  'Orders': 'ऑर्डर', 'Commission': 'कमीशन', 'You get': 'आपको मिलेगा', 'Today': 'आज', 'Last 7 days': 'पिछले 7 दिन', 'Waiting for payout': 'भुगतान बाकी', 'orders': 'ऑर्डर', 'No payouts yet.': 'अभी कोई भुगतान नहीं।',
  'No customer ratings yet.': 'अभी कोई रेटिंग नहीं।', 'Menu': 'मेन्यू', 'Requests': 'अनुरोध', 'Earnings': 'कमाई', 'No orders right now.': 'अभी कोई ऑर्डर नहीं।', 'New orders will ring here.': 'नए ऑर्डर पर यहाँ घंटी बजेगी।',
  'New orders': 'नए ऑर्डर', 'Cooking': 'बन रहा है', 'Ready for pickup': 'पिकअप के लिए तैयार',
  'You can switch dishes in or out of stock and set day / night timing yourself. Price, photo and offers are changed by the manager after you send a request.': 'आप डिश का स्टॉक चालू/बंद और दिन/रात का समय खुद बदल सकते हैं। कीमत, फ़ोटो और ऑफ़र अनुरोध भेजने के बाद मैनेजर बदलेंगे।',
  'My requests': 'मेरे अनुरोध', 'Food total after your own offers, minus the Your Kitchen commission.': 'आपके अपने ऑफ़र के बाद खाने का कुल, Your Kitchen का कमीशन घटाकर।', 'Payouts received': 'मिले भुगतान',
  'Recent customer ratings': 'हाल की ग्राहक रेटिंग', 'Your account is not linked to a kitchen yet. Ask the manager to assign you.': 'आपका खाता अभी किसी किचन से जुड़ा नहीं है। मैनेजर से जुड़वाएँ।'
});

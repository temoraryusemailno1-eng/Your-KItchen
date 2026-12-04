/* Your Kitchen V2 - Admin / semi-admin shell + sections: Live, Money, Reports, Settings, Audit.
   Other sections live in admin-people.js and admin-catalog.js (they register themselves in YK.adminSections). */
YK.adminSections = YK.adminSections || [];
YK.views.admin = (function () {
  'use strict';
  const { html, $, fmt } = YK;
  const t = (s, v) => YK.t(s, v);
  const ORDER = ['live', 'money', 'people', 'powers', 'kyc', 'tickets', 'kitchens', 'requests', 'feedback', 'offers', 'reports', 'health', 'maint', 'settings', 'audit'];
  const SEE_ORDERS = ['orders', 'payments', 'payouts', 'reports', 'users', 'feedback'];

  /* ---------------- shared data cache (read by every section through ctx) ---------------- */
  const d = { orders: [], ocontacts: {}, profiles: [], pmap: new Map(), rests: [], zones: [], cats: [], items: [], staff: [], rpriv: [], kyc: [], kkyc: [], pens: [], cashs: [],
    requests: [], reviews: [], complaints: [], coupons: [], payouts: [], audit: [] };
  const can = (p) => YK.hasPerm(p);
  const canAny = (a) => a.some(can);
  const isMain = () => !!YK.me && YK.me.role === 'admin';
  const ms = (a, b) => (a && b ? Date.parse(b) - Date.parse(a) : null);
  const avg = (arr) => { const v = arr.filter((x) => x != null && x >= 0); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const pname = (id) => { const p = d.pmap.get(id); return p ? (p.name || t('(no name)')) : '–'; };
  const restName = (id) => { const r = d.rests.find((x) => x.id === id); return r ? r.name : '–'; };
  const fld = (label, id, val, type, attrs) => html`<label class="fld"><span>${label}</span><input id="${id}" type="${type || 'text'}" value="${val == null ? '' : val}" ${YK.raw(attrs || '')}></label>`;
  const locked = (perm) => html`<div class="locked">🔒 ${t('Needs permission')}: <b>${perm}</b>. ${t('Ask the main admin to switch it on for you.')}</div>`;
  const newId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
  const istFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', hour12: false });
  const istDay = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const istWH = (ts) => { const p = istFmt.formatToParts(new Date(ts)); return { wd: p.find((x) => x.type === 'weekday').value, h: (+p.find((x) => x.type === 'hour').value) % 24 }; };
  const stageChips = (o) => {
    const s = [['Accept', ms(o.confirmed_at, o.accepted_at)], ['Cook', ms(o.accepted_at, o.ready_at)], ['Rider wait', ms(o.ready_at, o.picked_up_at)], ['Ride', ms(o.picked_up_at, o.delivered_at)]];
    return html`<div class="row gap wrap small mt">${s.filter((x) => x[1] != null).map((x) => html`<span class="pill done">${t(x[0])} ${fmt.dur(x[1])}</span>`)}</div>`;
  };

  /* ---- period (date range) shared by Live and Reports: Today, Yesterday, This week ... Custom ---- */
  const DAY = 86400000, istStart = (day) => Date.parse(day + 'T00:00:00+05:30');
  const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['custom', 'Custom']];
  const PD = { key: 'today', from: '', to: '' };
  try { const sv = JSON.parse(localStorage.getItem('yk-period') || 'null'); if (sv && PERIODS.some((x) => x[0] === sv.key)) Object.assign(PD, sv); } catch (e) { /* none */ }
  function periodRange() {
    const now = Date.now(), today = istDay(now), t0 = istStart(today), dow = (new Date(t0 + 5.5 * 3600000).getUTCDay() + 6) % 7;   // Monday = 0
    switch (PD.key) {
      case 'yesterday': return { from: t0 - DAY, to: t0, label: t('Yesterday') };
      case 'week': return { from: t0 - dow * DAY, to: t0 + DAY, label: t('This week') };
      case 'month': return { from: istStart(today.slice(0, 8) + '01'), to: t0 + DAY, label: t('This month') };
      case '7d': return { from: t0 - 6 * DAY, to: t0 + DAY, label: t('Last 7 days') };
      case '30d': return { from: t0 - 29 * DAY, to: t0 + DAY, label: t('Last 30 days') };
      case 'custom': { const f = PD.from ? istStart(PD.from) : t0, e = (PD.to ? istStart(PD.to) : f) + DAY; return { from: f, to: Math.max(e, f + DAY), label: (PD.from || today) + ' → ' + (PD.to || PD.from || today) }; }
      default: return { from: t0, to: t0 + DAY, label: t('Today') };
    }
  }
  const inPeriod = (o) => { const r = periodRange(), ts = Date.parse(o.created_at); return ts >= r.from && ts < r.to; };
  const periodOrders = () => d.orders.filter(inPeriod);
  const periodDays = () => { const r = periodRange(), out = []; for (let ts = r.from; ts < Math.min(r.to, Date.now() + DAY) && out.length < 62; ts += DAY) out.push(istDay(ts + 3600000)); return out.slice(-31); };
  const dt = (ts) => (ts ? new Date(ts).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '–');
  const dayWord = (ts) => { const k = istDay(ts), n = Date.now(); return k === istDay(n) ? t('Today') : k === istDay(n + DAY) ? t('Tomorrow') : k === istDay(n - DAY) ? t('Yesterday') : ''; };
  const periodBar = (host, onChange) => {
    host.innerHTML = String(html`<div class="chips">${PERIODS.map((x) => html`<button class="chip ${PD.key === x[0] ? 'on' : ''}" data-pk="${x[0]}"><b>${t(x[1])}</b></button>`)}</div>
      <div class="row gap wrap mb" id="pd-c" ${PD.key === 'custom' ? '' : 'hidden'}><label class="small">${t('From')} <input type="date" id="pd-f" value="${PD.from}" style="width:auto"></label>
        <label class="small">${t('To')} <input type="date" id="pd-t" value="${PD.to}" style="width:auto"></label></div>
      <p class="small muted mb">📅 ${periodRange().label}</p>`);
    host.dataset.sig = PD.key + PD.from + PD.to;
    const save = () => { try { localStorage.setItem('yk-period', JSON.stringify(PD)); } catch (e) { /* ignore */ } };
    host.onclick = (e) => { const b = e.target.closest('[data-pk]'); if (!b) return; PD.key = b.dataset.pk; save(); periodBar(host, onChange); onChange(); };
    host.onchange = (e) => { if (e.target.id === 'pd-f') PD.from = e.target.value; if (e.target.id === 'pd-t') PD.to = e.target.value; if (PD.from && !PD.to) PD.to = PD.from; save(); periodBar(host, onChange); onChange(); };
  };
  const periodSync = (host, onChange) => { if (host && host.dataset.sig !== PD.key + PD.from + PD.to && !host.contains(document.activeElement)) periodBar(host, onChange); };
  const h = { pname, restName, ms, avg, fld, locked, newId, istDay, istWH, stageChips, t, dt, dayWord };
  const ctx = { d, can, canAny, isMain, h, refresh: () => refresh(), inPeriod, periodOrders, periodRange, periodDays, periodBar, periodSync };

  let T, stopLive, mounted = {}, sections = [], lastStale = 0, timers = [];

  /* ---------------- loading ---------------- */
  const q = async (table, build) => { try { const r = await build(YK.sb.from(table)); return r.error ? [] : (r.data || []); } catch (e) { return []; } };
  async function load() {
    const since = new Date(Math.min(Date.now() - 30 * DAY, periodRange().from)).toISOString();
    const J = {
      orders: canAny(SEE_ORDERS) ? q('orders', (x) => x.select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(3000)) : [],
      profiles: q('profiles', (x) => x.select('*').order('created_at', { ascending: false }).limit(3000)),
      rests: q('restaurants', (x) => x.select('*').order('sort_order').order('name')),
      zones: q('zones', (x) => x.select('*').order('sort_order')),
      cats: q('categories', (x) => x.select('*').order('sort_order')),
      items: q('menu_items', (x) => x.select('*').order('created_at')),
      staff: canAny(['kitchens', 'promote']) ? q('kitchen_staff', (x) => x.select('*')) : [],
      rpriv: canAny(['kitchens', 'payouts']) ? q('restaurant_private', (x) => x.select('*')) : [],
      kyc: can('kyc') ? q('rider_kyc', (x) => x.select('*').order('created_at', { ascending: false })) : [],
      kkyc: can('kyc') ? q('kitchen_kyc', (x) => x.select('*').order('created_at', { ascending: false })) : [],
      cashs: can('payments') ? q('cash_settlements', (x) => x.select('*').order('at', { ascending: false }).limit(60)) : [],
      pens: can('payments') ? q('rider_penalties', (x) => x.select('*').order('created_at', { ascending: false }).limit(100)) : [],
      requests: can('requests') ? q('change_requests', (x) => x.select('*').order('created_at', { ascending: false }).limit(300)) : [],
      reviews: canAny(['feedback', 'orders', 'users', 'reports']) ? q('reviews', (x) => x.select('*').order('created_at', { ascending: false }).limit(400)) : [],
      complaints: can('feedback') ? q('complaints', (x) => x.select('*').order('created_at', { ascending: false }).limit(300)) : [],
      coupons: can('coupons') ? q('coupons', (x) => x.select('*').order('created_at', { ascending: false })) : [],
      payouts: canAny(['payouts', 'reports']) ? q('kitchen_payouts', (x) => x.select('*').order('paid_at', { ascending: false }).limit(100)) : [],
      tickets: can('users') ? q('pin_tickets', (x) => x.select('*').order('created_at', { ascending: false }).limit(100)) : [],
      audit: isMain() ? q('audit_log', (x) => x.select('*').order('at', { ascending: false }).limit(400)) : [],
    };
    const keys = Object.keys(J), res = await Promise.all(keys.map((k) => J[k]));
    keys.forEach((k, i) => { d[k] = res[i]; });
    d.pmap = new Map(d.profiles.map((p) => [p.id, p]));
    YK.state.rests = d.rests; YK.state.zones = d.zones; YK.state.cats = d.cats;
    d.ocontacts = {};
    if (can('pii')) {
      const ids = d.orders.filter((o) => YK.ACTIVE.includes(o.status)).map((o) => o.id);
      if (ids.length) (await q('order_contacts', (x) => x.select('order_id,call_phone,address,landmark').in('order_id', ids))).forEach((c) => { d.ocontacts[c.order_id] = c; });
    }
    if (can('payments')) YK.rpc('expire_unpaid_orders').catch(() => {});
    if (Date.now() - lastStale > 60000) { lastStale = Date.now(); YK.rpc('alert_stale_orders').catch(() => {}); }
  }
  function badges() {
    if (!T) return;
    T.badge('live', d.orders.filter((o) => YK.ACTIVE.includes(o.status)).length);
    T.badge('money', can('payments') ? d.orders.filter((o) => o.status === 'awaiting_payment' && o.payment_status === 'submitted').length : 0);
    T.badge('tickets', d.tickets ? d.tickets.filter((x) => x.status === 'pending').length : 0);
    T.badge('kyc', d.kyc.filter((k) => k.status === 'submitted').length);
    T.badge('requests', d.requests.filter((r) => r.status === 'pending').length);
    T.badge('feedback', d.complaints.filter((c) => c.status === 'open').length);
  }
  let prevPay = null;
  async function refresh() {
    await load(); badges();
    const pay = d.orders.filter((o) => o.status === 'awaiting_payment' && o.payment_status === 'submitted').map((o) => o.id);
    if (prevPay && can('payments') && pay.some((id) => !prevPay.includes(id))) { YK.chime(); YK.toast('💸 ' + t('A payment needs checking'), 'ok'); }
    prevPay = pay;
    Object.keys(mounted).forEach((k) => { try { if (mounted[k].refresh) mounted[k].refresh(); } catch (e) { console.error('section ' + k, e); } });
  }

  /* ======================= LIVE (cards or table) ======================= */
  const STAGES = [['awaiting_payment', 'Awaiting payment', 'Check UPI'], ['confirmed', 'Confirmed', 'Needs kitchen to accept'], ['accepted', 'Cooking', 'In prep'],
    ['ready', 'Ready / assign', 'Rider needed'], ['picked_up', 'On the way', 'With rider'], ['delivered', 'Delivered', 'Done']];
  YK.adminSections.push({ id: 'live', label: 'Live', icon: '📡', perms: ['orders', 'payments'], mount(panel, c) {
    let view = 'cards'; try { view = localStorage.getItem('yk-live-view') || 'cards'; } catch (e) { /* none */ }
    panel.innerHTML = String(html`<div class="row between wrap gap mb"><div id="l-pd" class="grow"></div>
        <div class="seg2" id="l-mode"><button data-v="cards">▦ ${t('Cards')}</button><button data-v="table">☷ ${t('Table')}</button></div></div>
      <div class="kpis" id="l-kpis"></div><div id="l-body"></div>`);
    const flagsOf = (o) => { const f = [];
      if (YK.isLate(o)) f.push('⚠ ' + t('Late'));
      if (o.status === 'ready' && !o.rider_id && Date.now() - Date.parse(o.ready_at) > 5 * 60000) f.push('⚠ ' + t('No rider'));
      if (o.status === 'confirmed' && Date.now() - Date.parse(o.confirmed_at || o.created_at) > YK.set('kitchen_alert_min', 3) * 60000) f.push('⚠ ' + t('Kitchen slow'));
      return f; };
    const stamp = (o) => { const w = dayWord(o.created_at); return (w ? w + ', ' : '') + dt(o.created_at); };
    const card = (o) => {
      const act = YK.ACTIVE.includes(o.status), flags = flagsOf(o), oc = d.ocontacts[o.id];
      return html`<div class="row between"><div><b>${o.order_no}</b> <span class="muted small">· ${o.rest_name}</span><div class="small muted">🕒 ${stamp(o)}</div>${o.scheduled_for ? html`<div class="small"><span class="pill info">🗓 ${dayWord(o.scheduled_for) || ''} ${dt(o.scheduled_for)}</span></div>` : ''}</div>${YK.pill(o)}</div>
        <div class="lines mt">${YK.itemsText(o)}</div>
        ${o.kitchen_note ? html`<div class="small mt">📝 ${o.kitchen_note}</div>` : ''}
        <div class="row between small mt"><span>👤 ${pname(o.customer_id)} · ${o.area}</span><b>${fmt.money(o.total)} · ${YK.payText(o)}</b></div>
        ${oc ? html`<div class="small muted">📞 ${oc.call_phone} · ${oc.address}${oc.landmark ? ' (' + oc.landmark + ')' : ''}</div>` : c.can('pii') ? '' : html`<div class="small muted">🔒 ${t('Customer phone and address hidden')}</div>`}
        <div class="row between small mt"><span>🛵 ${o.rider_id ? pname(o.rider_id) : t('not assigned')}</span>${act ? html`<span>${t('Age')} <b class="timer" data-since="${o.created_at}"></b></span>` : ''}</div>
        ${flags.length ? html`<div class="mt">${flags.map((f) => html`<span class="pill bad">${f}</span> `)}</div>` : ''}
        ${o.delivered_at ? stageChips(o) : ''}
        ${o.reason ? html`<div class="small mt" style="color:var(--bad)">${o.reason}</div>` : ''}
        ${['accepted', 'ready'].includes(o.status) && c.can('orders') ? html`<button class="btn ghost sm mt" data-act="al.assign" data-id="${o.id}">🛵 ${o.rider_id ? t('Change rider') : t('Assign rider')}</button> ` : ''}${act && c.can('orders') ? html`<button class="btn ghost sm mt" data-act="al.cancel" data-id="${o.id}">${t('Cancel order')}</button>` : ''}`;
    };
    const mini = (o) => { const flags = flagsOf(o); return html`<div class="tcard ${flags.length ? 'late' : ''}"><div class="row between"><b>${o.order_no}</b><b>${fmt.money(o.total)}</b></div>
        <div class="small">${o.rest_name}</div><div class="small muted">${pname(o.customer_id)} · ${o.area}</div><div class="small">${YK.itemsText(o)}</div>
        <div class="small muted">${stamp(o)} · ${YK.payText(o)}</div>
        ${o.status === 'picked_up' || o.status === 'ready' ? html`<div class="small">🛵 ${o.rider_id ? pname(o.rider_id) : t('no rider yet')}</div>` : ''}
        ${YK.ACTIVE.includes(o.status) ? html`<div class="small">${t('Age')} <b class="timer" data-since="${o.created_at}"></b></div>` : ''}
        ${flags.map((f) => html`<span class="pill bad">${f}</span> `)}</div>`; };
    function kpis() {
      const po = periodOrders(), del = po.filter((o) => o.status === 'delivered'), active = d.orders.filter((o) => YK.ACTIVE.includes(o.status));
      const cash = d.orders.filter((o) => o.status === 'delivered' && !o.cash_settled).reduce((s, o) => s + o.cod_collected, 0), a = avg(del.map((o) => ms(o.created_at, o.delivered_at)));
      $('#l-kpis', panel).innerHTML = [['Active now', active.length], ['Orders', po.length], ['Sales (delivered)', fmt.money(del.reduce((s, o) => s + o.total, 0))],
        ['Avg delivery time', a == null ? '–' : fmt.dur(a)], ['Late now', active.filter((o) => YK.isLate(o)).length], ['Cash with riders', fmt.money(cash)],
        ['Open complaints', d.complaints.filter((x) => x.status === 'open').length], ['Refused', po.filter((o) => o.status === 'refused_at_door').length]]
        .map((k) => String(html`<div class="kpi"><small>${t(k[0])}</small><b>${k[1]}</b></div>`)).join('');
    }
    function drawCards() {
      const body = $('#l-body', panel);
      if (!$('#l-act', body)) body.innerHTML = String(html`<div class="sec-title">${t('Running orders')} <b id="l-n">0</b></div><div class="grid2" id="l-act">${YK.raw(YK.skeleton(2))}</div>
        <div class="sec-title">${t('Closed in this period')}</div><div class="grid2" id="l-closed"></div>`);
      const active = d.orders.filter((o) => YK.ACTIVE.includes(o.status));
      YK.patchList($('#l-act', panel), active, (o) => o.id, card, { stateOf: (o) => (YK.isLate(o) ? 'late' : ''), empty: t('No running orders right now.') });
      YK.patchList($('#l-closed', panel), periodOrders().filter((o) => !YK.ACTIVE.includes(o.status)).slice(0, 60), (o) => o.id + o.status, card, { empty: t('Nothing in this period.') });
      $('#l-n', panel).textContent = active.length;
    }
    function drawTable() {
      const body = $('#l-body', panel), po = periodOrders();
      const cols = STAGES.map((st) => ({ st, list: st[0] === 'delivered' ? po.filter((o) => o.status === 'delivered') : d.orders.filter((o) => o.status === st[0]) }));
      if (!$('#t-cols', body)) body.innerHTML = '<div class="tcols" id="t-cols"></div><p class="small muted mt" id="t-other"></p>';
      $('#t-cols', body).innerHTML = cols.map((cl, i) => String(html`<div class="tcol"><div class="tcol-h"><span>${i + 1}. ${t(cl.st[1])}</span><b>${cl.list.length}</b></div><div class="small muted mb">${t(cl.st[2])}</div>
        ${cl.list.length ? cl.list.slice(0, 40).map(mini) : html`<div class="tempty small muted">–</div>`}</div>`)).join('');
      const lost = po.filter((o) => ['cancelled', 'rejected', 'refused_at_door'].includes(o.status)).length;
      $('#t-other', body).textContent = lost ? t('Not shown: {n} cancelled, rejected or refused in this period.', { n: lost }) : '';
    }
    function refresh() { periodSync($('#l-pd', panel), () => c.refresh()); kpis(); if (view === 'table') drawTable(); else drawCards(); YK.$$('#l-mode button', panel).forEach((b) => b.classList.toggle('on', b.dataset.v === view)); }
    periodBar($('#l-pd', panel), () => c.refresh());
    $('#l-mode', panel).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b || b.dataset.v === view) return; view = b.dataset.v; try { localStorage.setItem('yk-live-view', view); } catch (x) { /* none */ } $('#l-body', panel).innerHTML = ''; refresh(); });
    timers.push(setInterval(() => { if (!document.hidden && !panel.hidden) refresh(); }, 30000));
    YK.act('al.assign', async (b) => {
      const id = b.dataset.id, list = await YK.rpc('available_riders');
      const w = YK.sheet(String(html`<h3>${t('Assign rider')}</h3>${list.length ? '' : html`<p class="muted">${t('No rider is available now.')}</p>`}
        ${list.map((r) => html`<div class="row gap mb"><div class="grow"><b>${r.name || t('Rider')}</b><div class="small muted">${r.count > 0 ? '★ ' + Number(r.rating).toFixed(1) + ' · ' : ''}${r.busy} ${t('active')}</div></div><button class="btn sm" data-pick="${r.id}">${t('Assign')}</button></div>`)}`));
      w.addEventListener('click', async (e) => {
        const pb = e.target.closest('[data-pick]'); if (!pb) return; pb.disabled = true;
        try { await YK.rpc('admin_assign_rider', { p_order: id, p_rider: pb.dataset.pick }); w.close(); YK.toast(t('Rider assigned'), 'ok'); await c.refresh(); }
        catch (ex) { pb.disabled = false; YK.toast(ex.message, 'err'); }
      });
    });
    YK.act('al.cancel', async (b) => {
      const why = await YK.ask(t('Cancel order'), t('Reason (customer will see it)'), t('Cancel order'), t('e.g. customer called'));
      if (why === null) return;
      await YK.rpc('admin_cancel_order', { p_order: b.dataset.id, p_reason: why }); YK.toast(t('Cancelled')); await c.refresh();
    });
    return { refresh };
  } });

  /* ======================= MONEY ======================= */
  YK.adminSections.push({ id: 'money', label: 'Money', icon: '💰', perms: ['payments', 'payouts'], mount(panel, c) {
    const P = c.can('payments'), Y = c.can('payouts');
    panel.innerHTML = String(html`
      <div class="sec-title">${t('Payments to verify')} <b id="m-pn">0</b></div>${P ? html`<div class="grid2" id="m-pay">${YK.raw(YK.skeleton(2))}</div>` : locked('payments')}
      <div class="sec-title">${t('Refunds to send')} <b id="m-rn">0</b></div>${P ? html`<div class="grid2" id="m-ref"></div>` : locked('payments')}
      <div class="sec-title">${t('Cash held by riders')}</div>${P ? html`<div class="grid2" id="m-cash"></div>` : locked('payments')}
      <div class="sec-title">${t('Cash settlement history')}</div>${P ? html`<div class="card" id="m-cs"></div>` : locked('payments')}
      <div class="sec-title">${t('Kitchen payouts')}</div>${Y ? html`<p class="small muted mb">${t('Kitchen gets: food total (after item discounts and its own offer) minus our commission. Coupons are paid by Your Kitchen, not the kitchen.')}</p><div class="grid2" id="m-kit"></div>
        <div class="sec-title">${t('Payout history')}</div><div class="card"><div id="m-hist"></div></div>` : locked('payouts')}
      <div class="sec-title">${t('Lost to refused orders (30 days)')}</div><div class="card" id="m-lost"></div>`);
    function refresh() {
      if (P) {
        const pend = d.orders.filter((o) => o.status === 'awaiting_payment' && o.payment_status === 'submitted');
        YK.patchList($('#m-pay', panel), pend, (o) => o.id, (o) => html`<div class="row between"><b>${o.order_no}</b><b class="big">${fmt.money(o.pay_now)}</b></div>
          <div class="small muted">${pname(o.customer_id)} · ${o.rest_name}</div><div class="mt">UTR: <b class="sel">${o.utr}</b></div>
          <div class="small muted">${t('Check this UTR and amount in your UPI app or bank SMS first.')}</div>
          <div class="row gap mt"><button class="btn ok grow" data-act="am.pay" data-id="${o.id}" data-ok="1">✓ ${t('Money received')}</button><button class="btn danger sm" data-act="am.pay" data-id="${o.id}" data-ok="0">${t('Not received')}</button></div>`,
          { empty: t('No payments waiting 🎉') });
        $('#m-pn', panel).textContent = pend.length;
        const ref = d.orders.filter((o) => o.refund_due > 0 && !o.refund_done);
        YK.patchList($('#m-ref', panel), ref, (o) => o.id, (o) => html`<div class="row between"><b>${o.order_no}</b><b>${fmt.money(o.refund_due)}</b></div>
          <div class="small muted">${pname(o.customer_id)} · ${o.status.replace(/_/g, ' ')}</div><button class="btn sm mt" data-act="am.refunded" data-id="${o.id}">${t('Mark refund sent')}</button>`, { empty: t('No refunds due.') });
        $('#m-rn', panel).textContent = ref.length;
        const by = {};
        d.orders.filter((o) => o.status === 'delivered' && !o.cash_settled && o.rider_id).forEach((o) => { const r = (by[o.rider_id] = by[o.rider_id] || { id: o.rider_id, sum: 0, n: 0 }); r.sum += o.cod_collected; r.n++; });
        const cs = (d.cashs || []).slice(0, 20), bad = (d.cashs || []).filter((x) => x.diff !== 0 && Date.now() - Date.parse(x.at) < 7 * 864e5);
        $('#m-cs', panel).innerHTML = (bad.length ? '<div class="note mb">⚠ ' + YK.esc(t('{n} cash mismatches in the last 7 days', { n: bad.length })) + '</div>' : '') + (cs.length
          ? String(html`<table><tr><th>${t('Rider')}</th><th>${t('Expected')}</th><th>${t('Received')}</th><th>${t('Difference')}</th><th>${t('When')}</th></tr>${cs.map((x) => html`<tr><td>${pname(x.rider_id)}</td><td>${fmt.money(x.expected)}</td><td>${fmt.money(x.received)}</td><td><b style="color:${x.diff === 0 ? 'var(--ok)' : 'var(--bad)'}">${x.diff === 0 ? '✓' : fmt.money(x.diff)}</b></td><td class="small muted">${fmt.date(x.at)}</td></tr>`)}</table>`) : '<p class="muted small">' + YK.esc(t('No settlements yet.')) + '</p>');
        YK.patchList($('#m-cash', panel), Object.values(by), (r) => r.id, (r) => html`<div class="row between"><div><b>${pname(r.id)}</b><div class="small muted">${r.n} ${t('delivered orders')}</div></div><b class="big">${fmt.money(r.sum)}</b></div>
          <button class="btn sm mt" data-act="am.settle" data-id="${r.id}">${t('I received this cash')}</button>`, { empty: t('All rider cash is settled ✓') });
      }
      if (Y) {
        const by = {};
        d.orders.filter((o) => o.status === 'delivered' && !o.kitchen_settled).forEach((o) => { const k = (by[o.restaurant_id] = by[o.restaurant_id] || { id: o.restaurant_id, n: 0, food: 0, com: 0 }); k.n++; k.food += o.subtotal - o.offer_discount; k.com += o.commission_amount; });
        YK.patchList($('#m-kit', panel), Object.values(by), (k) => k.id, (k) => html`<div class="row between"><b>${restName(k.id)}</b><b class="big">${fmt.money(k.food - k.com)}</b></div>
          <div class="small muted">${k.n} ${t('orders')} · ${t('Food')} ${fmt.money(k.food)} − ${t('Commission')} ${fmt.money(k.com)}</div>
          <button class="btn sm mt" data-act="am.kit" data-id="${k.id}">${t('Mark paid')}</button>${(d.rests.find((r) => r.id === k.id) || {}).kind === 'cloud' ? html` <button class="btn ghost sm mt" data-act="am.split" data-id="${k.id}">${t('Cook split')}</button>` : ''}`, { empty: t('Nothing to pay right now.') });
        const hist = d.payouts.slice(0, 15);
        $('#m-hist', panel).innerHTML = hist.length ? String(html`<table><tr><th>${t('Kitchen')}</th><th>${t('Orders')}</th><th>${t('Paid')}</th><th>${t('When')}</th></tr>${hist.map((p) => html`<tr><td>${restName(p.restaurant_id)}</td><td>${p.orders_count}</td><td><b>${fmt.money(p.amount_paid)}</b></td><td>${fmt.date(p.paid_at)} ${fmt.time(p.paid_at)}</td></tr>`)}</table>`) : `<div class="empty">${t('No payouts yet.')}</div>`;
      }
      const ref = d.orders.filter((o) => o.status === 'refused_at_door');
      $('#m-lost', panel).innerHTML = ref.length ? String(html`<table><tr><th>${t('Order')}</th><th>${t('Customer')}</th><th>${t('Lost')}</th></tr>${ref.slice(0, 15).map((o) => html`<tr><td>${o.order_no}</td><td>${pname(o.customer_id)}</td><td>${fmt.money(o.total - o.paid_amount)}</td></tr>`)}</table>
        <p class="small muted mt">${t('Total lost')}: <b>${fmt.money(ref.reduce((s, o) => s + o.total - o.paid_amount, 0))}</b></p>`) : `<div class="empty">${t('No refused orders 👍')}</div>`;
    }
    YK.act('am.pay', async (b) => {
      const ok = b.dataset.ok === '1';
      if (!ok && !(await YK.confirm(t('Reject payment?'), t('The customer will be asked to pay again with a correct UTR.'), t('Reject'), true))) return;
      await YK.rpc('admin_verify_payment', { p_order: b.dataset.id, p_ok: ok }); YK.toast(ok ? t('Order sent to kitchen') : t('Payment rejected'), ok ? 'ok' : ''); await c.refresh();
    });
    YK.act('am.refunded', async (b) => { await YK.rpc('admin_mark_refunded', { p_order: b.dataset.id }); await c.refresh(); });
    YK.act('am.settle', async (b) => {
      const exp = d.orders.filter((o) => o.status === 'delivered' && !o.cash_settled && o.rider_id === b.dataset.id).reduce((s, o) => s + o.cod_collected, 0);
      const got = await YK.ask(t('How much cash did you receive?'), t('The app expects {m} from {n}. Type the real amount you counted.', { m: fmt.money(exp), n: pname(b.dataset.id) }), t('Settle'), String(exp));
      if (got === null) return; const amt = parseInt(got, 10); if (!(amt >= 0)) throw new Error(t('Enter the amount in numbers'));
      const n = await YK.rpc('admin_settle_cash', { p_rider: b.dataset.id, p_received: amt });
      YK.toast(amt === n ? t('Settled') + ' ' + fmt.money(n) : '⚠ ' + t('Mismatch') + ': ' + fmt.money(amt - n), amt === n ? 'ok' : 'err'); await c.refresh();
    });
    YK.act('am.split', async (b) => {
      const rows = await YK.rpc('admin_maker_report', { p_rest: b.dataset.id });
      YK.sheet(String(html`<h3>${t('Cook split (after commission)')}</h3>${rows.length ? html`<table><tr><th>${t('Cook')}</th><th>${t('Orders')}</th><th>${t('Food')}</th><th>${t('To pay')}</th></tr>${rows.map((x) => html`<tr><td>${x.maker === 'storefront' ? t('Storefront') : pname(x.maker)}</td><td>${x.orders}</td><td>${fmt.money(x.food)}</td><td><b>${fmt.money(x.payable)}</b></td></tr>`)}</table>` : html`<p class="muted">${t('Nothing to pay.')}</p>`}
        <p class="small muted mt">${t('Each cook is paid for their own dishes. Pay them from the kitchen total, then press Mark paid.')}</p><button class="btn ghost block mt" data-close>${t('Close')}</button>`));
    });
    YK.act('am.kit', async (b) => {
      if (!(await YK.confirm(t('Pay this kitchen?'), t('Confirm only after you have sent the money to {n}. All their delivered orders will be marked paid.', { n: restName(b.dataset.id) }), t('Yes, mark paid')))) return;
      const r = await YK.rpc('admin_settle_kitchen', { p_rest: b.dataset.id }); YK.toast(t('Paid') + ' ' + fmt.money(r.amount), 'ok'); await c.refresh();
    });
    return { refresh };
  } });

  /* ======================= REPORTS ======================= */
  YK.adminSections.push({ id: 'reports', label: 'Reports', icon: '📊', perms: ['reports'], mount(panel, c) {
    panel.innerHTML = String(html`<div id="r-pd"></div><div class="row between mb"><h2 style="margin:0">${t('Reports')}</h2><button class="btn ghost sm" data-act="ar.csv">⬇ ${t('Export orders (CSV, no personal data)')}</button></div>
      <div class="grid2"><div class="card"><h3>${t('Sales per day')}</h3><div class="bars" id="r-bars"></div></div><div class="card"><h3>${t('Summary')}</h3><div id="r-sum"></div></div>
      <div class="card"><h3>${t('Average time per stage')}</h3><div id="r-stage"></div></div><div class="card"><h3>${t('Top dishes')}</h3><div id="r-top"></div></div></div>
      <div class="card mt"><h3>${t('When do orders come? (India time)')}</h3><div class="heat-wrap"><div id="r-heat"></div></div><p class="small muted">${t('Darker = more orders. Use this to plan riders and kitchen staff.')}</p></div>
      <div class="grid2 mt"><div class="card"><h3>${t('Customers')}</h3><div id="r-cust"></div></div><div class="card"><h3>${t('Offers and birthday gifts')}</h3><div id="r-off"></div></div></div>
      <div class="card mt"><div class="row between"><h3>${t('Orders and sales by')}</h3><div class="seg2" id="r-gb"><button data-g="d" class="on">${t('Day')}</button><button data-g="w">${t('Week')}</button><button data-g="m">${t('Month')}</button></div></div><div class="tscroll" id="r-grp"></div></div>
      <div class="card mt"><h3>${t('Kitchen scorecard')}</h3><div class="tscroll" id="r-kit"></div></div>`);
    let dirty = true; periodBar($('#r-pd', panel), () => c.refresh());
    let grp = 'd';
    $('#r-gb', panel).addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (!b) return; grp = b.dataset.g; YK.$$('#r-gb button', panel).forEach((x) => x.classList.toggle('on', x === b)); render(); });
    function groupKey(ts) { const k = istDay(ts); if (grp === 'd') return k; if (grp === 'm') return k.slice(0, 7);
      const dd = new Date(k + 'T00:00:00Z'), wd = (dd.getUTCDay() + 6) % 7; dd.setUTCDate(dd.getUTCDate() - wd); return dd.toISOString().slice(0, 10); }
    function render() {
      { const by = {}; periodOrders().filter((o) => !['cancelled', 'rejected'].includes(o.status)).forEach((o) => { const k = groupKey(o.created_at), x = (by[k] = by[k] || { n: 0, del: 0, sales: 0 }); x.n++; if (o.status === 'delivered') { x.del++; x.sales += o.total; } });
        const ks = Object.keys(by).sort().reverse();
        $('#r-grp', panel).innerHTML = ks.length ? String(html`<table><tr><th>${grp === 'w' ? t('Week starting') : grp === 'm' ? t('Month') : t('Day')}</th><th>${t('Orders')}</th><th>${t('Delivered')}</th><th>${t('Sales')}</th></tr>${ks.map((k) => html`<tr><td>${k}</td><td>${by[k].n}</td><td>${by[k].del}</td><td><b>${fmt.money(by[k].sales)}</b></td></tr>`)}</table>`) : `<div class="empty">${t('No data yet.')}</div>`; }
      const del = periodOrders().filter((o) => o.status === 'delivered'), none = `<div class="empty">${t('No data yet.')}</div>`;
      const days = periodDays();
      const sums = days.map((k) => del.filter((o) => istDay(o.delivered_at) === k).reduce((s, o) => s + o.total, 0)), max = Math.max(1, ...sums);
      $('#r-bars', panel).innerHTML = days.map((k, i) => `<div title="${YK.esc(fmt.money(sums[i]))}"><i style="height:${Math.max(3, (sums[i] / max) * 100)}%"></i><span>${+k.slice(8)}</span></div>`).join('');
      const fin = periodOrders().filter((o) => ['delivered', 'refused_at_door'].includes(o.status)), ref = fin.filter((o) => o.status === 'refused_at_door').length;
      const sales = del.reduce((s, o) => s + o.total, 0), cash = periodOrders().filter((o) => o.payment_method !== 'upi' && !['cancelled', 'rejected'].includes(o.status)).length;
      $('#r-sum', panel).innerHTML = String(html`<table><tr><td>${t('Orders')}</td><td><b>${periodOrders().length}</b></td></tr><tr><td>${t('Delivered')}</td><td><b>${del.length}</b></td></tr>
        <tr><td>${t('Sales (delivered)')}</td><td><b>${fmt.money(sales)}</b></td></tr><tr><td>${t('Average order')}</td><td><b>${del.length ? fmt.money(Math.round(sales / del.length)) : '–'}</b></td></tr>
        <tr><td>${t('Cancelled / rejected')}</td><td><b>${periodOrders().filter((o) => ['cancelled', 'rejected'].includes(o.status)).length}</b></td></tr>
        <tr><td>${t('Refusal rate')}</td><td><b>${fin.length ? ((ref / fin.length) * 100).toFixed(1) : 0}%</b></td></tr><tr><td>${t('Orders paying with cash')}</td><td><b>${cash}</b></td></tr></table>`);
      const rows = [['Kitchen accepts', del.map((o) => ms(o.confirmed_at, o.accepted_at))], ['Cooking', del.map((o) => ms(o.accepted_at, o.ready_at))], ['Waiting for rider', del.map((o) => ms(o.ready_at, o.picked_up_at))],
        ['On the road', del.map((o) => ms(o.picked_up_at, o.delivered_at))], ['Whole order', del.map((o) => ms(o.created_at, o.delivered_at))]];
      $('#r-stage', panel).innerHTML = String(html`<table>${rows.map((r) => html`<tr><td>${t(r[0])}</td><td><b>${fmt.dur(avg(r[1]))}</b></td></tr>`)}</table>`);
      const tally = {}; del.forEach((o) => (o.items || []).forEach((i) => { const x = (tally[i.name] = tally[i.name] || { q: 0, r: 0 }); x.q += i.qty; x.r += i.qty * i.price; }));
      const top = Object.entries(tally).sort((a, b) => b[1].q - a[1].q).slice(0, 8);
      $('#r-top', panel).innerHTML = top.length ? String(html`<table>${top.map((x) => html`<tr><td>${x[0]}</td><td><b>${x[1].q}</b></td><td class="muted">${fmt.money(x[1].r)}</td></tr>`)}</table>`) : none;
      // peak-hour heatmap
      const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], grid = WD.map(() => Array(24).fill(0)); let hm = 1;
      periodOrders().filter((o) => !['cancelled', 'rejected'].includes(o.status)).forEach((o) => { const p = istWH(o.created_at), r = WD.indexOf(p.wd); if (r >= 0) { grid[r][p.h]++; hm = Math.max(hm, grid[r][p.h]); } });
      $('#r-heat', panel).innerHTML = `<div class="heat"><span></span>${Array.from({ length: 24 }, (_, i) => `<em>${i % 3 === 0 ? i : ''}</em>`).join('')}` +
        grid.map((row, i) => `<span>${WD[i]}</span>` + row.map((n, hr) => `<i style="--a:${(n / hm).toFixed(2)}" title="${WD[i]} ${hr}:00 – ${n}"></i>`).join('')).join('') + '</div>';
      // customers
      const cnt = {}; del.forEach((o) => { cnt[o.customer_id] = (cnt[o.customer_id] || 0) + 1; });
      const ids = Object.keys(cnt), rep = ids.filter((k) => cnt[k] >= 2).length;
      $('#r-cust', panel).innerHTML = String(html`<table><tr><td>${t('Customers who ordered')}</td><td><b>${ids.length}</b></td></tr><tr><td>${t('Ordered 2+ times (repeat)')}</td><td><b>${rep}</b></td></tr>
        <tr><td>${t('Repeat rate')}</td><td><b>${ids.length ? Math.round((rep / ids.length) * 100) : 0}%</b></td></tr><tr><td>${t('New profiles (30 days)')}</td><td><b>${d.profiles.filter((p) => Date.now() - Date.parse(p.created_at) < 30 * 86400000).length}</b></td></tr></table>`);
      const wc = periodOrders().filter((o) => o.coupon_code && !['cancelled', 'rejected'].includes(o.status)), bd = wc.filter((o) => /^BDAY/.test(o.coupon_code));
      $('#r-off', panel).innerHTML = String(html`<table><tr><td>${t('Orders using a coupon')}</td><td><b>${wc.length}</b></td></tr><tr><td>${t('Coupon money given')}</td><td><b>${fmt.money(wc.reduce((s, o) => s + o.coupon_discount, 0))}</b></td></tr>
        <tr><td>${t('Birthday coupons used')}</td><td><b>${bd.length}</b></td></tr><tr><td>${t('Kitchen offers applied')}</td><td><b>${periodOrders().filter((o) => o.offer_discount > 0).length}</b></td></tr></table>`);
      // kitchens
      const kr = d.rests.map((r) => {
        const os = periodOrders().filter((o) => o.restaurant_id === r.id), dl = os.filter((o) => o.status === 'delivered'), lateN = dl.filter((o) => o.ready_at && o.promised_at && Date.parse(o.ready_at) > Date.parse(o.promised_at) + YK.set('late_after_min', 10) * 60000).length;
        return { r, n: os.length, dn: dl.length, sales: dl.reduce((s, o) => s + o.subtotal, 0), acc: avg(dl.map((o) => ms(o.confirmed_at, o.accepted_at))), cook: avg(dl.map((o) => ms(o.accepted_at, o.ready_at))), late: dl.length ? Math.round((lateN / dl.length) * 100) : null };
      });
      $('#r-kit', panel).innerHTML = kr.length ? String(html`<table><tr><th>${t('Kitchen')}</th><th>${t('Orders')}</th><th>${t('Sales')}</th><th>${t('Accepts in')}</th><th>${t('Cooks in')}</th><th>${t('Late')}</th><th>${t('Rating')}</th></tr>
        ${kr.map((k) => html`<tr><td><b>${k.r.name}</b></td><td>${k.n}</td><td>${fmt.money(k.sales)}</td><td>${fmt.dur(k.acc)}</td><td>${fmt.dur(k.cook)}</td><td>${k.late == null ? '–' : k.late + '%'}</td><td>${YK.ratingChip(k.r)}</td></tr>`)}</table>`) : none;
    }
    function refresh() { if (panel.hidden) { dirty = true; return; } dirty = false; periodSync($('#r-pd', panel), () => c.refresh()); render(); }
    YK.act('ar.csv', () => {
      const cols = ['order_no', 'created_at', 'rest_name', 'area', 'status', 'payment_method', 'subtotal', 'offer_discount', 'coupon_code', 'coupon_discount', 'delivery_fee', 'total', 'paid_amount', 'cod_collected', 'commission_amount', 'confirmed_at', 'accepted_at', 'ready_at', 'picked_up_at', 'delivered_at'];
      const qt = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      const csv = [cols.join(',')].concat(periodOrders().map((o) => cols.map((k) => qt(o[k])).join(','))).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'your-kitchen-orders.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    return { refresh() { refresh(); }, onShow() { if (dirty) refresh(); } };
  } });

  /* ======================= SETTINGS ======================= */
  const GROUPS = [
    { t: 'Business', perm: 'settings', f: [['business_name', 'Business name', 'text'], ['support_phone', 'Support phone (shown to blocked users)', 'text']] },
    { t: 'Payments', perm: 'upi', f: [['upi_id', 'UPI ID customers pay to', 'text'], ['upi_name', 'Name shown in the UPI app', 'text']] },
    { t: 'Cash on delivery and trust (default for every area)', perm: 'settings', f: [['cod_limit', 'Largest order allowed as full cash (₹)', 'number'], ['trust_after', 'Delivered orders before cash is unlocked', 'number'], ['advance_percent', 'Advance % for bigger cash orders', 'number'],
      ['cancel_fee_percent', 'Cancel fee % once food is ready', 'number'], ['max_refusals', 'Block after this many refused orders', 'number'], ['pay_timeout_min', 'Cancel unpaid UPI orders after (minutes)', 'number'], ['free_delivery_above', 'Free delivery above (₹)', 'number']] },
    { t: 'Timing and alerts', perm: 'settings', f: [['travel_minutes', 'Average ride time (minutes)', 'number'], ['late_after_min', 'Mark order late after (minutes)', 'number'], ['kitchen_alert_min', 'Alert me if a kitchen has not accepted in (minutes)', 'number'], ['review_delay_min', 'Ask for a rating this long after delivery (minutes)', 'number']] },
    { t: 'Birthday gift', perm: 'settings', f: [['birthday_percent', 'Birthday discount %', 'number'], ['birthday_cap', 'Maximum birthday discount (₹)', 'number'], ['birthday_min', 'Minimum order for birthday coupon (₹)', 'number'], ['birthday_valid_days', 'Valid for (days after birthday)', 'number']] },
    { t: 'Delivery fee by distance (type true or false)', perm: 'settings', f: [['dist_fee_on', 'Charge by distance (kitchen needs a map pin)', 'text']] },
    { t: 'Late-night delivery extra (type true or false)', perm: 'settings', f: [['night_on', 'Charge a late-night extra', 'text'], ['night_from', 'From (24h, India time, like 22:00)', 'text'], ['night_to', 'Until (like 06:00)', 'text'], ['night_extra', 'Extra amount (₹)', 'number']] },
    { t: 'Safety switches (type true or false)', perm: 'settings', f: [['kitchen_kyc_required', 'Kitchens need approved papers to accept orders', 'text'], ['pickup_code_required', 'Rider must enter the kitchen pickup code', 'text'], ['rider_cancel_fine', 'Fine when a rider gives back an order (₹)', 'number'], ['rider_penalty_rating', 'Rating points lost per late cancel', 'number'], ['tiles_on', 'Show the offer tiles on the customer home', 'text'], ['kitchen_agreement', 'Kitchen agreement text', 'area']] },
    { t: 'Delivery limits and rider pay', perm: 'settings', f: [['service_radius_km', 'Do not deliver beyond (km from kitchen, 0 = no limit)', 'number'], ['rider_pay_per_delivery', 'Rider pay per delivery (₹, shown in rider earnings)', 'number'], ['rider_sched_free_min', 'Rider may give back a scheduled order free until (minutes before)', 'number'], ['silent_rider_min', 'Alert if a rider with food sends no location for (minutes)', 'number'], ['archive_days', 'Keep order history for (days)', 'number'], ['slot_lunch', 'Lunch slot time (like 12:30)', 'text'], ['slot_evening', 'Evening slot time', 'text'], ['slot_dinner', 'Dinner slot time', 'text'], ['greeting_override', 'Greeting for customers today (empty = automatic, e.g. Happy Durga Puja!)', 'text']] },
    { t: 'Rider agreement', perm: 'settings', f: [['rider_agreement_version', 'Agreement version (change it when you edit the text)', 'text'], ['rider_agreement', 'Agreement text shown to new riders', 'area']] },
  ];
  YK.adminSections.push({ id: 'settings', label: 'Settings', icon: '⚙️', perms: ['settings', 'upi'], mount(panel, c) {
    panel.innerHTML = String(html`<div id="s-form"></div><button class="btn block lg mt" data-act="as.save">${t('Save settings')}</button>`);
    const form = $('#s-form', panel);
    let built = false;
    function build() {
      form.innerHTML = GROUPS.map((g) => {
        const ok = c.can(g.perm);
        return String(html`<div class="card"><h3>${t(g.t)}</h3>${ok ? '' : html`<div class="locked">🔒 ${t('Only people with the “{p}” permission can change this.', { p: g.perm })}</div>`}
          ${g.f.map((f) => f[2] === 'area'
            ? html`<label class="fld"><span>${t(f[1])}</span><textarea data-k="${f[0]}" data-t="text" rows="8" ${ok ? '' : 'disabled'}>${YK.set(f[0], '')}</textarea></label>`
            : html`<label class="fld"><span>${t(f[1])}</span><input data-k="${f[0]}" data-t="${f[2]}" type="${f[2]}" ${f[2] === 'number' ? 'step="any" min="0"' : ''} value="${YK.set(f[0], '')}" ${ok ? '' : 'disabled'}></label>`)}</div>`);
      }).join('');
      built = true;
    }
    function refresh() {
      if (!built) return build();
      YK.$$('[data-k]', form).forEach((i) => { if (document.activeElement !== i && !i.dataset.dirty) i.value = YK.set(i.dataset.k, ''); });
    }
    form.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.k) e.target.dataset.dirty = 1; });
    YK.act('as.save', async () => {
      const vals = {};
      YK.$$('[data-k]', form).forEach((i) => {
        if (i.disabled) return;
        const isNum = i.dataset.t === 'number', v = isNum ? Number(i.value) : i.value.trim();
        if (isNum && (i.value === '' || !isFinite(v) || v < 0)) throw new Error(t('Enter a valid number for') + ' “' + i.closest('label').firstElementChild.textContent + '”');
        if (!isNum && !v && !['support_phone'].includes(i.dataset.k)) throw new Error(t('This cannot be empty:') + ' ' + i.closest('label').firstElementChild.textContent);
        if (v !== YK.set(i.dataset.k, '')) vals[i.dataset.k] = v;
      });
      if (!Object.keys(vals).length) return YK.toast(t('Nothing changed'));
      await YK.rpc('admin_save_settings', { p_values: vals });
      await YK.loadGlobals(); YK.$$('[data-k]', form).forEach((i) => delete i.dataset.dirty);
      YK.toast(t('Settings saved'), 'ok'); c.refresh();
    });
    return { refresh };
  } });

  /* ======================= AUDIT (main admin only) ======================= */
  YK.adminSections.push({ id: 'audit', label: 'Audit', icon: '🧾', adminOnly: true, mount(panel, c) {
    panel.innerHTML = String(html`<p class="muted mb">${t('Everything your team did: blocks, role changes, payments, settings. Only you can see this.')}</p>
      <div class="row gap wrap mb"><select id="au-a" class="auto"></select><select id="au-u" class="auto"></select><input id="au-q" placeholder="${t('Search')}" style="max-width:220px"></div><div id="au-list" class="card"></div>`);
    const HOT = ['user_blocked', 'user_unblocked', 'role_changed', 'perms_changed', 'setting_changed', 'rating_overridden'];
    let sig = '';
    const render = () => {
      const fa = $('#au-a', panel).value, fu = $('#au-u', panel).value, fq = $('#au-q', panel).value.toLowerCase();
      const rows = d.audit.filter((a) => (!fa || a.action === fa) && (!fu || a.actor === fu) && (!fq || JSON.stringify(a).toLowerCase().includes(fq)));
      $('#au-list', panel).innerHTML = rows.length ? rows.slice(0, 150).map((a) => {
        const tg = d.pmap.get(a.target), tname = tg ? tg.name || '(no name)' : a.target;
        return String(html`<div class="au ${HOT.includes(a.action) ? 'hot' : ''}"><div class="row between"><b>${a.action.replace(/_/g, ' ')}</b><span class="small muted">${fmt.date(a.at)} ${fmt.time(a.at)}</span></div>
          <div class="small">${t('by')} <b>${pname(a.actor) !== '–' ? pname(a.actor) : (a.actor_name || t('unknown'))}</b>${a.target ? html` · ${t('on')} <b>${tname}</b>` : ''}</div>
          ${a.detail && Object.keys(a.detail).length ? html`<div class="small muted">${JSON.stringify(a.detail)}</div>` : ''}</div>`);
      }).join('') : `<div class="empty">${t('Nothing logged yet.')}</div>`;
    };
    function refresh() {
      const acts = [...new Set(d.audit.map((a) => a.action))].sort(), users = [...new Set(d.audit.map((a) => a.actor).filter(Boolean))];
      const s = acts.join() + users.join();
      if (s !== sig) {
        sig = s; const A = $('#au-a', panel), U = $('#au-u', panel), av = A.value, uv = U.value;
        A.innerHTML = `<option value="">${t('All actions')}</option>` + acts.map((x) => `<option value="${YK.esc(x)}">${YK.esc(x.replace(/_/g, ' '))}</option>`).join('');
        U.innerHTML = `<option value="">${t('Everyone')}</option>` + users.map((x) => `<option value="${YK.esc(x)}">${YK.esc(pname(x))}</option>`).join('');
        A.value = av; U.value = uv;
      }
      render();
    }
    panel.addEventListener('input', render); panel.addEventListener('change', render);
    return { refresh };
  } });

  /* ======================= SHELL ======================= */
  function mount(root) {
    mounted = {}; timers = [];
    sections = (YK.adminSections || []).filter((s) => (s.adminOnly ? isMain() : canAny(s.perms || [])))
      .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
    if (!sections.length) {
      root.innerHTML = String(html`<div class="empty"><div class="big">🔑</div><p><b>${t('No admin tools switched on yet')}</b></p><p>${t('Ask the main admin to give you permissions. They can do it in “Semi-admin powers”.')}</p></div>`);
      return () => {};
    }
    T = YK.tabs(root, sections.map((s) => ({ id: s.id, label: t(s.label), icon: s.icon })), sections[0].id);
    sections.forEach((s) => {
      const p = T.panel(s.id); p.innerHTML = YK.skeleton(2);
      try { p.innerHTML = ''; mounted[s.id] = s.mount(p, ctx) || {}; } catch (e) { console.error(e); p.innerHTML = '<div class="empty">' + YK.esc(t('This part could not start:') + ' ' + e.message) + '</div>'; }
    });
    T.onShow = (id) => { const m = mounted[id]; if (m) { if (m.onShow) m.onShow(); else if (m.refresh) m.refresh(); } };
    stopLive = YK.live(['orders', 'profiles', 'restaurants', 'menu_items', 'change_requests', 'complaints', 'reviews', 'rider_kyc', 'kitchen_kyc', 'rider_penalties', 'cash_settlements', 'zones', 'coupons'], refresh, 12000);
    return () => {
      if (stopLive) stopLive(); stopLive = null; timers.forEach(clearInterval); timers = [];
      Object.values(mounted).forEach((m) => { try { if (m.unmount) m.unmount(); } catch (e) {} }); mounted = {};
    };
  }
  return { mount };
})();

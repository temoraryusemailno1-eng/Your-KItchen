/* Your Kitchen V1.07 - Admin "Health": what needs attention, announcement banner, CSV exports, backup. Loaded BEFORE admin.js. */
YK.adminSections = YK.adminSections || [];
(function () {
  'use strict';
  const { html, $ } = YK;
  const save = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const qt = (v) => { v = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const toCsv = (rows, cols) => [cols.join(',')].concat(rows.map((r) => cols.map((k) => qt(r[k])).join(','))).join('\n');
  const stamp = () => new Date().toISOString().slice(0, 10);

  YK.adminSections.push({ id: 'health', label: 'Health', icon: '🩺', perms: ['reports'], mount(panel, ctx) {
    const { d, h, can, isMain } = ctx, t = h.t;
    panel.innerHTML = String(html`<div id="hl-cards" class="kpis">${YK.raw(YK.skeleton(2))}</div>
      <div class="sec-title">${t('Needs attention')}</div><div id="hl-warn"></div>
      ${can('settings') ? html`<div class="sec-title">${t('Announcement for customers')}</div><div class="card"><label class="fld"><span>${t('Message (empty = remove)')}</span><input id="hl-ann" maxlength="200" placeholder="${t('Heavy rain, deliveries may be late')}"></label>
        <label class="fld"><span>${t('Show for (hours, 0 = until removed)')}</span><input id="hl-hrs" type="number" min="0" value="6"></label>
        <button class="btn block" data-act="hl.ann">${t('Publish')}</button></div>` : ''}
      ${isMain() ? html`<div class="sec-title">${t('Clean up')}</div><div class="card"><p class="small muted">${t('Deletes papers of rejected or former riders and kitchens, complaint photos older than 90 days, and old order history. Take a backup first.')}</p><button class="btn ghost" data-act="hl.clean">🧹 ${t('Clean up old data')}</button></div>` : ''}
      <div class="sec-title">${t('Download')}</div><div class="card"><div class="row gap wrap">
        <button class="btn ghost" data-act="hl.csv" data-k="kitchens">${t('Kitchens CSV')}</button>
        <button class="btn ghost" data-act="hl.csv" data-k="payouts">${t('Payouts CSV')}</button>
        <button class="btn ghost" data-act="hl.csv" data-k="people">${t('People CSV')}</button>
        ${isMain() ? html`<button class="btn" data-act="hl.bk">💾 ${t('Full backup (JSON)')}</button>` : ''}</div>
        <p class="small muted mt">${t('Backup has menus, prices, areas, settings, orders and payouts. Phone numbers and papers are not included. Keep it somewhere safe (Drive or email to yourself) every week.')}</p></div>`);
    let inFlight = false;
    async function render() {
      if (inFlight) return; inFlight = true;
      try {
        const x = await YK.rpc('admin_health2');
        const card = (l, v, bad) => String(html`<div class="kpi ${bad ? 'bad' : ''}"><small>${t(l)}</small><b>${v}</b></div>`);
        $('#hl-cards', panel).innerHTML = card('Orders in 24 hours', x.orders_24h) + card('Riders online', x.riders_online, x.riders_online === 0) + card('Cash not settled', YK.fmt.money(x.cash_unsettled), x.cash_old > 0)
          + card('Database size', x.db_mb + ' MB', x.db_mb > 400) + card('Photos size', x.photos_mb + ' MB', x.photos_mb > 800) + card('People', x.users);
        const w = [];
        if (x.not_accepted) w.push('🔔 ' + x.not_accepted + ' ' + t('orders waiting more than 10 minutes for the kitchen'));
        if (x.no_rider) w.push('🛵 ' + x.no_rider + ' ' + t('ready orders have no rider for 5+ minutes. Assign one from Live.'));
        if (x.stuck_payment) w.push('💳 ' + x.stuck_payment + ' ' + t('UPI orders waiting for payment more than 30 minutes'));
        if (x.cash_old > 0) w.push('💵 ' + YK.fmt.money(x.cash_old) + ' ' + t('cash is older than 2 days and not settled. Ask the riders to hand it over.'));
        if (x.rider_papers + x.kitchen_papers) w.push('🪪 ' + (x.rider_papers + x.kitchen_papers) + ' ' + t('papers waiting for approval'));
        if (x.open_complaints) w.push('⚠ ' + x.open_complaints + ' ' + t('open complaints'));
        if (x.pin_tickets) w.push('🔑 ' + x.pin_tickets + ' ' + t('PIN help requests'));
        if (x.silent_riders) w.push('📡 ' + x.silent_riders + ' ' + t('riders carrying food have not sent a location for a while. Call them.'));
        if (x.cash_mismatch_7d) w.push('💵 ' + x.cash_mismatch_7d + ' ' + t('cash mismatches in 7 days, short by') + ' ' + YK.fmt.money(Math.abs(x.cash_short_7d)));
        if (x.scheduled_today) w.push('🗓 ' + x.scheduled_today + ' ' + t('scheduled orders for today'));
        if (x.email_mode !== 'brevo') w.push('✉ ' + t('Email codes are off (add the Brevo key to switch them on).'));
        if (x.db_mb > 400) w.push('🗄 ' + t('Database is close to the free 500 MB limit. Take a backup and clear old data.'));
        $('#hl-warn', panel).innerHTML = w.length ? w.map((m) => '<div class="note mb">' + YK.esc(m) + '</div>').join('') : '<div class="empty">✅ ' + YK.esc(t('Everything looks fine.')) + '</div>';
      } catch (e) { $('#hl-cards', panel).innerHTML = '<p class="muted">' + YK.esc(e.message) + '</p>'; } finally { inFlight = false; }
    }
    YK.act('hl.ann', async () => { await YK.rpc('admin_set_announcement', { p_body: $('#hl-ann', panel).value, p_hours: parseInt($('#hl-hrs', panel).value, 10) || 0 }); YK.toast(t('Saved'), 'ok'); });
    YK.act('hl.csv', (b) => {
      const k = b.dataset.k;
      if (k === 'kitchens') save('kitchens-' + stamp() + '.csv', toCsv(d.rests, ['name', 'kind', 'cuisine', 'is_active', 'is_open', 'prep_minutes', 'offer_percent', 'rating_avg', 'rating_count']), 'text/csv');
      else if (k === 'payouts') save('payouts-' + stamp() + '.csv', toCsv(d.payouts, ['paid_at', 'restaurant_id', 'amount', 'note']), 'text/csv');
      else save('people-' + stamp() + '.csv', toCsv(d.profiles.map((p) => ({ name: p.name, role: p.role, blocked: p.blocked, delivered: p.delivered_count, created: p.created_at })), ['name', 'role', 'blocked', 'delivered', 'created']), 'text/csv');
    });
    YK.act('hl.clean', async () => {
      const plan = await YK.rpc('admin_cleanup_plan');
      if (!(await YK.confirm(t('Clean up old data?'), (plan.kyc.length + plan.reports.length) + ' ' + t('old files will be deleted for good.'), t('Yes, clean up'), true))) return;
      const rm = async (bucket, paths) => { for (let i = 0; i < paths.length; i += 50) { const r = await YK.sb.storage.from(bucket).remove(paths.slice(i, i + 50)); if (r.error) throw new Error(r.error.message); } };
      await rm('kyc', plan.kyc.filter(Boolean)); await rm('reports', plan.reports.filter(Boolean));
      const r = await YK.rpc('admin_cleanup_apply'); YK.toast(t('Cleaned') + ': ' + r.rider_kyc + ' ' + t('rider papers') + ', ' + r.kitchen_kyc + ' ' + t('kitchen papers') + ', ' + r.photos + ' ' + t('photos') + ', ' + r.events + ' ' + t('old events'), 'ok');
    });
    YK.act('hl.bk', async () => { const j = await YK.rpc('admin_backup'); save('your-kitchen-backup-' + stamp() + '.json', JSON.stringify(j), 'application/json'); YK.toast(t('Backup downloaded'), 'ok'); });
    return { refresh: render, onShow: render };
  } });
})();

/* ---------- Maintenance: separate switches for customers, kitchens, riders ---------- */
(function () {
  'use strict';
  const { html, $ } = YK;
  const G = [['customer', '🍽️', 'Customers', 'Cannot place orders'], ['kitchen', '👩‍🍳', 'Kitchens', 'Cannot accept orders'], ['rider', '🛵', 'Riders', 'Cannot take deliveries']];
  YK.adminSections.push({ id: 'maint', label: 'Maintenance', icon: '🛠️', perms: ['settings'], mount(panel, ctx) {
    const t = ctx.h.t; let st = { customer: false, kitchen: false, rider: false, message: '' };
    const draw = () => {
      panel.innerHTML = String(html`<p class="muted mb">${t('Switch on for a group and everyone in it sees the maintenance page. Admins are never blocked.')}</p>
        ${G.map(([k, ic, n, d]) => html`<div class="card mt-row"><span class="mt-ic">${ic}</span><div class="grow"><b>${t(n)}</b><div class="small muted">${st[k] ? t(d) : t('Working normally')}</div></div>
          <button type="button" class="swipe ${st[k] ? 'on' : ''}" role="switch" aria-checked="${st[k] ? 'true' : 'false'}" data-k="${k}" aria-label="${t(n)}"><i></i></button></div>`)}
        <label class="fld"><span>${t('Message shown to them')}</span><input id="mt-msg" maxlength="200" value="${st.message}"></label>
        <button class="btn block" data-act="mt.msg">${t('Save message')}</button>`);
    };
    async function load() { const x = await YK.rpc('maintenance_status'); if (x) st = x; draw(); }
    async function flip(k, on) {
      if (!!st[k] === on) return;
      const g = G.find((x) => x[0] === k);
      if (on && !(await YK.confirm(t('Switch on maintenance?'), t(g[2]) + ': ' + t('everyone in this group will see the maintenance page and cannot order.'), t('Yes, switch on'), true))) return draw();
      try { await YK.rpc('admin_set_maintenance', { p_group: k, p_on: on, p_message: ($('#mt-msg', panel) || {}).value || null }); st[k] = on; YK.toast(on ? t('Maintenance is ON') : t('Maintenance is OFF'), 'ok'); } catch (e) { YK.toast(e.message, 'err'); }
      draw();
    }
    let sx = null;
    panel.addEventListener('pointerdown', (e) => { const b = e.target.closest('.swipe'); sx = b ? e.clientX : null; });
    panel.addEventListener('pointerup', (e) => { const b = e.target.closest('.swipe'); if (!b) return; const dx = e.clientX - sx; const k = b.dataset.k; if (Math.abs(dx) > 14) flip(k, dx > 0); else flip(k, !st[k]); sx = null; });
    panel.addEventListener('keydown', (e) => { const b = e.target.closest('.swipe'); if (b && e.key === ' ') { e.preventDefault(); flip(b.dataset.k, !st[b.dataset.k]); } });
    YK.act('mt.msg', async () => { try { await YK.rpc('admin_set_maintenance', { p_group: 'customer', p_on: !!st.customer, p_message: $('#mt-msg', panel).value }); YK.toast(t('Saved'), 'ok'); } catch (e) { YK.toast(e.message, 'err'); } });
    draw(); load();
    return { refresh: load, onShow: load };
  } });
})();

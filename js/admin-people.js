/* Your Kitchen V2 - Admin sections: People, Semi-admin powers, Rider approvals (KYC). Loaded BEFORE admin.js. */
YK.adminSections = YK.adminSections || [];
(function () {
  'use strict';
  const { html, $, fmt } = YK;

  /* The 16 permissions a semi-admin can be given (main admin always has all). */
  YK.PERMS = [
    { group: 'Orders & money', items: [
      ['orders', 'See and cancel orders', 'Live board, order history, cancel a running order.'],
      ['payments', 'Check payments, refunds, rider cash', 'Verify UPI payments, send refunds, settle rider cash.'],
      ['payouts', 'Pay kitchens', 'See what each kitchen is owed and mark payouts as paid.'],
      ['reports', 'See reports', 'Sales, speed, heatmap, CSV export.'] ] },
    { group: 'Menu & kitchens', items: [
      ['menu', 'Edit menus', 'Dishes, prices, discounts, photos, categories, stock and day/night timing.'],
      ['requests', 'Approve kitchen requests', 'New dishes, price changes and offers that kitchens ask for.'],
      ['kitchens', 'Manage kitchens', 'Add or edit kitchens, shops, hours, commission, Telegram group.'] ] },
    { group: 'People', items: [
      ['users', 'See users, block / unblock', 'Open any user, block or unblock them.'],
      ['pii', 'See private details', 'Phone numbers, alternative number, email, birthday, addresses.'],
      ['promote', 'Promote to kitchen or rider', 'Cannot make admins or semi-admins (main admin only).'],
      ['kyc', 'Approve riders (Aadhaar papers)', 'See the uploaded papers and approve or reject riders.'] ] },
    { group: 'Growth & feedback', items: [
      ['feedback', 'Ratings & complaints', 'Hide reviews, answer complaints, change the rating shown to customers.'],
      ['coupons', 'Coupons & offers', 'Create coupons, birthday and first-order offers.'],
      ['zones', 'Delivery areas', 'Delivery fee and cash-on-delivery rules for each area.'] ] },
    { group: 'Business settings', items: [
      ['settings', 'Business rules', 'COD limit, trust rules, cancel fee, timings and so on.'],
      ['upi', 'Change the UPI ID', 'Where customer payments go. Keep this for people you trust.'] ] },
  ];
  const ALL_PERMS = YK.PERMS.flatMap((g) => g.items.map((i) => i[0]));
  const permLabel = (k) => { for (const g of YK.PERMS) for (const i of g.items) if (i[0] === k) return i[1]; return k; };

  /* ======================= PEOPLE ======================= */
  YK.adminSections.push({ id: 'people', label: 'People', icon: '👥', perms: ['users', 'promote', 'pii'], mount(panel, ctx) {
    const { d, can, isMain, h } = ctx, t = h.t;
    let q = '', flt = 'all';
    panel.innerHTML = String(html`<div class="row gap mb wrap"><input id="pp-q" placeholder="${t('Search name or role')}" style="max-width:320px"></div>
      <div class="chips" id="pp-f">${[['all', 'Everyone'], ['customer', 'Customers'], ['kitchen', 'Kitchen'], ['rider', 'Riders'], ['semi_admin', 'Semi-admins'], ['blocked', 'Blocked']]
        .map((x) => html`<button class="chip ${x[0] === 'all' ? 'on' : ''}" data-f="${x[0]}"><b>${t(x[1])}</b></button>`)}</div>
      <div class="grid2" id="pp-list">${YK.raw(YK.skeleton(3))}</div>`);

    const stat = (id) => {
      const os = d.orders.filter((o) => o.customer_id === id && !['cancelled', 'rejected'].includes(o.status));
      return { n: os.length, spend: os.filter((o) => o.status === 'delivered').reduce((s, o) => s + o.total, 0) };
    };
    const card = (p) => { const s = stat(p.id); return html`<div class="row between"><div><b>${p.name || t('(no name)')}</b> <span class="role">${p.role.replace('_', '-')}</span>
        ${p.blocked ? html`<span class="pill bad">${t('Blocked')}</span>` : ''}${p.role === 'rider' && p.rider_status !== 'approved' ? html`<span class="pill warn">${t('Papers')}: ${p.rider_status}</span>` : ''}
        ${!p.profile_done ? html`<span class="pill done">${t('Profile not finished')}</span>` : ''}</div>
        <span class="small muted">${fmt.date(p.created_at)}</span></div>
      <div class="row between small mt"><span>${t('Delivered')} <b>${p.delivered_count}</b> · ${t('Refused')} <b>${p.refusal_count}</b>${p.rating_count ? html` · ★ ${p.rating_avg}` : ''}</span><span>${s.n} ${t('orders')} · ${fmt.money(s.spend)}</span></div>
      <button class="btn ghost sm mt" data-act="ap.open" data-id="${p.id}">${t('Open')}</button>`; };

    const render = () => {
      let list = d.profiles.filter((p) => !q || (p.name + ' ' + p.role).toLowerCase().includes(q));
      if (flt === 'blocked') list = list.filter((p) => p.blocked); else if (flt !== 'all') list = list.filter((p) => p.role === flt);
      YK.patchList($('#pp-list', panel), list.slice(0, 150), (p) => p.id, card, { stateOf: (p) => (p.blocked ? 'late' : ''), empty: t('Nobody found.') });
    };
    $('#pp-q', panel).addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); render(); });
    $('#pp-f', panel).addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b) return; flt = b.dataset.f; YK.$$('#pp-f .chip', panel).forEach((c) => c.classList.toggle('on', c === b)); render(); });

    YK.act('ap.open', (b) => openUser(b.dataset.id));

    async function openUser(id) {
      const p = d.pmap.get(id); if (!p) return;
      const os = d.orders.filter((o) => o.customer_id === id).slice(0, 8);
      const cs = d.complaints.filter((c) => c.customer_id === id), rv = d.reviews.filter((r) => r.customer_id === id);
      const hist = isMain() ? d.audit.filter((a) => a.target === id && ['user_blocked', 'user_unblocked', 'role_changed', 'perms_changed'].includes(a.action)).slice(0, 6) : [];
      const pm = {}; d.orders.filter((o) => o.customer_id === id).forEach((o) => { pm[o.payment_method] = (pm[o.payment_method] || 0) + 1; });
      const mayRole = can('promote') || isMain();
      const roles = [['customer', 'Customer'], ['kitchen', 'Kitchen / shop staff'], ['cloud', 'Cloud kitchen member (cook)'], ['rider', 'Rider']].concat(isMain() ? [['semi_admin', 'Semi-admin'], ['admin', 'Main admin']] : []);
      const w = YK.sheet(String(html`<h3>${p.name || t('(no name)')} <span class="role">${p.role.replace('_', '-')}</span></h3>
        <div class="small muted">${t('Joined')} ${fmt.date(p.created_at)} · ${t('Delivered')} ${p.delivered_count} · ${t('Refused')} ${p.refusal_count}${p.rating_count ? ' · ★ ' + p.rating_avg + ' (' + p.rating_count + ')' : ''}</div>
        ${p.blocked ? html`<p class="pill bad mt">${t('Blocked')}: ${p.block_reason || ''}</p>` : ''}
        <div class="card" style="margin:12px 0 0;box-shadow:none;background:var(--soft)" id="u-pii"><div class="small muted">${can('pii') ? t('Loading private details…') : '🔒 ' + t('Hidden. Needs the “See private details” permission.')}</div></div>
        <div class="sec-title">${t('Activity')}</div>
        <div class="small">${t('Payment methods')}: ${Object.keys(pm).length ? Object.entries(pm).map((e) => e[0].replace('_', ' ') + ' ×' + e[1]).join(', ') : '–'} · ${t('Reviews given')}: ${rv.length} · ${t('Complaints')}: ${cs.length}</div>
        ${os.length ? html`<table class="mt">${os.map((o) => html`<tr><td>${o.order_no}</td><td>${YK.statusLabel(o)}</td><td>${fmt.money(o.total)}</td><td class="small muted">${fmt.date(o.created_at)}</td></tr>`)}</table>` : html`<p class="small muted">${t('No orders (or you cannot see orders).')}</p>`}
        ${cs.length ? html`<div class="small mt"><b>${t('Complaints')}</b>${cs.slice(0, 3).map((c) => html`<div>• ${c.against}: ${c.body} <span class="pill ${c.status === 'open' ? 'warn' : 'done'}">${c.status}</span></div>`)}</div>` : ''}
        ${hist.length ? html`<div class="small mt"><b>${t('History')}</b>${hist.map((a) => html`<div>• ${a.action.replace(/_/g, ' ')} ${t('by')} ${a.actor_name || h.pname(a.actor)} · ${fmt.date(a.at)}${a.detail && a.detail.reason ? ' · ' + a.detail.reason : ''}</div>`)}</div>` : ''}
        ${can('users') ? html`<div class="row gap mt"><button class="btn ${p.blocked ? 'ok' : 'danger'} grow" data-block>${p.blocked ? t('Unblock') : t('Block this user')}</button></div>` : ''}
        ${mayRole ? html`<div class="sec-title">${t('Role')}</div>
          <label class="fld"><select id="u-role">${roles.map((r) => html`<option value="${r[0]}" ${r[0] === p.role ? 'selected' : ''}>${t(r[1])}</option>`)}</select></label>
          <div id="u-rests" hidden><div class="small muted mb">${t('Pick every kitchen or shop this person works for. They get all their orders.')}</div>
            ${d.rests.map((r) => html`<label class="opt"><input type="checkbox" value="${r.id}" ${d.staff.some((s) => s.user_id === id && s.restaurant_id === r.id) ? 'checked' : ''}><span><b>${r.name}</b><br><span class="small muted">${r.kind}</span></span></label>`)}</div>
          <div id="u-cloud" hidden><div class="small muted mb">${t('Cloud kitchen member: pick the shared storefront, then tick only the dishes this person makes. They will see only those dishes.')}</div>
            <label class="fld"><select id="u-cloud-r"><option value="">${t('Choose a cloud kitchen')}</option>${d.rests.filter((r) => r.kind === 'cloud').map((r) => html`<option value="${r.id}">${r.name}</option>`)}</select></label>
            <div id="u-cloud-i"></div></div>
          <button class="btn block" data-role>${t('Save role')}</button>
          <p class="small muted mt">${isMain() ? t('Riders must upload their papers and be approved before they can deliver.') : t('Making someone an admin or semi-admin is only for the main admin.')}</p>` : ''}
        <button class="btn ghost block mt" data-close>${t('Close')}</button>`));
      const sync = () => { const r = $('#u-role', w); if (r) { $('#u-rests', w).hidden = r.value !== 'kitchen'; $('#u-cloud', w).hidden = r.value !== 'cloud'; } };
      const cl = $('#u-cloud-r', w);
      if (cl) cl.addEventListener('change', () => { $('#u-cloud-i', w).innerHTML = cl.value ? d.items.filter((i) => i.restaurant_id === cl.value && i.is_active).map((i) => String(html`<label class="opt"><input type="checkbox" value="${i.id}" ${i.maker_id === id ? 'checked' : ''}><span><b>${i.name}</b> <span class="small muted">${i.maker_id && i.maker_id !== id ? t('(made by someone else)') : ''}</span></span></label>`)).join('') : ''; });
      if ($('#u-role', w)) { $('#u-role', w).addEventListener('change', sync); sync(); }
      if (can('pii')) {
        Promise.all([YK.sb.from('contacts').select('*').eq('user_id', id), YK.sb.from('addresses').select('*').eq('user_id', id)]).then(([c, a]) => {
          const ct = (c.data || [])[0], ad = a.data || [], el = $('#u-pii', w); if (!el) return;
          el.innerHTML = ct ? String(html`<div class="small"><b>${t('Phone')}</b> +91 ${ct.phone} · <b>${t('Alternative')}</b> ${ct.alt_phone || '–'}<br><b>${t('Email')}</b> ${ct.email || '–'} · <b>${t('Birthday')}</b> ${ct.dob ? new Date(ct.dob).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '–'}</div>
            ${ad.map((x) => html`<div class="small mt">📍 <b>${x.label}</b>: ${x.line}${x.landmark ? ' (' + x.landmark + ')' : ''}${x.maps_url ? html` <a href="${x.maps_url}" target="_blank" rel="noopener">map</a>` : ''}</div>`)}`) : '<div class="small muted">–</div>';
        });
      }
      w.addEventListener('click', async (e) => {
        if (e.target.closest('[data-block]')) {
          let reason = null;
          if (!p.blocked) { reason = await YK.ask(t('Block this user'), t('Reason (saved in the log)'), t('Block'), t('e.g. refused two orders')); if (reason === null) return; }
          try { const bb = e.target.closest('[data-block]'); bb.disabled = true; await YK.rpc('admin_set_blocked', { p_user: id, p_blocked: !p.blocked, p_reason: reason });
            p.blocked = !p.blocked; p.block_reason = p.blocked ? reason : null; YK.toast(p.blocked ? t('Blocked') : t('Unblocked'), 'ok'); w.close(); render(); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); const bb = $('[data-block]', w); if (bb) bb.disabled = false; }
        }
        if (e.target.closest('[data-role]')) {
          const role = $('#u-role', w).value, ks = YK.$$('#u-rests input:checked', w).map((x) => x.value);
          if (role === 'cloud') {
            const rid = $('#u-cloud-r', w).value, its = YK.$$('#u-cloud-i input:checked', w).map((x) => x.value);
            if (!rid || !its.length) return YK.toast(t('Choose the cloud kitchen and at least one dish'), 'err');
            const sb2 = e.target.closest('[data-role]'); sb2.disabled = true;
            try { await YK.rpc('admin_set_cloud_member', { p_user: id, p_rest: rid, p_items: its }); w.close(); YK.toast(t('Cook added to the cloud kitchen'), 'ok'); ctx.refresh(); }
            catch (ex) { YK.toast(ex.message, 'err'); sb2.disabled = false; }
            return;
          }
          if (role === p.role && role !== 'kitchen') return YK.toast(t('Nothing changed'));
          if (['admin', 'semi_admin'].includes(role) && !(await YK.confirm(t('Give admin access?'), t('This person will be able to manage the business.'), t('Yes, promote')))) return;
          const sb = e.target.closest('[data-role]'); sb.disabled = true; sb.textContent = t('Saving…');
          try { await YK.rpc('admin_set_role', { p_user: id, p_role: role, p_restaurants: role === 'kitchen' ? ks : null });
            // update the screen at once; the full reload runs quietly in the background (this is what made role changes feel slow)
            p.role = role; d.staff = d.staff.filter((x) => x.user_id !== id).concat(role === 'kitchen' ? ks.map((r) => ({ user_id: id, restaurant_id: r })) : []);
            w.close(); render(); YK.toast(t('Role updated'), 'ok'); ctx.refresh();
            if (role === 'semi_admin') YK.toast(t('Now set their powers in “Semi-admin powers”.'), 'ok'); } catch (ex) { YK.toast(ex.message, 'err'); sb.disabled = false; sb.textContent = t('Save role'); }
        }
      });
    }
    return { refresh: render };
  } });

  /* ======================= SEMI-ADMIN POWERS (main admin only) ======================= */
  YK.adminSections.push({ id: 'powers', label: 'Powers', icon: '🛡️', adminOnly: true, mount(panel, ctx) {
    const { d, h } = ctx, t = h.t;
    panel.innerHTML = String(html`<div class="row between mb wrap gap"><div><h2 style="margin:0">${t('Semi-admin powers')}</h2>
      <p class="small muted">${t('Each semi-admin gets only the powers you switch on. They can never make admins or semi-admins.')}</p></div>
      <button class="btn" data-act="pw.add">＋ ${t('Make someone a semi-admin')}</button></div><div class="grid2" id="pw-list">${YK.raw(YK.skeleton(2))}</div>`);
    const render = () => {
      const list = d.profiles.filter((p) => p.role === 'semi_admin');
      YK.patchList($('#pw-list', panel), list, (p) => p.id, (p) => html`<div class="row between"><b>${p.name || t('(no name)')}</b>${p.blocked ? html`<span class="pill bad">${t('Blocked')}</span>` : ''}</div>
        <div class="mt">${(p.perms || []).length ? (p.perms || []).map((k) => html`<span class="pill info" style="margin:2px">${permLabel(k)}</span>`) : html`<span class="small muted">${t('No powers yet')}</span>`}</div>
        <div class="row gap mt"><button class="btn sm" data-act="pw.edit" data-id="${p.id}">${t('Edit powers')}</button>
        <button class="btn ghost sm" data-act="pw.demote" data-id="${p.id}">${t('Remove semi-admin')}</button></div>`, { empty: t('No semi-admins yet. Tap “Make someone a semi-admin”.') });
    };
    YK.act('pw.edit', (b) => edit(b.dataset.id));
    YK.act('pw.demote', async (b) => {
      if (!(await YK.confirm(t('Remove semi-admin?'), t('They become a normal customer again.'), t('Remove'), true))) return;
      await YK.rpc('admin_set_role', { p_user: b.dataset.id, p_role: 'customer', p_restaurants: null }); ctx.refresh();
    });
    YK.act('pw.add', () => {
      const w = YK.sheet(String(html`<h3>${t('Make someone a semi-admin')}</h3><input id="pw-q" placeholder="${t('Search by name')}"><div id="pw-res" class="mt"></div>`));
      const res = () => {
        const q = $('#pw-q', w).value.trim().toLowerCase();
        const l = d.profiles.filter((p) => p.role !== 'admin' && p.role !== 'semi_admin' && p.profile_done && (!q || p.name.toLowerCase().includes(q))).slice(0, 8);
        $('#pw-res', w).innerHTML = l.length ? l.map((p) => String(html`<div class="row between mb"><span><b>${p.name}</b> <span class="small muted">${p.role}</span></span><button class="btn sm" data-pick="${p.id}">${t('Choose')}</button></div>`)).join('') : `<div class="empty small">${YK.esc(t('Nobody found.'))}</div>`;
      };
      $('#pw-q', w).addEventListener('input', res); res();
      w.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-pick]'); if (!b) return; b.disabled = true;
        try { await YK.rpc('admin_set_role', { p_user: b.dataset.pick, p_role: 'semi_admin', p_restaurants: null }); w.close(); await ctx.refresh(); edit(b.dataset.pick); }
        catch (ex) { YK.toast(ex.message, 'err'); b.disabled = false; }
      });
    });
    function edit(id) {
      const p = d.pmap.get(id); if (!p) return;
      const have = new Set(p.perms || []);
      const w = YK.sheet(String(html`<h3>${p.name || t('(no name)')} – ${t('what can they do?')}</h3>
        <div class="row gap mb wrap"><button class="btn ghost sm" data-all="1">${t('Everything except UPI')}</button><button class="btn ghost sm" data-all="0">${t('Nothing')}</button></div>
        ${YK.PERMS.map((g) => html`<div class="sec-title">${t(g.group)}</div>${g.items.map((i) => html`<label class="opt"><input type="checkbox" value="${i[0]}" ${have.has(i[0]) ? 'checked' : ''}>
          <span><b>${i[1]}</b>${i[0] === 'upi' || i[0] === 'pii' ? html` <span class="pill warn">${t('sensitive')}</span>` : ''}<br><span class="small muted">${i[2]}</span></span></label>`)}`)}
        <button class="btn block lg mt" data-save>${t('Save powers')}</button>`));
      w.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-all]');
        if (a) { YK.$$('input[type=checkbox]', w).forEach((c) => { c.checked = a.dataset.all === '1' && c.value !== 'upi' && c.value !== 'pii'; }); return; }
        if (!e.target.closest('[data-save]')) return;
        try { await YK.rpc('admin_set_perms', { p_user: id, p_perms: YK.$$('input[type=checkbox]:checked', w).map((c) => c.value) }); YK.toast(t('Powers saved'), 'ok'); w.close(); ctx.refresh(); }
        catch (ex) { YK.toast(ex.message, 'err'); }
      });
    }
    return { refresh: render };
  } });

  /* ======================= PIN TICKETS (people who lost their Gmail) ======================= */
  YK.adminSections.push({ id: 'tickets', label: 'PIN help', icon: '🔑', perms: ['users'], mount(panel, ctx) {
    const { d, h } = ctx, t = h.t;
    panel.innerHTML = String(html`<div class="card"><div class="row between wrap gap"><div><b>${t('Approve PIN requests automatically')}</b>
        <div class="small muted">${t('Not recommended: anyone who knows a customer’s number could take over the account. Keep it off and call the customer first.')}</div></div>
        <label class="switch"><input type="checkbox" id="tk-auto" ${ctx.isMain() ? '' : 'disabled'}><i></i></label></div></div>
      <div class="sec-title">${t('Waiting for you')} <b id="tk-n">0</b></div><div class="grid2" id="tk-new"></div>
      <div class="sec-title">${t('Earlier')}</div><div class="grid2" id="tk-old"></div>`);
    const nameOf = (x) => { const p = d.pmap.get(x.user_id); return p && p.name ? p.name : t('(no name)'); };
    const card = (x) => html`<div class="row between"><b>${nameOf(x)}</b><span class="pill ${x.status === 'pending' ? 'warn' : x.status === 'approved' ? 'ok' : 'done'}">${x.status}</span></div>
      <div class="small muted">📞 ${x.phone} · ${h.dt(x.created_at)}</div>${x.note ? html`<p class="small">💬 ${x.note}</p>` : ''}
      ${x.decision_note ? html`<div class="small muted">${t('Note')}: ${x.decision_note}</div>` : ''}
      ${x.status === 'pending' ? html`<div class="small muted mt">${t('Call this number first. Approve only if you are sure it is the owner.')}</div>
        <div class="row gap mt"><button class="btn ok grow" data-act="tk.yes" data-id="${x.id}">✓ ${t('Approve')}</button><button class="btn danger grow" data-act="tk.no" data-id="${x.id}">${t('Reject')}</button></div>` : ''}`;
    const render = () => {
      const l = d.tickets || [];
      YK.patchList($('#tk-new', panel), l.filter((x) => x.status === 'pending'), (x) => x.id, card, { empty: t('No PIN requests waiting.') });
      YK.patchList($('#tk-old', panel), l.filter((x) => x.status !== 'pending').slice(0, 30), (x) => x.id + x.status, card, { empty: t('Nothing yet.') });
      $('#tk-n', panel).textContent = l.filter((x) => x.status === 'pending').length;
    };
    YK.rpc('pin_ticket_auto_on').then((on) => { $('#tk-auto', panel).checked = !!on; }).catch(() => {});
    $('#tk-auto', panel).addEventListener('change', async (e) => {
      const on = e.target.checked;
      if (on && !(await YK.confirm(t('Turn on automatic approval?'), t('Requests will be approved without your check. This is risky.'), t('Turn on'), true))) { e.target.checked = false; return; }
      try { await YK.rpc('admin_set_ticket_auto', { p_on: on }); YK.toast(on ? t('Automatic approval is ON') : t('Automatic approval is OFF'), 'ok'); } catch (ex) { e.target.checked = !on; YK.toast(ex.message, 'err'); }
    });
    YK.act('tk.yes', async (b) => { try { await YK.rpc('admin_decide_pin_ticket', { p_id: b.dataset.id, p_ok: true, p_note: '' }); YK.toast(t('Approved. The user can now set a new PIN.'), 'ok'); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); } });
    YK.act('tk.no', async (b) => { const n = await YK.ask(t('Reject request'), t('Reason (optional)'), t('Reject'), ''); if (n === null) return;
      try { await YK.rpc('admin_decide_pin_ticket', { p_id: b.dataset.id, p_ok: false, p_note: n }); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); } });
    return { refresh: render };
  } });

  /* ======================= RIDER APPROVALS (kyc) ======================= */
  YK.adminSections.push({ id: 'kyc', label: 'Riders', icon: '🪪', perms: ['kyc'], mount(panel, ctx) {
    const { d, h } = ctx, t = h.t;
    panel.innerHTML = String(html`<div class="sec-title">${t('Waiting for approval')} <b id="ky-n">0</b></div><div class="grid2" id="ky-new">${YK.raw(YK.skeleton(2))}</div>
      <div class="sec-title">${t('Earlier decisions')}</div><div class="grid2" id="ky-old"></div>
      <div class="sec-title">${t('Kitchen papers waiting')} <b id="kk-n">0</b></div><div class="grid2" id="kk-new"></div>
      <div class="sec-title">${t('Rider late cancels')}</div><div class="grid2" id="pen-l"></div>`);
    const idName = (x) => (YK.ID_TYPES.find((i) => i[0] === x) || [0, 'Aadhaar'])[1];
    const card = (k) => html`<div class="row between"><b>${h.pname(k.user_id)}</b><span class="pill ${k.status === 'submitted' ? 'warn' : k.status === 'approved' ? 'ok' : 'bad'}">${k.status}</span></div>
      <div class="small muted">${t('Sent')} ${fmt.date(k.created_at)} · ${t('Agreement version')} ${k.agreement_version}</div>
      <div class="small mt">🏠 ${k.home_address}<br>☎ ${k.emergency_phone}${k.vehicle_type || k.vehicle ? ' · ' + (k.vehicle_type === 'cycle' ? '🚲' : '🏍') + ' ' + (k.vehicle_type || k.vehicle) : ''}<br>🪪 ${t(idName(k.id_type))}</div>
      ${k.admin_note ? html`<div class="small muted mt">${t('Note')}: ${k.admin_note}</div>` : ''}
      <button class="btn ${k.status === 'submitted' ? '' : 'ghost'} sm mt" data-act="ky.open" data-id="${k.user_id}">${k.status === 'submitted' ? t('Check papers') : t('View papers')}</button>`;
    const render = () => {
      const nw = d.kyc.filter((k) => k.status === 'submitted');
      YK.patchList($('#ky-new', panel), nw, (k) => k.user_id, card, { empty: t('No riders are waiting 🎉') });
      YK.patchList($('#ky-old', panel), d.kyc.filter((k) => k.status !== 'submitted').slice(0, 30), (k) => k.user_id + k.status, card, { empty: t('Nothing yet.') });
      $('#ky-n', panel).textContent = nw.length;
      const kk = (d.kkyc || []).filter((k) => k.status === 'submitted');
      YK.patchList($('#kk-new', panel), kk, (k) => k.user_id, (k) => html`<div class="row between"><b>${h.pname(k.user_id)}</b><span class="pill warn">${k.status}</span></div>
        <div class="small mt">🏠 ${k.home_address}<br>🪪 ${t(idName(k.id_type))}${k.fssai_no ? ' · FSSAI ' + k.fssai_no : ''}</div>
        <button class="btn sm mt" data-act="kk.open" data-id="${k.user_id}">${t('Check papers')}</button>`, { empty: t('No kitchen papers waiting.') });
      $('#kk-n', panel).textContent = kk.length;
      YK.patchList($('#pen-l', panel), (d.pens || []).slice(0, 30), (p) => p.id + p.waived, (p) => html`<div class="row between"><b>${h.pname(p.rider_id)}</b><span class="small">${p.waived ? t('waived') : '₹' + p.fine}</span></div>
        <div class="small muted">${fmt.date(p.created_at)} · ${p.reason || ''}</div>${p.waived ? '' : html`<button class="btn ghost sm mt" data-act="pen.waive" data-id="${p.id}">${t('Waive fine and rating hit')}</button>`}`, { empty: t('No late cancels.') });
    };
    YK.act('pen.waive', async (b) => { await YK.rpc('admin_waive_penalty', { p_id: b.dataset.id }); YK.toast(t('Waived'), 'ok'); ctx.refresh(); });
    YK.act('kk.open', (b) => {
      const k = d.kkyc.find((x) => x.user_id === b.dataset.id); if (!k) return;
      const w = YK.sheet(String(html`<h3>${h.pname(k.user_id)}</h3><p class="small muted">${t('Private papers. Check the ID photo, selfie and address.')}</p>
        <div class="grid2"><div><div class="small bold">${t(idName(k.id_type))}</div><div class="kycimg" id="kim-a"><div class="spinner"></div></div></div>
        <div><div class="small bold">${t('Selfie')}</div><div class="kycimg" id="kim-s"><div class="spinner"></div></div></div></div>
        <div class="small mt">🏠 ${k.home_address}${k.lat ? html`<br><a target="_blank" rel="noopener" href="${YK.navLink(k.lat, k.lng, k.home_address)}">📍 ${t('Open map pin')}</a>` : ''}${k.fssai_no ? html`<br>FSSAI ${k.fssai_no}` : ''}<br>${t('Accepted the kitchen agreement')}: ${fmt.date(k.agreement_at)}</div>
        <label class="fld mt"><span>${t('Note (shown to the kitchen if rejected)')}</span><input id="kk-note" maxlength="200"></label>
        <div class="row gap"><button class="btn ok grow" data-ok="1">✓ ${t('Approve')}</button><button class="btn danger grow" data-ok="0">${t('Reject')}</button></div>`));
      const show = async (path, el) => { try { const u = await YK.signedUrl('kyc', path); el.innerHTML = '<img class="photo" style="border-radius:12px" src="' + YK.esc(u) + '" alt="">'; } catch (e) { el.textContent = e.message; } };
      show(k.id_path, $('#kim-a', w)); show(k.selfie_path, $('#kim-s', w));
      w.addEventListener('click', async (e) => {
        const bt = e.target.closest('[data-ok]'); if (!bt) return;
        const ok = bt.dataset.ok === '1', note = $('#kk-note', w).value;
        if (!ok && note.trim().length < 3) return YK.toast(t('Please write why'), 'err');
        bt.disabled = true;
        try { await YK.rpc('admin_review_kitchen_kyc', { p_user: k.user_id, p_ok: ok, p_note: note }); YK.toast(ok ? t('Kitchen approved') : t('Kitchen rejected'), ok ? 'ok' : ''); w.close(); ctx.refresh(); }
        catch (ex) { YK.toast(ex.message, 'err'); bt.disabled = false; }
      });
    });
    YK.act('ky.open', (b) => {
      const k = d.kyc.find((x) => x.user_id === b.dataset.id); if (!k) return;
      const w = YK.sheet(String(html`<h3>${h.pname(k.user_id)}</h3><p class="small muted">${t('These papers are private. Check that the photo is clear and the name matches.')}</p>
        <div class="grid2"><div><div class="small bold">${t(idName(k.id_type))}</div><div class="kycimg" id="im-a"><div class="spinner"></div></div></div>
        <div><div class="small bold">${t('Selfie')}</div><div class="kycimg" id="im-s">${k.selfie_path ? '<div class="spinner"></div>' : '<span class="small muted">–</span>'}</div></div></div>
        <div class="small mt">🏠 ${k.home_address}<br>☎ ${k.emergency_phone}${k.vehicle ? ' · 🏍 ' + k.vehicle : ''}<br>🪪 ${t(idName(k.id_type))}<br>${t('Accepted the rider agreement')}: ${fmt.date(k.agreement_at)} ${fmt.time(k.agreement_at)}</div>
        ${k.status === 'submitted' ? html`<label class="fld mt"><span>${t('Note (shown to the rider if rejected)')}</span><input id="ky-note" maxlength="200"></label>
          <div class="row gap"><button class="btn ok grow" data-ok="1">✓ ${t('Approve rider')}</button><button class="btn danger grow" data-ok="0">${t('Reject')}</button></div>` : html`<p class="mt"><span class="pill ${k.status === 'approved' ? 'ok' : 'bad'}">${k.status}</span> ${k.admin_note || ''}</p>`}`));
      const show = async (path, el) => { try { const u = await YK.signedUrl('kyc', path); el.innerHTML = '<img class="photo" style="border-radius:12px" src="' + YK.esc(u) + '" alt="">'; } catch (e) { el.textContent = e.message; } };
      show(k.aadhaar_path, $('#im-a', w)); if (k.selfie_path) show(k.selfie_path, $('#im-s', w));
      w.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-ok]'); if (!b) return;
        const ok = b.dataset.ok === '1', note = $('#ky-note', w).value;
        if (!ok && note.trim().length < 3) return YK.toast(t('Please write why, so the rider can fix it'), 'err');
        b.disabled = true;
        try { await YK.rpc('admin_review_kyc', { p_user: k.user_id, p_ok: ok, p_note: note }); YK.toast(ok ? t('Rider approved') : t('Rider rejected'), ok ? 'ok' : ''); w.close(); ctx.refresh(); }
        catch (ex) { YK.toast(ex.message, 'err'); b.disabled = false; }
      });
    });
    return { refresh: render };
  } });
})();

/* Your Kitchen V2 - Admin sections: Kitchens & menu, Requests, Feedback, Offers & Areas. Loaded BEFORE admin.js. */
YK.adminSections = YK.adminSections || [];
(function () {
  'use strict';
  const { html, $, fmt } = YK;
  const val = (w, id) => { const e = $('#' + id, w); return e ? (e.type === 'checkbox' ? e.checked : e.value) : ''; };
  const int = (v, dflt) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : (dflt === undefined ? 0 : dflt); };
  const hm = (v) => (v ? String(v).slice(0, 5) : '');
  const photoBox = (url, label) => html`<div class="row gap mb"><div style="width:84px;flex:none" id="ph-prev">${YK.photo(url, label, '🍽️')}</div>
    <div><button class="btn ghost sm" type="button" data-pick>${'📷 Choose photo (optional)'}</button> <button class="btn ghost sm" type="button" data-nopic>${'Remove'}</button></div></div>`;
  // generic photo handling inside a sheet; returns getter for final url
  function photoCtl(w, startUrl, folder) {
    let url = startUrl || null;
    w.addEventListener('click', async (e) => {
      if (e.target.closest('[data-nopic]')) { url = null; $('#ph-prev', w).innerHTML = String(YK.photo(null, '', '🍽️')); }
      if (e.target.closest('[data-pick]')) {
        const f = await YK.pickFile('image/*'); if (!f) return;
        try { const r = await YK.upload('food', folder + '/' + YK.uid() + '.jpg', f, { max: 800 }); url = r.url; $('#ph-prev', w).innerHTML = String(YK.photo(url, '', '🍽️')); }
        catch (ex) { YK.toast(ex.message, 'err'); }
      }
    });
    return () => url;
  }
  const field = (id, label, v, extra) => html`<label class="fld"><span>${label}</span><input id="${id}" value="${v === null || v === undefined ? '' : v}" ${YK.raw(extra || '')}></label>`;

  /* ======================= KITCHENS & MENU ======================= */
  YK.adminSections.push({ id: 'kitchens', label: 'Kitchens', icon: '🍳', perms: ['kitchens', 'menu'], mount(panel, ctx) {
    const { d, can, h } = ctx, t = h.t;
    let sel = null;
    panel.innerHTML = String(html`<div id="kt-top"></div><div id="kt-body"></div>`);

    const render = () => {
      if (!sel || !d.rests.find((r) => r.id === sel)) sel = d.rests[0] ? d.rests[0].id : null;
      $('#kt-top', panel).innerHTML = String(html`<div class="row gap wrap mb">
        <div class="chips grow">${d.rests.map((r) => html`<button class="chip ${r.id === sel ? 'on' : ''}" data-r="${r.id}"><b>${r.name}</b></button>`)}</div>
        ${can('kitchens') ? html`<button class="btn sm" data-act="kt.new">＋ ${t('Add kitchen or shop')}</button>` : ''}</div>`);
      const r = d.rests.find((x) => x.id === sel), body = $('#kt-body', panel);
      if (!r) { body.innerHTML = '<div class="empty">' + YK.esc(t('No kitchens yet.')) + '</div>'; return; }
      const priv = d.rpriv.find((p) => p.restaurant_id === r.id) || {};
      const items = d.items.filter((i) => i.restaurant_id === r.id);
      const staff = d.staff.filter((s) => s.restaurant_id === r.id).map((s) => h.pname(s.user_id));
      body.innerHTML = String(html`<div class="card"><div class="row gap">
          <div style="width:72px;flex:none">${YK.photo(r.image_url, r.name, '🍳')}</div>
          <div class="grow"><b style="font-size:1.1rem">${r.name}</b> <span class="role">${r.kind}</span> ${!r.is_active ? html`<span class="pill bad">${t('Hidden')}</span>` : ''}
            <div class="small muted">${r.cuisine || ''} · ${r.is_open ? t('Open') : t('Closed')} · ${t('Prep')} ${r.prep_minutes} ${t('min')}${r.opens_at ? ' · ' + hm(r.opens_at) + '–' + hm(r.closes_at) : ''}</div>
            <div class="small">${YK.ratingChip(r)}${r.rating_override ? html` <span class="pill warn">${t('set by admin')}</span>` : ''}
              ${r.offer_percent ? html` · 🏷 ${r.offer_percent}% ${t('above')} ${fmt.money(r.offer_min)}` : ''}${can('kitchens') && priv.commission_percent !== undefined ? ' · ' + t('Commission') + ' ' + priv.commission_percent + '%' : ''}</div>
            <div class="small muted">${t('Staff')}: ${staff.length ? staff.join(', ') : t('nobody yet (promote a user in People)')}</div></div></div>
        ${can('kitchens') ? html`<div class="row gap mt wrap"><button class="btn sm" data-act="kt.edit" data-id="${r.id}">${t('Edit kitchen')}</button>
          <button class="btn ghost sm" data-act="kt.toggle" data-id="${r.id}">${r.is_open ? t('Close now') : t('Open now')}</button></div>` : ''}</div>
        <div class="row between mt"><div class="sec-title" style="margin:0">${t('Menu')} (${items.filter((i) => i.is_active).length})</div>
          ${can('menu') ? html`<div class="row gap"><button class="btn ghost sm" data-act="kt.cats">${t('Categories')}</button><button class="btn sm" data-act="kt.dish" data-r="${r.id}">＋ ${t('Add dish')}</button></div>` : ''}</div>
        <div id="kt-items" class="grid2 mt"></div>`);
      YK.patchList($('#kt-items', body), items.filter((i) => i.is_active), (i) => i.id, (i) => {
        const c = d.cats.find((x) => x.id === i.category_id);
        return html`<div class="row gap"><div style="width:64px;flex:none">${YK.photo(i.image_url, i.name, c ? c.emoji : '🍽️')}</div>
          <div class="grow"><b>${i.name}</b> <span class="vegdot ${i.veg ? 'v' : 'nv'}" title="${i.veg ? 'veg' : 'non-veg'}"></span>
            <div class="small">${fmt.money(i.price)}${i.discount_percent ? html` <span class="pill ok">${i.discount_percent}% off</span>` : ''} ${!i.available ? html`<span class="pill bad">${t('Out of stock')}</span>` : ''}
              ${i.avail_from ? html`<span class="pill info">${hm(i.avail_from)}–${hm(i.avail_to)}</span>` : ''}</div>
            <div class="small muted">${c ? c.name : t('No category')} · ★ ${i.rating_override || i.rating_avg || '–'}${i.rating_override ? ' (admin)' : ''}</div></div></div>
          ${can('menu') ? html`<div class="row gap mt"><button class="btn ghost sm" data-act="kt.dish" data-id="${i.id}" data-r="${r.id}">${t('Edit')}</button>
            <button class="btn ghost sm" data-act="kt.stock" data-id="${i.id}">${i.available ? t('Mark out of stock') : t('Back in stock')}</button></div>` : ''}`;
      }, { empty: t('No dishes yet.') });
    };
    panel.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b && b.classList.contains('chip')) { sel = b.dataset.r; render(); } });

    YK.act('kt.toggle', async (b) => { const r = d.rests.find((x) => x.id === b.dataset.id); const x = await YK.sb.from('restaurants').update({ is_open: !r.is_open }).eq('id', r.id); if (x.error) return YK.toast(YK.friendly(x.error.message), 'err'); ctx.refresh(); });
    YK.act('kt.stock', async (b) => { const i = d.items.find((x) => x.id === b.dataset.id); const x = await YK.sb.from('menu_items').update({ available: !i.available }).eq('id', i.id); if (x.error) return YK.toast(YK.friendly(x.error.message), 'err'); ctx.refresh(); });
    YK.act('kt.new', () => kitchenForm(null));
    YK.act('kt.edit', (b) => kitchenForm(d.rests.find((x) => x.id === b.dataset.id)));
    YK.act('kt.dish', (b) => dishForm(b.dataset.id ? d.items.find((x) => x.id === b.dataset.id) : null, b.dataset.r));
    YK.act('kt.cats', () => catsSheet());

    function kitchenForm(r) {
      const priv = r ? (d.rpriv.find((p) => p.restaurant_id === r.id) || {}) : {};
      const w = YK.sheet(String(html`<h3>${r ? t('Edit kitchen') : t('Add kitchen or shop')}</h3>
        ${photoBox(r && r.image_url, r && r.name)}
        ${field('k-name', t('Name'), r && r.name, 'maxlength="60"')}
        <label class="fld"><span>${t('Type')}</span><select id="k-kind">${['kitchen', 'restaurant', 'shop', 'cloud'].map((k) => html`<option value="${k}" ${r && r.kind === k ? 'selected' : ''}>${k}</option>`)}</select></label>
        ${field('k-cui', t('What they sell (e.g. North Indian, Groceries)'), r && r.cuisine, 'maxlength="60"')}
        ${field('k-desc', t('Short description'), r && r.description, 'maxlength="140"')}
        ${field('k-cut', t('Notice needed for scheduled orders (minutes)'), r ? r.preorder_cutoff_min : 60, 'type="number" inputmode="numeric"')}
        <div class="grid2">${field('k-prep', t('Prep time (min)'), r ? r.prep_minutes : 20, 'type="number" inputmode="numeric"')}
          ${field('k-comm', t('Commission %'), priv.commission_percent === undefined ? 10 : priv.commission_percent, 'type="number" step="0.5"')}
          <label class="fld"><span>${t('Opens (optional)')}</span><input id="k-from" type="time" value="${hm(r && r.opens_at)}"></label>
          <label class="fld"><span>${t('Closes (optional)')}</span><input id="k-to" type="time" value="${hm(r && r.closes_at)}"></label></div>
        <div class="sec-title">${t('Kitchen offer')}</div>
        <div class="grid2">${field('k-op', t('Offer %'), r ? r.offer_percent : 0, 'type="number"')}${field('k-om', t('Above ₹'), r ? r.offer_min : 0, 'type="number"')}
          ${field('k-oc', t('Max discount ₹ (0 = none)'), r ? r.offer_cap : 0, 'type="number"')}${field('k-ot', t('Offer text'), r && r.offer_text, 'maxlength="60"')}</div>
        ${field('k-tg', t('Telegram chat id for new-order alerts (optional)'), priv.telegram_chat_id, 'inputmode="numeric"')}
        ${r ? html`<label class="opt"><input type="checkbox" id="k-act" ${r.is_active ? 'checked' : ''}><span>${t('Show to customers')}</span></label>` : ''}
        <button class="btn block lg mt" data-save>${t('Save')}</button>`));
      const pic = photoCtl(w, r && r.image_url, 'kitchens');
      w.addEventListener('click', async (e) => {
        if (!e.target.closest('[data-save]')) return;
        const name = val(w, 'k-name').trim(); if (name.length < 2) return YK.toast(t('Please enter a name'), 'err');
        const row = { name, kind: val(w, 'k-kind'), preorder_cutoff_min: Math.min(600, Math.max(0, int(val(w, 'k-cut'), 60))), cuisine: val(w, 'k-cui').trim(), description: val(w, 'k-desc').trim(), image_url: pic(),
          prep_minutes: Math.min(120, Math.max(5, int(val(w, 'k-prep'), 20))), opens_at: val(w, 'k-from') || null, closes_at: val(w, 'k-to') || null,
          offer_percent: Math.min(90, Math.max(0, int(val(w, 'k-op')))), offer_min: int(val(w, 'k-om')), offer_cap: int(val(w, 'k-oc')), offer_text: val(w, 'k-ot').trim() };
        if (r) row.is_active = val(w, 'k-act');
        try {
          let id = r && r.id;
          if (r) { const x = await YK.sb.from('restaurants').update(row).eq('id', id); if (x.error) throw new Error(YK.friendly(x.error.message)); }
          else { const x = await YK.sb.from('restaurants').insert(row).select('id').single(); if (x.error) throw new Error(YK.friendly(x.error.message)); id = x.data.id; }
          await YK.rpc('admin_set_restaurant_private', { p_rest: id, p_commission: parseFloat(val(w, 'k-comm')) || 10, p_telegram: val(w, 'k-tg') });
          YK.toast(t('Saved'), 'ok'); sel = id; w.close(); ctx.refresh();
        } catch (ex) { YK.toast(ex.message, 'err'); }
      });
    }

    function dishForm(i, rid) {
      const w = YK.sheet(String(html`<h3>${i ? t('Edit dish') : t('Add dish')}</h3>
        ${photoBox(i && i.image_url, i && i.name)}
        ${field('d-name', t('Dish name'), i && i.name, 'maxlength="60"')}
        ${field('d-desc', t('Description (optional)'), i && i.description, 'maxlength="160"')}
        <div class="grid2">${field('d-price', t('Price ₹'), i && i.price, 'type="number" inputmode="numeric"')}${field('d-disc', t('Discount %'), i ? i.discount_percent : 0, 'type="number"')}
          <label class="fld"><span>${t('Category')}</span><select id="d-cat"><option value="">–</option>${d.cats.map((c) => html`<option value="${c.id}" ${i && i.category_id === c.id ? 'selected' : ''}>${c.emoji} ${c.name}</option>`)}</select></label>
          <label class="fld"><span>${t('Type')}</span><select id="d-veg"><option value="1" ${!i || i.veg ? 'selected' : ''}>🟢 Veg</option><option value="0" ${i && !i.veg ? 'selected' : ''}>🔴 Non-veg</option></select></label>
          <label class="fld"><span>${t('Served from (optional)')}</span><input id="d-from" type="time" value="${hm(i && i.avail_from)}"></label>
          <label class="fld"><span>${t('Served until')}</span><input id="d-to" type="time" value="${hm(i && i.avail_to)}"></label></div>
        <label class="opt"><input type="checkbox" id="d-av" ${!i || i.available ? 'checked' : ''}><span>${t('In stock')}</span></label>
        ${i && can('feedback') ? html`<div class="sec-title">${t('Rating shown to customers')}</div><div class="small muted mb">${t('Real votes')}: ★ ${i.rating_avg || '–'} (${i.rating_count}). ${t('Type a number from 1 to 5 to override, or leave empty to use real votes.')}</div>
          ${field('d-rate', t('Override rating'), i.rating_override, 'type="number" step="0.1" min="1" max="5"')}` : ''}
        <button class="btn block lg mt" data-save>${t('Save')}</button>
        ${i ? html`<button class="btn ghost danger block mt" data-del>${t('Remove dish')}</button>` : ''}`));
      const pic = photoCtl(w, i && i.image_url, 'dishes');
      w.addEventListener('click', async (e) => {
        if (e.target.closest('[data-del]')) {
          if (!(await YK.confirm(t('Remove this dish?'), t('Old orders keep it. Customers will not see it.'), t('Remove'), true))) return;
          const x = await YK.sb.from('menu_items').update({ is_active: false }).eq('id', i.id); if (x.error) return YK.toast(YK.friendly(x.error.message), 'err');
          w.close(); ctx.refresh(); return;
        }
        if (!e.target.closest('[data-save]')) return;
        const name = val(w, 'd-name').trim(), price = int(val(w, 'd-price'));
        if (name.length < 2 || price < 1) return YK.toast(t('Name and price are needed'), 'err');
        const row = { name, description: val(w, 'd-desc').trim(), price, discount_percent: Math.min(90, Math.max(0, int(val(w, 'd-disc')))), category_id: val(w, 'd-cat') || null,
          veg: val(w, 'd-veg') === '1', available: val(w, 'd-av'), avail_from: val(w, 'd-from') || null, avail_to: val(w, 'd-to') || null, image_url: pic() };
        if (!!row.avail_from !== !!row.avail_to) return YK.toast(t('Fill both serving times or none'), 'err');
        try {
          if (i) { const x = await YK.sb.from('menu_items').update(row).eq('id', i.id); if (x.error) throw new Error(YK.friendly(x.error.message)); }
          else { row.restaurant_id = rid; const x = await YK.sb.from('menu_items').insert(row); if (x.error) throw new Error(YK.friendly(x.error.message)); }
          if (i && can('feedback') && $('#d-rate', w)) { const rv = val(w, 'd-rate').trim(); await YK.rpc('admin_set_rating', { p_kind: 'item', p_id: i.id, p_value: rv === '' ? null : parseFloat(rv) }); }
          YK.toast(t('Saved'), 'ok'); w.close(); ctx.refresh();
        } catch (ex) { YK.toast(ex.message, 'err'); }
      });
    }

    function catsSheet() {
      const w = YK.sheet(String(html`<h3>${t('Categories')}</h3><div id="cs-l">${d.cats.map((c) => html`<div class="row gap mb" data-cid="${c.id}">
        <input style="width:56px" value="${c.emoji}" data-e maxlength="4"><input class="grow" value="${c.name}" data-n maxlength="30">
        <button class="btn ghost sm" data-s>${t('Save')}</button><button class="btn ghost sm" data-x>✕</button></div>`)}</div>
        <div class="row gap mt"><input style="width:56px" id="cs-e" value="🍽️" maxlength="4"><input class="grow" id="cs-n" placeholder="${t('New category')}" maxlength="30"><button class="btn sm" data-add>＋</button></div>
        <button class="btn ghost block mt" data-close>${t('Done')}</button>`));
      w.addEventListener('click', async (e) => {
        const row = e.target.closest('[data-cid]'); let x;
        if (e.target.closest('[data-add]')) { const n = val(w, 'cs-n').trim(); if (!n) return; x = await YK.sb.from('categories').insert({ name: n, emoji: val(w, 'cs-e') || '🍽️', sort_order: d.cats.length + 1 }); }
        else if (row && e.target.closest('[data-s]')) x = await YK.sb.from('categories').update({ name: $('[data-n]', row).value.trim(), emoji: $('[data-e]', row).value }).eq('id', row.dataset.cid);
        else if (row && e.target.closest('[data-x]')) { if (!(await YK.confirm(t('Delete category?'), t('Dishes stay, just without a category.'), t('Delete'), true))) return; x = await YK.sb.from('categories').delete().eq('id', row.dataset.cid); }
        else return;
        if (x.error) return YK.toast(YK.friendly(x.error.message), 'err');
        YK.toast(t('Saved'), 'ok'); w.close(); await ctx.refresh(); catsSheet();
      });
    }
    return { refresh: render };
  } });

  /* ======================= REQUESTS ======================= */
  const LABEL = { name: 'Name', description: 'Description', price: 'Price', discount_percent: 'Discount %', veg: 'Veg', category_id: 'Category', available: 'In stock',
    avail_from: 'From', avail_to: 'Until', image_url: 'Photo', offer_percent: 'Offer %', offer_min: 'Offer above', offer_cap: 'Offer cap', offer_text: 'Offer text' };
  YK.adminSections.push({ id: 'requests', label: 'Requests', icon: '📝', perms: ['requests'], mount(panel, ctx) {
    const { d, h } = ctx, t = h.t;
    panel.innerHTML = String(html`<div class="sec-title">${t('Waiting for your answer')}</div><div class="grid2" id="rq-new"></div><div class="sec-title">${t('Earlier')}</div><div class="grid2" id="rq-old"></div>`);
    const show = (k, v) => (k === 'category_id' ? ((d.cats.find((c) => c.id === v) || {}).name || '–') : k === 'veg' ? (v ? 'Veg' : 'Non-veg') : k === 'available' ? (v ? 'Yes' : 'No')
      : k === 'image_url' ? (v ? 'new photo' : 'none') : (v === null || v === undefined || v === '' ? '–' : (['price', 'offer_min', 'offer_cap'].includes(k) ? fmt.money(v) : String(v))));
    const card = (q) => {
      const it = d.items.find((x) => x.id === q.item_id), rs = d.rests.find((x) => x.id === q.restaurant_id) || {}, p = q.payload || {};
      const cur = q.kind === 'kitchen_offer' ? rs : (it || {});
      const rows = Object.keys(p).map((k) => html`<tr><td class="small muted">${t(LABEL[k] || k)}</td><td class="small">${q.kind === 'new_item' ? '' : show(k, cur[k])}</td><td class="small"><b>${show(k, p[k])}</b></td></tr>`);
      return html`<div class="row between"><b>${rs.name || ''}</b><span class="pill ${q.status === 'pending' ? 'warn' : q.status === 'approved' ? 'ok' : 'bad'}">${q.status}</span></div>
        <div class="small muted">${q.kind.replace('_', ' ')}${it ? ' · ' + it.name : ''} · ${h.pname(q.requested_by)} · ${fmt.date(q.created_at)}</div>
        ${rows.length ? html`<table class="mt"><tr><td></td><td class="small muted">${q.kind === 'new_item' ? '' : t('Now')}</td><td class="small muted">${t('Asked')}</td></tr>${rows}</table>` : ''}
        ${q.note ? html`<div class="small mt">💬 ${q.note}</div>` : ''}${q.decision_note ? html`<div class="small muted mt">${t('Answer')}: ${q.decision_note}</div>` : ''}
        ${q.status === 'pending' ? html`<div class="row gap mt"><button class="btn ok grow" data-act="rq.yes" data-id="${q.id}">✓ ${t('Approve')}</button><button class="btn danger grow" data-act="rq.no" data-id="${q.id}">${t('Reject')}</button></div>` : ''}`;
    };
    const render = () => {
      YK.patchList($('#rq-new', panel), d.requests.filter((q) => q.status === 'pending'), (q) => q.id, card, { empty: t('No requests waiting 🎉') });
      YK.patchList($('#rq-old', panel), d.requests.filter((q) => q.status !== 'pending').slice(0, 30), (q) => q.id + q.status, card, { empty: t('Nothing yet.') });
    };
    YK.act('rq.yes', async (b) => { try { await YK.rpc('admin_decide_request', { p_id: b.dataset.id, p_ok: true, p_note: '' }); YK.toast(t('Approved. The change is live.'), 'ok'); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); } });
    YK.act('rq.no', async (b) => {
      const n = await YK.ask(t('Reject request'), t('Tell the kitchen why (optional)'), t('Reject'), '');
      if (n === null) return;
      try { await YK.rpc('admin_decide_request', { p_id: b.dataset.id, p_ok: false, p_note: n }); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); }
    });
    return { refresh: render };
  } });

  /* ======================= FEEDBACK (reviews + complaints + rating override) ======================= */
  YK.adminSections.push({ id: 'feedback', label: 'Feedback', icon: '⭐', perms: ['feedback'], mount(panel, ctx) {
    const { d, h } = ctx, t = h.t;
    panel.innerHTML = String(html`<div class="sec-title">${t('Complaints')}</div><div class="grid2" id="fb-c"></div>
      <div class="sec-title">${t('Kitchen ratings')}</div><div class="grid2" id="fb-k"></div>
      <div class="sec-title">${t('Latest reviews')}</div><div class="grid2" id="fb-r"></div>`);
    YK.act('fb.photo', async (b) => {
      const u = await YK.signedUrl('reports', b.dataset.path);
      YK.sheet('<img class="photo" style="border-radius:12px;width:100%" src="' + YK.esc(u) + '" alt="">');
    });
    const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
    const render = () => {
      const oNo = (id) => { const o = d.orders.find((x) => x.id === id); return o ? o.order_no : ''; };
      YK.patchList($('#fb-c', panel), d.complaints.slice().sort((a, b) => (a.status === 'open' ? -1 : 1) - (b.status === 'open' ? -1 : 1)).slice(0, 40), (c) => c.id + c.status, (c) => html`
        <div class="row between"><b>${h.pname(c.customer_id)}</b><span class="pill ${c.status === 'open' ? 'warn' : 'done'}">${c.status}</span></div>
        <div class="small muted">${t('About')} ${c.against}${c.reporter_role && c.reporter_role !== 'customer' ? ' (' + t('reported by') + ' ' + c.reporter_role + ')' : ''} · ${oNo(c.order_id)} · ${fmt.date(c.created_at)}</div><p>${c.body}</p>${c.photo_path ? html`<button class="btn ghost sm" data-act="fb.photo" data-path="${c.photo_path}">📷 ${t('View photo')}</button>` : ''}
        ${c.admin_reply ? html`<div class="small muted">${t('Reply')}: ${c.admin_reply}</div>` : ''}
        ${c.status === 'open' ? html`<button class="btn sm" data-act="fb.resolve" data-id="${c.id}">${t('Answer and close')}</button>` : ''}`, { empty: t('No complaints 🎉') });
      YK.patchList($('#fb-k', panel), d.rests, (r) => r.id + (r.rating_override || '') + r.rating_avg, (r) => html`<div class="row between"><b>${r.name}</b>
        <span>★ ${r.rating_override || r.rating_avg || '–'} <span class="small muted">(${r.rating_count} ${t('votes')}${r.rating_override ? ', ' + t('admin value') : ''})</span></span></div>
        <button class="btn ghost sm mt" data-act="fb.rate" data-id="${r.id}">${t('Change shown rating')}</button>`, { empty: '' });
      YK.patchList($('#fb-r', panel), d.reviews.slice(0, 40), (r) => r.id + r.hidden, (r) => html`<div class="row between"><b>${h.restName ? h.restName(r.restaurant_id) : ''}</b>
        <span class="small">${stars(r.kitchen_stars)}${r.rider_stars ? ' · 🏍 ' + stars(r.rider_stars) : ''}</span></div>
        <div class="small muted">${h.pname(r.customer_id)} · ${fmt.date(r.created_at)}${r.rider_id ? ' · ' + t('Rider') + ': ' + h.pname(r.rider_id) : ''}</div>
        ${r.comment ? html`<p>${r.comment}</p>` : ''}${r.rider_comment ? html`<p class="small">🏍 ${r.rider_comment}</p>` : ''}
        <button class="btn ghost sm" data-act="fb.hide" data-id="${r.id}" data-h="${r.hidden ? 0 : 1}">${r.hidden ? t('Show again') : t('Hide review')}</button>`, { empty: t('No reviews yet.') });
    };
    YK.act('fb.resolve', async (b) => { const n = await YK.ask(t('Answer the customer'), t('Short reply (shown to them)'), t('Close complaint'), ''); if (n === null) return;
      try { await YK.rpc('admin_resolve_complaint', { p_id: b.dataset.id, p_reply: n }); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); } });
    YK.act('fb.hide', async (b) => { try { await YK.rpc('admin_hide_review', { p_id: b.dataset.id, p_hidden: b.dataset.h === '1' }); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); } });
    YK.act('fb.rate', async (b) => {
      const r = d.rests.find((x) => x.id === b.dataset.id);
      const v = await YK.ask(t('Rating shown for') + ' ' + r.name, t('1 to 5. Empty = use real votes.'), t('Save'), r.rating_override || '');
      if (v === null) return;
      try { await YK.rpc('admin_set_rating', { p_kind: 'kitchen', p_id: r.id, p_value: String(v).trim() === '' ? null : parseFloat(v) }); ctx.refresh(); } catch (ex) { YK.toast(ex.message, 'err'); }
    });
    return { refresh: render };
  } });

  /* ======================= OFFERS & AREAS ======================= */
  YK.adminSections.push({ id: 'offers', label: 'Offers & areas', icon: '🏷️', perms: ['coupons', 'zones'], mount(panel, ctx) {
    const { d, can, h } = ctx, t = h.t;
    panel.innerHTML = String(html`${can('coupons') ? html`<div class="row between"><div class="sec-title" style="margin:0">${t('Coupons')}</div><button class="btn sm" data-act="of.cpn">＋ ${t('New coupon')}</button></div><div class="grid2 mt" id="of-c"></div>` : ''}
      ${can('zones') ? html`<div class="row between mt"><div class="sec-title" style="margin:0">${t('Delivery areas')}</div><button class="btn sm" data-act="of.zone">＋ ${t('New area')}</button></div><div class="grid2 mt" id="of-z"></div>` : ''}`);
    const render = () => {
      if (can('coupons')) YK.patchList($('#of-c', panel), d.coupons.filter((c) => c.kind !== 'birthday' || !c.owner_id), (c) => c.id + c.is_active + c.percent + c.flat, (c) => html`
        <div class="row between"><b>${c.code}</b><span class="pill ${c.is_active ? 'ok' : 'done'}">${c.is_active ? t('Active') : t('Off')}</span></div>
        <div class="small">${c.title}</div><div class="small muted">${c.percent ? c.percent + '%' : fmt.money(c.flat)} ${c.max_discount ? '(max ' + fmt.money(c.max_discount) + ')' : ''} · ${t('min')} ${fmt.money(c.min_order)} · ${c.kind.replace('_', ' ')}</div>
        <button class="btn ghost sm mt" data-act="of.cpn" data-id="${c.id}">${t('Edit')}</button>`, { empty: t('No coupons yet.') });
      if (can('zones')) YK.patchList($('#of-z', panel), d.zones, (z) => z.id + JSON.stringify(z), (z) => html`
        <div class="row between"><b>${z.name}</b><span class="pill ${z.is_active ? 'ok' : 'done'}">${z.is_active ? t('Active') : t('Off')}</span></div>
        <div class="small">${t('Delivery')} ${fmt.money(z.delivery_fee)}${z.free_above ? ' · ' + t('free above') + ' ' + fmt.money(z.free_above) : ''} · ${t('min order')} ${fmt.money(z.min_order)}</div>
        <div class="small muted">${z.cod_allowed ? t('Cash on delivery up to') + ' ' + (z.cod_limit ? fmt.money(z.cod_limit) : t('global limit')) : t('No cash on delivery')} · +${z.extra_eta_min} ${t('min')}</div>
        <button class="btn ghost sm mt" data-act="of.zone" data-id="${z.id}">${t('Edit')}</button>`, { empty: t('No areas yet.') });
    };
    YK.act('of.cpn', (b) => {
      const c = b.dataset.id ? d.coupons.find((x) => x.id === b.dataset.id) : null;
      const w = YK.sheet(String(html`<h3>${c ? t('Edit coupon') : t('New coupon')}</h3>
        <div class="grid2">${field('c-code', t('Code'), c && c.code, 'maxlength="20" style="text-transform:uppercase"')}${field('c-title', t('Title'), c && c.title, 'maxlength="60"')}
          ${field('c-pct', t('Percent off'), c ? c.percent : 10, 'type="number"')}${field('c-flat', t('or flat ₹ off'), c ? c.flat : 0, 'type="number"')}
          ${field('c-min', t('Minimum order ₹'), c ? c.min_order : 0, 'type="number"')}${field('c-max', t('Max discount ₹ (0 = none)'), c ? c.max_discount : 0, 'type="number"')}
          ${field('c-lim', t('Total uses (empty = unlimited)'), c && c.usage_limit, 'type="number"')}${field('c-per', t('Uses per person'), c ? c.per_user_limit : 1, 'type="number"')}
          <label class="fld"><span>${t('Kind')}</span><select id="c-kind">${[['public', 'Public code'], ['first_order', 'First order only'], ['birthday', 'Birthday']].map((k) => html`<option value="${k[0]}" ${c && c.kind === k[0] ? 'selected' : ''}>${k[1]}</option>`)}</select></label>
          <label class="fld"><span>${t('Only for')}</span><select id="c-rest"><option value="">${t('All kitchens')}</option>${d.rests.map((r) => html`<option value="${r.id}" ${c && c.restaurant_id === r.id ? 'selected' : ''}>${r.name}</option>`)}</select></label></div>
        <label class="opt"><input type="checkbox" id="c-act" ${!c || c.is_active ? 'checked' : ''}><span>${t('Active')}</span></label>
        <button class="btn block lg mt" data-save>${t('Save')}</button>`));
      w.addEventListener('click', async (e) => {
        if (!e.target.closest('[data-save]')) return;
        const code = val(w, 'c-code').trim().toUpperCase().replace(/\s+/g, ''); if (code.length < 3) return YK.toast(t('Code needs 3+ letters'), 'err');
        const lim = val(w, 'c-lim').trim();
        const row = { code, title: val(w, 'c-title').trim(), percent: Math.min(100, int(val(w, 'c-pct'))), flat: int(val(w, 'c-flat')), min_order: int(val(w, 'c-min')), max_discount: int(val(w, 'c-max')),
          usage_limit: lim === '' ? null : int(lim), per_user_limit: Math.max(1, int(val(w, 'c-per'), 1)), kind: val(w, 'c-kind'), restaurant_id: val(w, 'c-rest') || null, is_active: val(w, 'c-act') };
        if (!row.percent && !row.flat) return YK.toast(t('Give a percent or a flat amount'), 'err');
        const x = c ? await YK.sb.from('coupons').update(row).eq('id', c.id) : await YK.sb.from('coupons').insert(row);
        if (x.error) return YK.toast(YK.friendly(x.error.message), 'err');
        YK.toast(t('Saved'), 'ok'); w.close(); ctx.refresh();
      });
    });
    YK.act('of.zone', (b) => {
      const z = b.dataset.id ? d.zones.find((x) => x.id === b.dataset.id) : null;
      const w = YK.sheet(String(html`<h3>${z ? t('Edit area') : t('New area')}</h3>
        ${field('z-name', t('Area name (village / market)'), z && z.name, 'maxlength="40"')}
        <div class="grid2">${field('z-fee', t('Delivery fee ₹'), z ? z.delivery_fee : 30, 'type="number"')}${field('z-free', t('Free delivery above ₹ (empty = never)'), z && z.free_above, 'type="number"')}
          ${field('z-min', t('Minimum order ₹'), z ? z.min_order : 0, 'type="number"')}${field('z-eta', t('Extra delivery minutes'), z ? z.extra_eta_min : 0, 'type="number"')}
          ${field('z-cod', t('COD limit ₹ (empty = global)'), z && z.cod_limit, 'type="number"')}${field('z-adv', t('Advance % for big COD orders (empty = global)'), z && z.advance_percent, 'type="number"')}
          ${field('z-clat', t('Area centre latitude (optional)'), z && z.center_lat, 'type="number" step="any"')}${field('z-clng', t('Area centre longitude'), z && z.center_lng, 'type="number" step="any"')}
          ${field('z-rad', t('Pin may be this far from the centre (km)'), z && z.radius_km, 'type="number" step="any"')}
          ${field('z-trust', t('Trusted after N orders (empty = global)'), z && z.trust_after, 'type="number"')}${field('z-sort', t('Sort order'), z ? z.sort_order : d.zones.length + 1, 'type="number"')}</div>
        <label class="opt"><input type="checkbox" id="z-codok" ${!z || z.cod_allowed ? 'checked' : ''}><span>${t('Allow cash on delivery in this area')}</span></label>
        <label class="opt"><input type="checkbox" id="z-act" ${!z || z.is_active ? 'checked' : ''}><span>${t('Active')}</span></label>
        <button class="btn block lg mt" data-save>${t('Save')}</button>`));
      w.addEventListener('click', async (e) => {
        if (!e.target.closest('[data-save]')) return;
        const nn = (id) => { const v = val(w, id).trim(); return v === '' ? null : int(v); };
        const name = val(w, 'z-name').trim(); if (name.length < 2) return YK.toast(t('Please enter a name'), 'err');
        const row = { name, delivery_fee: int(val(w, 'z-fee')), free_above: nn('z-free'), min_order: int(val(w, 'z-min')), extra_eta_min: int(val(w, 'z-eta')), cod_limit: nn('z-cod'), advance_percent: nn('z-adv'),
          center_lat: val(w, 'z-clat') === '' ? null : Number(val(w, 'z-clat')), center_lng: val(w, 'z-clng') === '' ? null : Number(val(w, 'z-clng')), radius_km: val(w, 'z-rad') === '' ? null : Number(val(w, 'z-rad')),
          trust_after: nn('z-trust'), sort_order: int(val(w, 'z-sort')), cod_allowed: val(w, 'z-codok'), is_active: val(w, 'z-act') };
        const x = z ? await YK.sb.from('zones').update(row).eq('id', z.id) : await YK.sb.from('zones').insert(row);
        if (x.error) return YK.toast(YK.friendly(x.error.message), 'err');
        YK.toast(t('Saved'), 'ok'); w.close(); ctx.refresh();
      });
    });
    return { refresh: render };
  } });
})();

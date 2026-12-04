/* Rider app V2 - papers (agreement + Aadhaar) -> approval -> deliveries, cash, live location */
YK.views.rider = (function () {
  'use strict';
  const { html, $, fmt } = YK;
  const t = (s, v) => YK.t(s, v);
  let root, T, stopGate = null, stopApp = null, gateStatus = null, mounted = false;
  let orders = [], contacts = {}, known = null, watchId = null, lastPing = 0;
  let idFile = null, selfieFile = null, replies = [], pens = [];

  /* ================= GATE: onboarding / waiting / app ================= */
  async function render() {
    if (!mounted) return;
    const st = YK.me.rider_status;
    gateStatus = st;
    if (st === 'approved') return renderApp();
    stopAppNow();
    if (st === 'submitted') {
      root.innerHTML = String(html`<div class="card gate"><div class="bigemoji">⏳</div><h2>${t('Your papers are being checked')}</h2>
        <p class="muted">${t('The manager is checking your agreement and ID copy. This usually takes a day. This screen opens by itself when you are approved.')}</p></div>`);
      return;
    }
    let note = '';
    if (st === 'rejected') {
      try { const k = await YK.db(YK.sb.from('rider_kyc').select('admin_note').eq('user_id', YK.me.id).maybeSingle()); note = (k && k.admin_note) || ''; } catch (e) {}
    }
    renderOnboarding(st === 'rejected', note);
  }

  function renderOnboarding(rejected, note) {
    const agreement = YK.set('rider_agreement', '');
    idFile = null; selfieFile = null;
    root.innerHTML = String(html`<h2>${t('Become a rider')}</h2><p class="muted mb">${t('Fill this once. The manager will check it before you can take deliveries.')}</p>
      ${rejected ? html`<div class="note mb">❌ ${t('Your papers were not approved.')} ${note}<br>${t('Please correct and send again.')}</div>` : ''}
      <div class="card"><h3>1. ${t('Rider agreement')}</h3><div class="agree">${agreement}</div>
        <label class="row gap mt"><input type="checkbox" id="kyc-agree" class="chk"> <span><b>${t('I have read and I accept the agreement')}</b></span></label></div>
      <div class="card"><h3>2. ${t('Your details')}</h3>
        <label class="fld"><span>${t('Home address')} *</span><textarea id="kyc-home" rows="2" maxlength="300" placeholder="${t('House, street, village, landmark')}"></textarea></label>
        <label class="fld"><span>${t('Emergency phone (family member)')} *</span><input id="kyc-em" type="tel" inputmode="numeric" maxlength="10" placeholder="${t('10 digits, not your own number')}"></label>
        <label class="fld"><span>${t('Vehicle')} *</span><select id="kyc-veh"><option value="cycle">🚲 ${t('Cycle')}</option><option value="bike">🏍 ${t('Bike (driving licence needed)')}</option></select></label></div>
      <div class="card"><h3>3. ${t('Your ID and selfie')}</h3>
        <p class="small muted mb">🔒 ${t('Only the manager can see your ID. We use it to be sure you are a real person, because you will carry customers’ cash.')}</p>
        <label class="fld"><span>${t('ID type')} *</span><select id="kyc-idt"></select></label>
        <div class="row gap mb"><button class="btn ghost grow lg" data-act="r.pick">📄 ${t('Photo of ID')} *</button><span class="small muted" id="kyc-a">${t('Not added')}</span></div>
        <div class="row gap"><button class="btn ghost grow lg" data-act="r.selfie">🤳 ${t('Take selfie now')} *</button><span class="small muted" id="kyc-s">${t('Not added')}</span></div>
        <p class="small muted mt">${t('This selfie also becomes your profile photo. The kitchen and customers will see it.')}</p></div>
      <button class="btn block lg" data-act="r.kyc">${t('Send for approval')}</button>`);
    const veh = $('#kyc-veh'), idt = $('#kyc-idt'), em = $('#kyc-em');
    const fillIds = () => { const bike = veh.value === 'bike'; idt.innerHTML = YK.ID_TYPES.filter((x) => !bike || x[0] === 'driving_licence').map((x) => '<option value="' + x[0] + '">' + YK.esc(t(x[1])) + '</option>').join(''); };
    veh.onchange = fillIds; fillIds();
    em.oninput = () => { em.value = YK.digitsOnly ? YK.digitsOnly(em.value) : em.value.replace(/\D/g, '').slice(0, 10); };
  }
  YK.act('r.pick', async () => { const f = await YK.pickFile('image/*'); if (!f) return; idFile = f; YK.pickedLine($('#kyc-a'), f); });
  YK.act('r.selfie', async () => { const f = await YK.liveSelfie(); if (!f) return; selfieFile = f; YK.pickedLine($('#kyc-s'), f); });
  YK.act('r.kyc', async () => {
    if (!$('#kyc-agree').checked) throw new Error(t('Please accept the rider agreement'));
    if ($('#kyc-home').value.trim().length < 10) throw new Error(t('Enter your full home address'));
    if (!/^\d{10}$/.test($('#kyc-em').value)) throw new Error(t('Emergency number must be exactly 10 digits (numbers only)'));
    if ($('#kyc-em').value === YK.me.phone) throw new Error(t('Emergency number must be different from your own number'));
    if (!idFile) throw new Error(t('Add a photo of your ID'));
    if (!selfieFile) throw new Error(t('Take your selfie now'));
    const k = YK.uid();
    const a = await YK.upload('kyc', YK.me.id + '/id-' + k + '.jpg', idFile, { max: 1400 });
    const s = await YK.upload('kyc', YK.me.id + '/selfie-' + k + '.jpg', selfieFile, { max: 1000 });
    const av = await YK.upload('avatars', YK.me.id + '/avatar-' + k + '.jpg', selfieFile, { max: 360 });
    await YK.rpc('submit_rider_kyc', { p_home: $('#kyc-home').value, p_emergency: $('#kyc-em').value, p_vehicle: $('#kyc-veh').value, p_id_type: $('#kyc-idt').value,
      p_id_path: a.path, p_selfie_path: s.path, p_avatar_url: av.url, p_agree: $('#kyc-agree').checked });
    YK.toast(t('Sent. The manager will check it.'), 'ok');
    await YK.refreshMe(); render();
  });

  /* ================= APPROVED APP ================= */
  const dayLbl = (ts) => { const ist = (x) => new Date(new Date(x).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10), k = ist(ts);
    return (k === ist(Date.now()) ? t('Today') : k === ist(Date.now() + 864e5) ? t('Tomorrow') : fmt.date(ts)) + ', ' + fmt.time(ts); };
  const kNav = (o) => { const r = (YK.state.rests || []).find((x) => x.id === o.restaurant_id); return r && r.lat != null ? html`<a class="btn ghost sm mt" target="_blank" rel="noopener" href="${YK.navLink(r.lat, r.lng, r.name)}">🗺 ${t('Navigate to kitchen')}</a>` : ''; };
  const head = (o) => html`<div class="row between"><div><b>${o.order_no}</b> <span class="muted small">· ${o.rest_name}</span>${o.scheduled_for ? html`<div class="small"><span class="pill info">🗓 ${dayLbl(o.scheduled_for)}</span></div>` : ''}</div>${YK.pill(o)}</div>
    <div class="lines mt">${YK.itemsText(o)}</div>`;

  function details(o) {
    const c = contacts[o.id];
    if (!c) return html`<div class="small muted mt">${t('Loading customer details…')}</div>`;
    const other = [c.phone, c.alt_phone].find((x) => x && x !== c.call_phone);
    return html`<div class="detail mt"><div class="bold">${c.customer_name}</div><div>${c.address}</div>
      ${c.landmark ? html`<div class="small muted">📍 ${c.landmark}</div>` : ''}
      ${c.rider_message ? html`<div class="note mt">💬 ${c.rider_message}</div>` : ''}
      <div class="row gap wrap mt"><a class="btn lg grow" href="tel:${c.call_phone}">📞 ${t('Call customer')}</a>
        ${other ? html`<a class="btn ghost" href="tel:${other}">☎ ${t('Alternate number')}</a>` : ''}</div>
      <div class="row gap wrap mt"><a class="btn ghost sm" target="_blank" rel="noopener" href="${YK.navLink(c.lat, c.lng, c.address)}">🗺 ${t('Navigate')}</a>
        ${c.maps_url ? html`<a class="btn ghost sm" target="_blank" rel="noopener" href="${c.maps_url}">📌 ${t('Saved map pin')}</a>` : ''}</div></div>`;
  }

  function card(o) {
    if (!o.rider_id) return html`${head(o)}
      <div class="row between small mt"><span>${o.status === 'ready' ? '✅ ' + t('Food ready now') : '👨‍🍳 ' + t('Cooking, due') + ' ' + fmt.time(o.promised_at)}</span><b>📍 ${o.area}</b></div>
      <button class="btn block lg mt" data-act="r.claim" data-id="${o.id}">${t('Take this delivery')}</button>`;
    if (o.status === 'accepted') return html`${head(o)}
      <p class="mt">${t('Go to')} <b>${o.rest_name}</b>. ${t('Food due in')} <b class="timer" data-until="${o.promised_at}"></b></p>${kNav(o)}${YK.raw(YK.chatHtml(o.id, 'rider', replies))}
      <button class="btn danger sm mt" data-act="r.rel" data-id="${o.id}">${t('I cannot deliver this')}</button>${details(o)}`;
    if (o.status === 'ready') return html`${head(o)}
      <p class="mt">${t('Food is ready at')} <b>${o.rest_name}</b></p>${kNav(o)}
      <label class="fld mt"><span>${t('Pickup code (ask the kitchen)')}</span><input id="pc-${o.id}" inputmode="numeric" maxlength="4" placeholder="••••" class="otpbox"></label>
      <button class="btn ok block lg" data-act="r.pick-up" data-id="${o.id}">📦 ${t('I picked it up')}</button>
      ${YK.raw(YK.chatHtml(o.id, 'rider', replies))}
      <button class="btn danger sm mt" data-act="r.rel" data-id="${o.id}">${t('I cannot deliver this')}</button>${details(o)}`;
    if (o.status === 'picked_up') return html`${head(o)}${details(o)}
      ${o.pay_later > 0 ? html`<div class="mt center"><div class="small muted">${t('COLLECT CASH')}</div><div class="cashbig">${fmt.money(o.pay_later)}</div></div>`
        : html`<p class="center mt bold" style="color:var(--ok)">✓ ${t('Already paid. No cash to collect.')}</p>`}
      <label class="fld mt"><span>${t('Customer OTP (4 digits)')}</span><input id="otp-${o.id}" inputmode="numeric" maxlength="4" placeholder="••••" class="otpbox"></label>
      <div class="row gap"><button class="btn ok grow lg" data-act="r.done" data-id="${o.id}">${t('Delivered')} ✓</button>
      <button class="btn danger sm" data-act="r.ref" data-id="${o.id}">${t('Refused')}</button></div>
      <button class="btn ghost sm mt" data-act="r.addr" data-id="${o.id}">⚠ ${t('Address is wrong or the customer is slow')}</button>`;
    return head(o);
  }

  function renderLists() {
    const me = YK.me;
    const mineA = orders.filter((o) => o.rider_id === me.id && ['accepted', 'ready', 'picked_up'].includes(o.status));
    const pool = orders.filter((o) => !o.rider_id && ['accepted', 'ready'].includes(o.status));
    const typed = {}; YK.$$('input[id^=otp-],input[id^=pc-]').forEach((i) => (typed[i.id] = i.value));
    YK.patchList($('#r-mine'), mineA, (o) => o.id, card, { empty: '<p>' + YK.esc(t('No active deliveries. Take one from below.')) + '</p>' });
    YK.patchList($('#r-pool'), me.rider_available ? pool : [], (o) => o.id, card,
      { empty: '<p>' + YK.esc(me.rider_available ? t('No orders waiting.') : t('Turn on “Available” to get orders.')) + '</p>' });
    Object.keys(typed).forEach((id) => { const i = document.getElementById(id); if (i && !i.value) i.value = typed[id]; });
    $('#r-mine-n').textContent = mineA.length; $('#r-pool-n').textContent = me.rider_available ? pool.length : 0;
    T.badge('tasks', mineA.length + (me.rider_available ? pool.length : 0));
    if (known && me.rider_available) pool.forEach((o) => { if (!known.has(o.id)) { YK.chime(); YK.toast(t('New order') + ' ' + o.order_no + ' · ' + o.rest_name, 'ok'); YK.notify(t('New order') + ' ' + o.order_no, o.rest_name + ' · ' + o.area); } });
    known = new Set(pool.map((o) => o.id));
    const sw = $('#r-av'); if (sw.checked !== !!me.rider_available) sw.checked = !!me.rider_available;
    $('#r-av-l').textContent = me.rider_available ? t('Available for orders') : t('Offline');

    const done = orders.filter((o) => o.status === 'delivered' && o.rider_id === me.id);
    const cash = done.filter((o) => !o.cash_settled).reduce((s, o) => s + o.cod_collected, 0);
    $('#r-cash').textContent = fmt.money(cash); $('#r-today').textContent = done.filter((o) => YK.isToday(o.delivered_at)).length;
    $('#r-total').textContent = done.length;
    const pay = Number(YK.set('rider_pay_per_delivery', 25)) || 0, tn = done.filter((o) => YK.isToday(o.delivered_at)).length;
    const fines = pens.filter((p) => !p.waived && YK.isToday(p.created_at)).reduce((s, p) => s + p.fine, 0);
    const ee = $('#r-earn'); if (ee) ee.textContent = fmt.money(Math.max(0, tn * pay - fines));
    const pen = YK.me.penalty_points || 0; const pe = $('#r-pen'); if (pe) { pe.hidden = !pen; pe.textContent = '⚠ ' + t('Late cancels') + ': ' + pen; }
    $('#r-rate').innerHTML = String(me.rating_count > 0 ? html`★ ${Number(me.rating_avg).toFixed(1)} <small>(${me.rating_count})</small>` : html`<small>${t('No ratings yet')}</small>`);
    YK.patchList($('#r-hist'), done.slice(0, 30), (o) => o.id, (o) => html`<div class="row between"><div><b>${o.order_no}</b> <span class="small muted">${fmt.date(o.delivered_at)} ${fmt.time(o.delivered_at)}</span></div>
      <span class="small">${o.cod_collected ? '💵 ' + fmt.money(o.cod_collected) + (o.cash_settled ? ' ✓ ' + t('settled') : ' · ' + t('with you')) : t('Prepaid')}</span></div>
      <div class="small muted">${t('Pickup to delivery')}: ${fmt.dur(Date.parse(o.delivered_at) - Date.parse(o.picked_up_at))}</div>`, { empty: '<p>' + YK.esc(t('No deliveries yet.')) + '</p>' });
    syncLocation(mineA);
    YK.chatLoad(root, 'rider');
  }

  /* live location: only while a customer is waiting for an order that is out for delivery */
  function syncLocation(mineA) {
    const out = mineA.some((o) => o.status === 'picked_up');
    YK.keepAwake(mineA.length > 0);
    if (out && watchId == null && navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition((p) => {
        const now = Date.now(); if (now - lastPing < 20000) return; lastPing = now;
        YK.rpc('rider_ping', { p_lat: p.coords.latitude, p_lng: p.coords.longitude }).catch(() => {});
      }, () => {}, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
    } else if (!out && watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; lastPing = 0; }
    const ind = $('#r-live'); if (ind) ind.hidden = watchId == null;
  }

  async function refreshApp() {
    pens = await YK.db(YK.sb.from('rider_penalties').select('fine,waived,created_at').eq('rider_id', YK.me.id).limit(100)).catch(() => []);
    const o = await YK.db(YK.sb.from('orders').select('*').order('created_at', { ascending: false }).limit(80));
    const ids = o.filter((x) => x.rider_id === YK.me.id && ['accepted', 'ready', 'picked_up'].includes(x.status)).map((x) => x.id);
    const cs = ids.length ? await YK.db(YK.sb.from('order_contacts').select('*').in('order_id', ids)) : [];
    contacts = {}; cs.forEach((c) => (contacts[c.order_id] = c));
    orders = o; renderLists();
  }

  function renderApp() {
    if (stopApp) return;                       // already showing the real app
    T = YK.tabs(root, [{ id: 'tasks', label: t('Deliveries'), icon: '🛵' }, { id: 'cash', label: t('Cash & history'), icon: '💵' }, { id: 'me', label: t('Me'), icon: '👤' }], 'tasks');
    T.panel('tasks').innerHTML = String(html`<div class="card row between"><div><b id="r-av-l">${t('Offline')}</b><div class="small muted">${t('Turn on to see new orders')}</div></div>
      <label class="switch"><input type="checkbox" id="r-av" data-act="r.av"><i></i></label></div>
      <div class="live" id="r-live" hidden><span class="dot"></span> 📡 ${t('Sharing live location')}</div>
      <div class="sec-title">${t('My deliveries')} <b id="r-mine-n">0</b></div><div id="r-mine">${YK.raw(YK.skeleton(2))}</div>
      <div class="sec-title">${t('Waiting for a rider')} <b id="r-pool-n">0</b></div><div id="r-pool"></div>`);
    T.panel('cash').innerHTML = String(html`<div class="kpis"><div class="kpi"><small>${t('Cash with you')}</small><b id="r-cash">₹0</b></div>
      <div class="kpi"><small>${t('Delivered today')}</small><b id="r-today">0</b></div>
      <div class="kpi"><small>${t('Earned today')}</small><b id="r-earn">₹0</b></div></div>
      <p class="small muted mb">${t('Hand the cash to the manager at the end of your shift. It shows “settled” once they confirm.')}</p><div id="r-hist"></div>`);
    T.panel('me').innerHTML = String(html`<div class="card"><h2>${YK.me.name}</h2><div class="muted">+91 ${YK.me.phone}</div>
        <div class="row gap mt"><span class="pill ok">✓ ${t('Approved rider')}</span> <span class="pill warn" id="r-pen" hidden></span></div></div>
      <div class="kpis"><div class="kpi"><small>${t('Your rating')}</small><b id="r-rate"></b></div><div class="kpi"><small>${t('Total deliveries')}</small><b id="r-total">0</b></div></div>
      <button class="btn ghost block" data-act="logout">${t('Log out')}</button>`);
    YK.quickReplies().then((q) => { replies = q; });
    stopApp = YK.live(['orders', 'order_chat'], refreshApp, 10000);
  }
  function stopAppNow() {
    if (stopApp) { stopApp(); stopApp = null; }
    if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
    YK.keepAwake(false); known = null;
  }

  YK.act('r.av', async (b) => {
    try { await YK.rpc('rider_set_available', { p_on: b.checked }); YK.me.rider_available = b.checked; }
    catch (e) { b.checked = !b.checked; throw e; }
    renderLists();
  });
  YK.act('r.claim', async (b) => { await YK.rpc('rider_claim', { p_order: b.dataset.id }); YK.toast(t('Delivery assigned to you'), 'ok'); refreshApp(); });
  YK.act('r.pick-up', async (b) => { const pc = document.getElementById('pc-' + b.dataset.id);
    if (pc && !/^\d{4}$/.test(pc.value.trim())) throw new Error(t('Enter the 4-digit pickup code shown by the kitchen'));
    await YK.rpc('rider_pickup', { p_order: b.dataset.id, p_code: pc ? pc.value.trim() : '' }); YK.toast(t('Pickup recorded'), 'ok'); refreshApp(); });
  YK.act('r.done', async (b) => {
    const i = document.getElementById('otp-' + b.dataset.id), otp = i ? i.value.trim() : '';
    if (!/^\d{4}$/.test(otp)) throw new Error(t('Enter the 4-digit OTP from the customer'));
    await YK.rpc('rider_deliver', { p_order: b.dataset.id, p_otp: otp }); YK.toast(t('Delivered! Great job'), 'ok'); YK.chime(); refreshApp();
  });
  YK.act('r.rel', async (b) => {
    const fine = YK.set('rider_cancel_fine', 0);
    if (!(await YK.confirm(t('Give this delivery back?'), t('This lowers your rating and a fine of ₹{n} may apply. Only do this if you really cannot deliver.', { n: fine }), t('Yes, give back'), true))) return;
    const why = await YK.ask(t('Why?'), t('Short reason'), t('Submit'), t('Bike problem, emergency…'));
    if (why === null) return;
    const f = await YK.rpc('rider_release_order', { p_order: b.dataset.id, p_reason: why });
    await YK.refreshMe(); YK.toast(t('Given back') + (f ? ' · ' + t('fine') + ' ₹' + f : ''), 'ok'); refreshApp();
  });
  YK.act('r.addr', async (b) => {
    const why = await YK.ask(t('Report a problem'), t('What is wrong? (wrong address, no answer, customer very slow)'), t('Send to manager'), '');
    if (!why || why.length < 5) return;
    await YK.rpc('file_complaint', { p_order: b.dataset.id, p_against: 'address', p_text: why });
    YK.toast(t('Sent to the manager'), 'ok');
  });
  YK.act('r.ref', async (b) => {
    if (!(await YK.confirm(t('Customer refused?'), t('Only use this if the customer refuses to take the food or pay at the door. Call the manager first if unsure.'), t('Yes, refused'), true))) return;
    const why = await YK.ask(t('What happened?'), t('Short note for the manager'), t('Submit'), t('Refused to pay / not at home'));
    if (why === null) return;
    await YK.rpc('rider_refuse', { p_order: b.dataset.id, p_note: why }); YK.toast(t('Recorded. Bring the food back.')); refreshApp();
  });

  function mount(el) {
    root = el; mounted = true; gateStatus = null; stopApp = null; known = null;
    render();
    stopGate = YK.live(['profiles', 'rider_kyc'], async () => {
      await YK.refreshMe();
      if (YK.me.rider_status !== gateStatus) render();
    }, 20000);
    return () => { mounted = false; if (stopGate) stopGate(); stopGate = null; stopAppNow(); };
  }
  return { mount };
})();

YK.addLang('hi', {
  'Your papers are being checked': 'आपके कागज़ात की जाँच हो रही है', 'The manager is checking your agreement and Aadhaar copy. This usually takes a day. This screen opens by itself when you are approved.': 'मैनेजर आपका अनुबंध और आधार कॉपी जाँच रहे हैं। इसमें आमतौर पर एक दिन लगता है। मंज़ूरी मिलते ही यह स्क्रीन अपने-आप खुल जाएगी।',
  'Become a rider': 'राइडर बनें', 'Fill this once. The manager will check it before you can take deliveries.': 'इसे एक बार भरें। डिलीवरी लेने से पहले मैनेजर इसे जाँचेंगे।',
  'Your papers were not approved.': 'आपके कागज़ात मंज़ूर नहीं हुए।', 'Please correct and send again.': 'कृपया सुधारकर दोबारा भेजें।', 'Rider agreement': 'राइडर अनुबंध',
  'I have read and I accept the agreement': 'मैंने अनुबंध पढ़ लिया है और मैं इसे मानता/मानती हूँ', 'Your details': 'आपकी जानकारी', 'Home address': 'घर का पता', 'House, street, village, landmark': 'मकान, गली, गाँव, पहचान की जगह',
  'Emergency phone (family member)': 'आपातकालीन फ़ोन (परिवार का सदस्य)', 'Vehicle (optional)': 'वाहन (ज़रूरी नहीं)', 'Bike, cycle…': 'बाइक, साइकिल…', 'Photos': 'फ़ोटो',
  'Only the manager can see these. We use them to be sure you are a real person, because you will carry customers’ cash.': 'इन्हें सिर्फ़ मैनेजर देख सकते हैं। आप ग्राहकों का नकद लेकर चलेंगे, इसलिए पहचान पक्की करने के लिए इनका उपयोग होता है।',
  'Aadhaar copy': 'आधार कॉपी', 'Your selfie (optional)': 'आपकी सेल्फ़ी (ज़रूरी नहीं)', 'Not added': 'जोड़ा नहीं', 'Send for approval': 'मंज़ूरी के लिए भेजें',
  'Please accept the rider agreement': 'कृपया राइडर अनुबंध स्वीकार करें', 'Enter your full home address': 'अपने घर का पूरा पता डालें', 'Add your Aadhaar copy': 'अपनी आधार कॉपी जोड़ें', 'Sent. The manager will check it.': 'भेज दिया। मैनेजर जाँचेंगे।',
  'Loading customer details…': 'ग्राहक की जानकारी आ रही है…', 'Call customer': 'ग्राहक को कॉल करें', 'Alternate number': 'दूसरा नंबर', 'Navigate': 'रास्ता देखें', 'Saved map pin': 'सेव की हुई लोकेशन',
  'Food ready now': 'खाना अभी तैयार है', 'Cooking, due': 'बन रहा है, समय', 'Take this delivery': 'यह डिलीवरी लें', 'Go to': 'जाएँ', 'Food due in': 'खाना तैयार होगा', 'Food is ready at': 'खाना तैयार है',
  'I picked it up': 'मैंने उठा लिया', 'COLLECT CASH': 'नकद लें', 'Already paid. No cash to collect.': 'पहले से भुगतान हो चुका है। नकद नहीं लेना है।', 'Customer OTP (4 digits)': 'ग्राहक का OTP (4 अंक)',
  'Delivered': 'पहुँचा दिया', 'Refused': 'मना किया', 'No active deliveries. Take one from below.': 'कोई चालू डिलीवरी नहीं। नीचे से एक लें।', 'No orders waiting.': 'कोई ऑर्डर इंतज़ार में नहीं।',
  'Turn on “Available” to get orders.': 'ऑर्डर पाने के लिए “उपलब्ध” चालू करें।', 'New order': 'नया ऑर्डर', 'Available for orders': 'ऑर्डर के लिए उपलब्ध', 'Offline': 'ऑफ़लाइन',
  'No ratings yet': 'अभी कोई रेटिंग नहीं', 'settled': 'हिसाब हो गया', 'with you': 'आपके पास', 'Prepaid': 'पहले से भुगतान', 'Pickup to delivery': 'उठाने से पहुँचाने तक', 'No deliveries yet.': 'अभी कोई डिलीवरी नहीं।',
  'Deliveries': 'डिलीवरी', 'Cash & history': 'नकद और इतिहास', 'Me': 'मैं', 'Turn on to see new orders': 'नए ऑर्डर देखने के लिए चालू करें', 'Sharing live location': 'लाइव लोकेशन साझा हो रही है',
  'My deliveries': 'मेरी डिलीवरी', 'Waiting for a rider': 'राइडर का इंतज़ार', 'Cash with you': 'आपके पास नकद', 'Delivered today': 'आज पहुँचाए',
  'Hand the cash to the manager at the end of your shift. It shows “settled” once they confirm.': 'शिफ़्ट के अंत में नकद मैनेजर को दें। उनके पुष्टि करने पर “हिसाब हो गया” दिखेगा।',
  'Approved rider': 'मंज़ूर राइडर', 'Your rating': 'आपकी रेटिंग', 'Total deliveries': 'कुल डिलीवरी', 'Log out': 'लॉग आउट', 'Delivery assigned to you': 'डिलीवरी आपको मिल गई', 'Pickup recorded': 'पिकअप दर्ज हुआ',
  'Enter the 4-digit OTP from the customer': 'ग्राहक से 4 अंक का OTP लें और डालें', 'Delivered! Great job': 'पहुँचा दिया! शाबाश', 'Customer refused?': 'ग्राहक ने मना किया?',
  'Only use this if the customer refuses to take the food or pay at the door. Call the manager first if unsure.': 'इसे तभी दबाएँ जब ग्राहक खाना लेने या दरवाज़े पर भुगतान करने से मना करे। पक्का न हो तो पहले मैनेजर को कॉल करें।',
  'Yes, refused': 'हाँ, मना किया', 'What happened?': 'क्या हुआ?', 'Short note for the manager': 'मैनेजर के लिए छोटा नोट', 'Submit': 'भेजें', 'Refused to pay / not at home': 'भुगतान से मना / घर पर नहीं',
  'Recorded. Bring the food back.': 'दर्ज हो गया। खाना वापस लाएँ।'
});

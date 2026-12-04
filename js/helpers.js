/* Your Kitchen V2 - shared helpers used by every app
   language (YK.t) · theme · wake-lock · photos + upload · ratings · India-time menu windows · address picker · maps */
(function () {
  'use strict';
  const { html, esc, $ } = YK;

  /* ================= LANGUAGE =================
     Use YK.t('English text') for every visible string. Add a translation with YK.addLang('hi', {'English text': 'हिंदी'}).
     Missing translations simply show the English text. {name} placeholders: YK.t('Hello {n}', {n: 'Ravi'}) */
  YK.dict = { hi: {} };
  try { YK.lang = localStorage.getItem('yk-lang') || 'en'; } catch (e) { YK.lang = 'en'; }
  YK.t = (s, v) => {
    let o = (YK.lang !== 'en' && YK.dict[YK.lang] && YK.dict[YK.lang][s]) || s;
    if (v) o = o.replace(/\{(\w+)\}/g, (m, k) => (v[k] == null ? m : v[k]));
    return o;
  };
  // === LANGUAGES: one list. Add a row = new language, delete a row = remove it. [code, full name, short label] ===
  YK.VERSION = '2.05.10';
  YK.LANGS = [['en', 'English', 'En'], ['hi', 'हिन्दी', 'हि'], ['bn', 'বাংলা', 'বা']];
  YK.nextLang = () => { const i = YK.LANGS.findIndex((l) => l[0] === YK.lang); return YK.LANGS[(i + 1) % YK.LANGS.length]; };
  if (!YK.LANGS.some((l) => l[0] === YK.lang)) YK.lang = 'en';
  YK.addLang = (l, o) => { YK.dict[l] = Object.assign(YK.dict[l] || {}, o); };
  YK.setLang = (l) => {
    YK.lang = l;
    try { localStorage.setItem('yk-lang', l); } catch (e) {}
    document.documentElement.lang = l;
    if (YK.sb && YK.me) YK.rpc('set_lang', { p_lang: l }).catch(() => {});
    document.dispatchEvent(new CustomEvent('yk-lang'));
  };
  document.documentElement.lang = YK.lang;
  // status labels follow the language too
  YK.statusLabel = (o) => YK.t(o.status === 'awaiting_payment' && o.payment_status === 'submitted' ? 'Verifying payment' : YK.ST[o.status][0]);

  /* ================= THEME (auto / light / dark) ================= */
  YK.theme = () => { try { return localStorage.getItem('yk-theme') || 'light'; } catch (e) { return 'light'; } };
  YK.setTheme = (m) => {
    try { localStorage.setItem('yk-theme', m); } catch (e) {}
    document.documentElement.dataset.theme = m;
    const mc = document.querySelector('meta[name=theme-color]');
    if (mc) mc.content = (m === 'dark' || (m === 'auto' && matchMedia('(prefers-color-scheme:dark)').matches)) ? '#140e0a' : '#d9500a';
  };

  /* ================= KEEP SCREEN AWAKE + NOTIFICATIONS ================= */
  let wl = null, wantWake = false;
  YK.keepAwake = async (on) => {
    wantWake = on;
    try {
      if (on && 'wakeLock' in navigator && !wl) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); }
      else if (!on && wl) { await wl.release(); wl = null; }
    } catch (e) {}
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && wantWake && !wl) YK.keepAwake(true); });
  YK.askNotify = () => { try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch (e) {} };
  YK.notify = (title, body) => {
    try { if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification(title, { body, icon: 'icons/icon.svg', tag: 'yk' }); } catch (e) {}
  };

  /* ================= INDIA-TIME MENU WINDOWS ================= */
  const mins = (s) => { const p = String(s).split(':'); return +p[0] * 60 + +p[1]; };
  YK.istHM = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  YK.inWindow = (from, to) => {
    if (!from || !to) return true;
    const n = mins(YK.istHM()), f = mins(from), t = mins(to);
    return f <= t ? n >= f && n <= t : n >= f || n <= t;
  };
  YK.hm12 = (s) => { if (!s) return ''; const p = String(s).split(':'); let h = +p[0]; const m = p[1]; const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return h + (m === '00' ? '' : ':' + m) + ' ' + ap; };
  YK.windowText = (f, t) => (f && t ? YK.hm12(f) + ' – ' + YK.hm12(t) : '');
  YK.restOpen = (r) => !!r && r.is_active !== false && !!r.is_open && YK.inWindow(r.opens_at, r.closes_at);
  // 'ok' orderable · 'out' stock switch off · 'later' outside its day/night window · 'gone' removed
  YK.itemState = (it) => (it.is_active === false ? 'gone' : !it.available ? 'out' : !YK.inWindow(it.avail_from, it.avail_to) ? 'later' : 'ok');
  YK.effPrice = (it) => Math.round(it.price * (100 - (it.discount_percent || 0)) / 100);
  YK.hasPerm = (p) => !!YK.me && !YK.me.blocked && (YK.me.role === 'admin' || (YK.me.role === 'semi_admin' && (YK.me.perms || []).includes(p)));

  /* ================= RATINGS ================= */
  YK.rate = (e) => (e && e.rating_override != null ? { v: Number(e.rating_override), n: e.rating_count || 0, o: true }
    : e && e.rating_count > 0 ? { v: Number(e.rating_avg), n: e.rating_count } : null);
  YK.ratingChip = (e) => {
    const r = YK.rate(e);
    if (!r) return html`<span class="rate new">${YK.t('New')}</span>`;
    return html`<span class="rate ${r.v >= 4 ? 'hi' : r.v >= 3 ? 'mid' : 'low'}">★ ${r.v.toFixed(1)}${r.n ? html`<small>(${r.n})</small>` : ''}</span>`;
  };
  YK.starInput = (id, value) => html`<div class="starin" id="${id}" data-value="${value || 0}">${[1, 2, 3, 4, 5].map((n) =>
    html`<button type="button" data-v="${n}" class="${n <= (value || 0) ? 'on' : ''}" aria-label="${n} star">★</button>`)}</div>`;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.starin [data-v]'); if (!b) return;
    const box = b.parentElement, v = +b.dataset.v;
    box.dataset.value = v;
    box.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', +x.dataset.v <= v));
  });

  /* ================= PHOTOS ================= */
  // photo or a friendly coloured tile with an emoji when a dish/kitchen has no photo (photos are always optional)
  const TILES = ['#ffe8b3', '#d9f2e3', '#ffe0d6', '#e2e9ff', '#f3e0ff', '#d9f0f4'];
  YK.photo = (url, name, emoji, cls) => {
    const c = TILES[(String(name || '').length + String(name || '').charCodeAt(0 || 0)) % TILES.length] || TILES[0];
    return url ? html`<img class="photo ${cls || ''}" src="${url}" alt="${name || ''}" loading="lazy" decoding="async">`
               : html`<div class="photo ph ${cls || ''}" style="background:${c}" aria-hidden="true"><span>${emoji || '🍽️'}</span></div>`;
  };
  YK.pickFile = (accept, capture) => new Promise((res) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept || 'image/*';
    if (capture) i.capture = capture;
    i.onchange = () => res(i.files && i.files[0] ? i.files[0] : null);
    i.oncancel = () => res(null);
    i.click();
  });
  // shrink big phone photos to ~800px JPEG (about 60-120 KB) so the free storage lasts
  YK.resizeImage = (file, max, q) => new Promise((res, rej) => {
    max = max || 800;
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => { URL.revokeObjectURL(url); b ? res(b) : rej(new Error('Could not read this photo')); }, 'image/jpeg', q || 0.8);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('This file is not a photo')); };
    img.src = url;
  });
  // upload to Storage. 'food' bucket returns a public url, 'kyc' (private) returns only the path
  YK.upload = async (bucket, path, file, opts) => {
    const blob = await YK.resizeImage(file, (opts && opts.max) || 800, (opts && opts.quality) || 0.8);
    const r = await YK.sb.storage.from(bucket).upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (r.error) throw new Error(YK.friendly(r.error.message));
    return { path, url: (bucket === 'food' || bucket === 'avatars') ? YK.sb.storage.from(bucket).getPublicUrl(path).data.publicUrl : null };
  };
  YK.signedUrl = async (bucket, path) => {
    const r = await YK.sb.storage.from(bucket).createSignedUrl(path, 300);
    if (r.error) throw new Error(YK.friendly(r.error.message));
    return r.data.signedUrl;
  };

  /* ================= LIVE SELFIE (camera only, no gallery) ================= */
  // returns a File, or null if cancelled. Uses the front camera inside the app so an old photo cannot be sent.
  YK.liveSelfie = () => new Promise((res) => {
    let stream = null, done = false;
    const finish = (f) => { if (done) return; done = true; if (stream) stream.getTracks().forEach((x) => x.stop()); res(f); };
    const w = YK.sheet(String(YK.html`<h3>${YK.t('Take a selfie now')}</h3><p class="muted small">${YK.t('Face the camera in good light. Gallery photos are not allowed.')}</p>
      <video id="ss-v" playsinline muted autoplay style="width:100%;max-height:50vh;border-radius:14px;background:#000;object-fit:cover;transform:scaleX(-1)"></video>
      <div class="row gap mt"><button class="btn ghost grow" data-close>${YK.t('Cancel')}</button><button class="btn grow" id="ss-go" disabled>📸 ${YK.t('Take photo')}</button></div>`),
      { onClose: () => finish(null) });
    const v = w.querySelector('#ss-v'), go = w.querySelector('#ss-go');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { w.close(); YK.toast(YK.t('Camera is not available. Use Chrome and allow the camera.'), 'err'); return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 } }, audio: false }).then((s) => {
      stream = s; v.srcObject = s; go.disabled = false;
      if (done) s.getTracks().forEach((x) => x.stop());
    }).catch(() => { w.close(); YK.toast(YK.t('Please allow the camera to take your selfie'), 'err'); });
    go.onclick = () => {
      const c = document.createElement('canvas'); c.width = v.videoWidth || 480; c.height = v.videoHeight || 480;
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      c.toBlob((b) => { if (!b) return; const f = new File([b], 'selfie.jpg', { type: 'image/jpeg' }); finish(f); w.close(); }, 'image/jpeg', 0.85);
    };
  });

  /* ================= ID TYPES ================= */
  YK.ID_TYPES = [['driving_licence', 'Driving licence'], ['masked_aadhaar', 'Masked Aadhaar'], ['voter_id', 'Voter ID']];
  YK.pickedLine = (el, f) => { if (el) el.textContent = f ? '✓ ' + f.name.slice(0, 18) : YK.t('Not added'); };

  /* ================= QUICK-REPLY CHAT (rider <-> kitchen) ================= */
  // role 'rider' or 'kitchen'. Shows the last messages and one-tap replies. Returns html string; call YK.chatLoad(el) after inserting.
  YK.chatHtml = (orderId, role, replies) => String(YK.html`<div class="chat" data-chat="${orderId}">
    <div class="chat-log small muted" data-log>…</div>
    <div class="row gap wrap mt">${replies.filter((q) => q.role === role).map((q) => YK.html`<button class="btn ghost sm" data-act="chat.send" data-id="${orderId}" data-key="${q.key}">${YK.t(q.en)}</button>`)}</div></div>`);
  YK.chatLoad = async (root, role) => {
    const boxes = root.querySelectorAll('[data-chat]');
    for (const b of boxes) {
      try {
        const rows = await YK.db(YK.sb.from('order_chat').select('sender_role,text,created_at').eq('order_id', b.dataset.chat).order('id', { ascending: false }).limit(4));
        const log = b.querySelector('[data-log]');
        log.innerHTML = rows.length ? rows.reverse().map((m) => String(YK.html`<div class="${m.sender_role === role ? 'me' : ''}"><b>${m.sender_role === role ? YK.t('You') : (m.sender_role === 'rider' ? YK.t('Rider') : YK.t('Kitchen'))}:</b> ${YK.t(m.text)}</div>`)).join('') : '';
      } catch (e) {}
    }
  };
  YK.act('chat.send', async (b) => { await YK.rpc('send_order_chat', { p_order: b.dataset.id, p_key: b.dataset.key }); YK.toast(YK.t('Sent'), 'ok'); const c = b.closest('[data-chat]'); if (c) YK.chatLoad(c.parentElement || c, b.dataset.key.startsWith('r_') ? 'rider' : 'kitchen'); });
  YK.quickReplies = async () => { try { return await YK.db(YK.sb.from('quick_replies').select('*').order('sort')); } catch (e) { return []; } };

  YK.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ================= MAPS / GPS ================= */
  YK.getGPS = () => new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('GPS is not available on this phone'));
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      () => rej(new Error('Could not get your location. Allow location access or type the address.')), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });
  YK.reverseGeocode = async (lat, lng) => {
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=' + lat + '&lon=' + lng, { headers: { Accept: 'application/json' } });
      const j = await r.json(); return j && j.display_name ? j.display_name : '';
    } catch (e) { return ''; }
  };
  // pull lat/lng out of a pasted Google Maps link when possible
  YK.parseMapsUrl = (u) => {
    u = String(u || '');
    let m = u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&](?:q|ll|query|destination)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/) || u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    return m ? { lat: +m[1], lng: +m[2] } : null;
  };
  YK.navLink = (lat, lng, text) => lat != null && lng != null
    ? 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng
    : 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(text || '');
  YK.loadMap = () => new Promise((res, rej) => {
    if (window.L) return res(window.L);
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(l);
    const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
    s.onload = () => res(window.L); s.onerror = () => rej(new Error('Map could not load')); document.head.appendChild(s);
  });
  YK.loadCss = (href) => { if (document.querySelector('link[href="' + href + '"]')) return; const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); };

  /* ================= ADDRESS PICKER (GPS pin · drag on map · Google Maps link) =================
     YK.addressSheet({address?}) -> Promise<string addressId | null>. A location pin is REQUIRED (also checked in the database). */
  // short links (maps.app.goo.gl) cannot be read by a browser; an optional free Supabase Edge Function "resolve-map" expands them
  YK.resolveMapsLink = async (u) => {
    let p = YK.parseMapsUrl(u); if (p) return p;
    if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl|g\.co)\//i.test(String(u).trim())) return null;
    try { const r = await YK.sb.functions.invoke('resolve-map', { body: { url: String(u).trim() } });
      if (r && r.data && r.data.url) return YK.parseMapsUrl(r.data.url); } catch (e) { /* function not deployed */ }
    return null;
  };
  YK.addressSheet = (opts) => new Promise((resolve) => {
    opts = opts || {};
    const a = opts.address || {};
    const zones = (YK.state.zones || []).filter((z) => z.is_active);
    let lat = a.lat != null ? a.lat : null, lng = a.lng != null ? a.lng : null, done = false, map = null, mark = null, ring = null, label = a.label || 'Home';
    const w = YK.sheet(String(html`<h3>${YK.t(a.id ? 'Edit address' : 'Add delivery address')}</h3>
      <button class="btn block mb" data-gps>📍 ${YK.t('Use my current location')}</button>
      <div class="pinmap" id="ad-map"><div class="pinmap-hint small muted" id="ad-hint">${YK.t('Tap “Use my current location”, paste a Google Maps link, or drop the pin on the map.')}</div></div>
      <p class="small mb" id="ad-acc" hidden></p>
      <div class="chips" id="ad-lbl">${['Home', 'Work', 'Other'].map((l) => html`<button type="button" class="chip ${label === l ? 'on' : ''}" data-l="${l}"><b>${YK.t(l)}</b></button>`)}</div>
      <label class="fld"><span>${YK.t('Delivery area')}</span><select id="ad-zone"><option value="">${YK.t('Choose your area')}</option>
        ${zones.map((z) => html`<option value="${z.id}" ${z.id === a.zone_id ? 'selected' : ''}>${z.name}</option>`)}</select></label>
      <label class="fld"><span>${YK.t('House / street / village')}</span><textarea id="ad-line" rows="2" maxlength="300" placeholder="${YK.t('House no, street, village')}">${a.line || ''}</textarea></label>
      <label class="fld"><span>${YK.t('Landmark (optional)')}</span><input id="ad-land" maxlength="120" value="${a.landmark || ''}" placeholder="${YK.t('Near temple, blue gate…')}"></label>
      <label class="fld"><span>${YK.t('Google Maps link (optional)')}</span><input id="ad-url" inputmode="url" maxlength="500" value="${a.maps_url || ''}" placeholder="https://maps.google.com/…"></label>
      <label class="row gap small mb"><input type="checkbox" id="ad-def" style="width:auto" ${a.is_default || !opts.address ? 'checked' : ''}> ${YK.t('Make this my main address')}</label>
      <div class="row gap"><button class="btn ghost grow" data-close>${YK.t('Cancel')}</button><button class="btn grow" data-save>${YK.t('Save address')}</button></div>`),
      { onClose: () => { if (map) { try { map.remove(); } catch (e) { /* gone */ } } if (!done) resolve(null); } });
    const accEl = () => $('#ad-acc', w);
    const note = (txt, bad) => { const e = accEl(); e.hidden = !txt; e.textContent = txt || ''; e.style.color = bad ? 'var(--warn)' : 'var(--ok)'; };
    async function showMap(zoom) {
      try {
        const L = await YK.loadMap(); $('#ad-hint', w) && $('#ad-hint', w).remove();
        if (!map) {
          map = L.map($('#ad-map', w), { zoomControl: true, attributionControl: true }).setView([lat, lng], zoom || 17);
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
          mark = L.marker([lat, lng], { draggable: true }).addTo(map);
          mark.on('dragend', async () => { const p = mark.getLatLng(); lat = p.lat; lng = p.lng; if (ring) { ring.remove(); ring = null; } note('✓ ' + YK.t('Pin moved. This is where the rider will come.'));
            const t = await YK.reverseGeocode(lat, lng); if (t && !$('#ad-line', w).value.trim()) $('#ad-line', w).value = t.slice(0, 300); });
          map.on('click', (e) => { mark.setLatLng(e.latlng); lat = e.latlng.lat; lng = e.latlng.lng; if (ring) { ring.remove(); ring = null; } note('✓ ' + YK.t('Pin moved. This is where the rider will come.')); });
          setTimeout(() => map && map.invalidateSize(), 350);
        } else { map.setView([lat, lng], zoom || 17); mark.setLatLng([lat, lng]); }
      } catch (e) { note(YK.t('The map could not load. Your location is still saved.'), true); }
    }
    if (lat != null) showMap(17);
    w.addEventListener('click', async (e) => {
      const l = e.target.closest('[data-l]');
      if (l) { label = l.dataset.l; YK.$$('#ad-lbl .chip', w).forEach((c) => c.classList.toggle('on', c === l)); return; }
      const g = e.target.closest('[data-gps]');
      if (g) {
        g.disabled = true; g.textContent = YK.t('Finding you…');
        try {
          const p = await YK.getGPS(); lat = p.lat; lng = p.lng;
          await showMap(18);
          if (map && p.acc) { const L = window.L; if (ring) ring.remove(); ring = L.circle([lat, lng], { radius: p.acc, color: '#d9500a', weight: 1, fillOpacity: 0.08 }).addTo(map); }
          note(p.acc > 50 ? YK.t('Location found (±{m} m). Please drag the pin onto your door for a better fix.', { m: Math.round(p.acc) }) : '✓ ' + YK.t('Exact location found (±{m} m).', { m: Math.round(p.acc || 0) }), p.acc > 50);
          if (!$('#ad-line', w).value.trim()) { const t = await YK.reverseGeocode(lat, lng); if (t) $('#ad-line', w).value = t.slice(0, 300); }
          if (!$('#ad-url', w).value.trim()) $('#ad-url', w).value = 'https://www.google.com/maps/search/?api=1&query=' + lat.toFixed(6) + ',' + lng.toFixed(6);
        } catch (ex) { YK.toast(ex.message, 'err'); note(YK.t('Location is needed. Allow location access, paste a map link, or tap the map to place the pin.'), true); }
        g.disabled = false; g.textContent = '📍 ' + YK.t('Use my current location');
        return;
      }
      const s = e.target.closest('[data-save]');
      if (s) {
        s.disabled = true;
        try {
          const url = $('#ad-url', w).value.trim();
          if (url && lat == null) {
            const pin = await YK.resolveMapsLink(url);
            if (pin) { lat = pin.lat; lng = pin.lng; await showMap(17); }
          }
          if (lat == null || lng == null) throw new Error(YK.t('Please set your exact location: use GPS, paste the full Google Maps link, or tap the map.'));
          const zsel = zones.find((z) => z.id === $('#ad-zone', w).value);
          if (zsel && zsel.center_lat != null && zsel.center_lng != null) {
            const rad = Math.PI / 180, dLa = (lat - zsel.center_lat) * rad, dLo = (lng - zsel.center_lng) * rad;
            const km = 12742 * Math.asin(Math.sqrt(Math.sin(dLa / 2) ** 2 + Math.cos(zsel.center_lat * rad) * Math.cos(lat * rad) * Math.sin(dLo / 2) ** 2));
            if (km > Number(zsel.radius_km || 5) && !(await YK.confirm(YK.t('Is this pin right?'), YK.t('The pin is about {n} km from {z}. The delivery fee follows the pin, not the area name.', { n: km.toFixed(1), z: zsel.name }), YK.t('Yes, keep this pin')))) { s.disabled = false; return; }
          }
          const id = await YK.rpc('save_address', { p_id: a.id || null, p_label: label, p_line: $('#ad-line', w).value, p_landmark: $('#ad-land', w).value,
            p_zone: $('#ad-zone', w).value || null, p_lat: lat, p_lng: lng, p_maps_url: url || null, p_default: $('#ad-def', w).checked });
          done = true; resolve(id); w.close();
        } catch (ex) { YK.toast(ex.message, 'err'); s.disabled = false; }
      }
    });
    // a pasted link places the pin straight away
    const urlIn = $('#ad-url', w);
    urlIn.addEventListener('change', async () => {
      const pin = await YK.resolveMapsLink(urlIn.value);
      if (pin) { lat = pin.lat; lng = pin.lng; await showMap(17); note('✓ ' + YK.t('Pin placed from your map link. Drag it if it is not exact.')); }
      else if (urlIn.value.trim()) note(YK.t('Could not read this link. Open it, copy the full address from the browser bar, or tap the map.'), true);
    });
  });
})();

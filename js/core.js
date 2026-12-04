/* Your Kitchen - shared core: safe templates, smooth list patching, sheets, realtime, timers, sound */
(function () {
  'use strict';
  const YK = (window.YK = { acts: {}, views: {}, state: { settings: {}, rests: [] } });

  /* ---------- auto-escaping html`` template (blocks XSS) ---------- */
  class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
  const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => MAP[c]);
  const val = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(val).join('') : v === false ? '' : esc(v));
  YK.esc = esc;
  YK.html = (strs, ...vals) => { let o = ''; strs.forEach((s, i) => { o += s; if (i < vals.length) o += val(vals[i]); }); return new Safe(o); };
  YK.raw = (s) => new Safe(s);
  const $ = (sel, root) => (root || document).querySelector(sel);
  YK.$ = $;
  YK.$$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

  /* ---------- formatting ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  YK.fmt = {
    money: (n) => '₹' + Number(n || 0).toLocaleString('en-IN'),
    time: (t) => (t ? new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '–'),
    date: (t) => (t ? new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '–'),
    dur: (ms) => {
      if (ms == null || isNaN(ms)) return '–';
      const m = Math.round(ms / 60000);
      return m < 60 ? m + ' min' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
    },
    mmss: (ms) => {
      const s = Math.max(0, Math.floor(ms / 1000));
      return s >= 3600 ? Math.floor(s / 3600) + ':' + pad(Math.floor((s % 3600) / 60)) + ':' + pad(s % 60)
                       : pad(Math.floor(s / 60)) + ':' + pad(s % 60);
    },
  };
  YK.isToday = (t) => t && new Date(t).toDateString() === new Date().toDateString();
  YK.set = (k, d) => { const v = YK.state.settings[k]; return v === undefined || v === null ? d : v; };

  /* ---------- database helpers ---------- */
  const friendly = (m) => {
    m = String(m || 'Something went wrong');
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'No internet. Please try again.';
    if (/row-level security|permission denied/i.test(m)) return 'You are not allowed to do that.';
    if (/JWT expired/i.test(m)) return 'Session expired. Please log in again.';
    return m;
  };
  YK.friendly = friendly;
  YK.db = async (p) => {
    let r;
    try { r = await p; } catch (e) { throw new Error(friendly(e.message)); }
    if (r.error) throw new Error(friendly(r.error.message));
    return r.data;
  };
  YK.rpc = (fn, args) => YK.db(YK.sb.rpc(fn, args || {}));

  /* ---------- toast ---------- */
  YK.toast = (msg, kind) => {
    let box = $('#toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = msg;
    box.appendChild(t);
    requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 260); }, kind === 'err' ? 4500 : 2600);
  };

  /* ---------- bottom sheet ---------- */
  YK.sheet = (content, o) => {
    o = o || {};
    const w = document.createElement('div');
    w.className = 'sheet-wrap';
    w.innerHTML = '<div class="backdrop" data-close></div><div class="sheet" role="dialog"><div class="grab"></div>' + content + '</div>';
    document.body.appendChild(w);
    requestAnimationFrame(() => requestAnimationFrame(() => w.classList.add('open')));
    let closed = false;
    w.close = () => {
      if (closed) return; closed = true;
      w.classList.remove('open');
      setTimeout(() => w.remove(), 320);
      if (o.onClose) o.onClose();
    };
    w.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) w.close(); });
    return w;
  };
  YK.confirm = (title, text, ok, danger) => new Promise((res) => {
    let done = false;
    const w = YK.sheet(String(YK.html`<h3>${title}</h3><p class="muted">${text}</p>
      <div class="row gap mt"><button class="btn ghost grow" data-close>Not now</button>
      <button class="btn grow ${danger ? 'danger' : ''}" data-ok>${ok || 'Yes'}</button></div>`),
      { onClose: () => { if (!done) res(false); } });
    w.addEventListener('click', (e) => { if (e.target.closest('[data-ok]')) { done = true; res(true); w.close(); } });
  });
  YK.ask = (title, label, ok, placeholder) => new Promise((res) => {
    let done = false;
    const w = YK.sheet(String(YK.html`<h3>${title}</h3><label class="fld"><span>${label}</span>
      <input id="ask-in" maxlength="120" placeholder="${placeholder || ''}"></label>
      <div class="row gap mt"><button class="btn ghost grow" data-close>Cancel</button>
      <button class="btn grow" data-ok>${ok || 'OK'}</button></div>`),
      { onClose: () => { if (!done) res(null); } });
    w.addEventListener('click', (e) => { if (e.target.closest('[data-ok]')) { done = true; res($('#ask-in', w).value.trim()); w.close(); } });
    setTimeout(() => { const i = $('#ask-in', w); if (i) i.focus(); }, 350);
  });

  /* ---------- click actions: data-act="name" (async handlers auto-guard the button) ---------- */
  YK.act = (name, fn) => { YK.acts[name] = fn; };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const fn = YK.acts[b.dataset.act];
    if (!fn) return;
    let r;
    try { r = fn(b, e); } catch (err) { YK.toast(err.message, 'err'); return; }
    if (r && r.then) {
      b.disabled = true; b.classList.add('busy');
      r.catch((err) => YK.toast(err.message || String(err), 'err'))
       .finally(() => { b.disabled = false; b.classList.remove('busy'); });
    }
  });

  /* ---------- smooth keyed list: only changed rows are touched, nothing flickers ---------- */
  YK.patchList = (box, items, keyOf, render, o) => {
    o = o || {};
    const tag = o.tag || 'div', cls = o.cls || 'card';
    const have = new Map();
    for (const c of [...box.children]) {
      if (c.classList.contains('leave')) continue;
      if (c.dataset.key !== undefined && c.dataset.key !== '__empty') have.set(c.dataset.key, c);
      else c.remove(); // skeletons / empty placeholder
    }
    const seen = new Set();
    let prev = null;
    items.forEach((it) => {
      const k = String(keyOf(it)); seen.add(k);
      const h = String(render(it));
      let el = have.get(k);
      if (!el) {
        el = document.createElement(tag);
        el.className = cls + ' enter';
        el.dataset.key = k;
        el.innerHTML = h; el._h = h;
        el.addEventListener('animationend', () => el.classList.remove('enter'), { once: true });
      } else if (el._h !== h) { el.innerHTML = h; el._h = h; }
      if (o.stateOf) { const s = o.stateOf(it) || ''; if (el.dataset.state !== s) el.dataset.state = s; }
      const want = prev ? prev.nextElementSibling : box.firstElementChild;
      if (el !== want) box.insertBefore(el, want);
      prev = el;
    });
    have.forEach((el, k) => {
      if (seen.has(k)) return;
      el.classList.add('leave');
      const rm = () => el.remove();
      el.addEventListener('animationend', rm, { once: true });
      setTimeout(rm, 400);
    });
    if (!items.length && o.empty) {
      const e = document.createElement('div');
      e.className = 'empty'; e.dataset.key = '__empty';
      e.innerHTML = o.empty;
      box.appendChild(e);
    }
  };
  YK.skeleton = (n) => '<div class="skel"></div>'.repeat(n || 3);

  /* ---------- tabs (cross-fade panels, bottom nav on phones) ---------- */
  YK.tabs = (root, defs, start) => {
    root.innerHTML = '<div class="panels">' + defs.map((d) => '<section class="panel" id="p-' + d.id + '" hidden></section>').join('') + '</div>' +
      '<nav class="bottom">' + defs.map((d) => '<button class="tab" data-tab="' + d.id + '"><span class="ic">' + d.icon + '</span><span class="lb">' + esc(d.label) + '</span><b class="badge" hidden></b></button>').join('') + '</nav>';
    const api = {
      cur: null,
      panel: (id) => $('#p-' + id, root),
      show(id) {
        api.cur = id;
        YK.$$('.panel', root).forEach((p) => { const on = p.id === 'p-' + id; if (on && p.hidden) { p.hidden = false; } else if (!on) p.hidden = true; });
        YK.$$('.tab', root).forEach((t) => t.classList.toggle('on', t.dataset.tab === id));
        try { sessionStorage.setItem('yk-tab-' + (YK.me ? YK.me.role : ''), id); } catch (e) {}
        if (api.onShow) api.onShow(id);
        window.scrollTo(0, 0);
      },
      badge(id, n) { const b = $('[data-tab="' + id + '"] .badge', root); if (!b) return; const s = n > 99 ? '99+' : String(n); if (b.textContent !== s) b.textContent = s; b.hidden = !n; },
    };
    root.addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) api.show(t.dataset.tab); });
    let s = start; try { s = sessionStorage.getItem('yk-tab-' + (YK.me ? YK.me.role : '')) || start; } catch (e) {}
    api.show(defs.some((d) => d.id === s) ? s : defs[0].id);
    return api;
  };

  /* ---------- live data: realtime + debounced refetch + polling safety net ---------- */
  YK.live = (tables, cb, pollMs) => {
    let t = null, busy = false, again = false, stopped = false;
    const fire = () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        if (stopped) return;
        if (busy) { again = true; return; }
        busy = true;
        try { await cb(); } catch (e) { console.warn('refresh failed', e); }
        busy = false;
        if (again) { again = false; fire(); }
      }, 250);
    };
    const ch = YK.sb.channel('yk-' + Math.random().toString(36).slice(2));
    tables.forEach((tb) => ch.on('postgres_changes', { event: '*', schema: 'public', table: tb }, fire));
    ch.subscribe((st) => { const d = $('#conn'); if (d) d.dataset.on = st === 'SUBSCRIBED' ? '1' : '0'; });
    const poll = setInterval(() => { if (!document.hidden) fire(); }, pollMs || 15000);
    const vis = () => { if (!document.hidden) fire(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', fire);
    fire();
    return () => {
      stopped = true; clearTimeout(t); clearInterval(poll);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('online', fire);
      YK.sb.removeChannel(ch);
    };
  };

  /* ---------- 1-second ticker: elapsed / countdown / ETA text (no re-render) ---------- */
  setInterval(() => {
    if (document.hidden) return;
    const now = Date.now();
    YK.$$('[data-since]').forEach((el) => { const t = YK.fmt.mmss(now - Date.parse(el.dataset.since)); if (el.textContent !== t) el.textContent = t; });
    YK.$$('[data-until]').forEach((el) => {
      const d = Date.parse(el.dataset.until) - now;
      const t = d >= 0 ? YK.fmt.mmss(d) : 'Late ' + YK.fmt.mmss(-d);
      if (el.textContent !== t) el.textContent = t;
      el.classList.toggle('late', d < 0);
    });
    YK.$$('[data-eta]').forEach((el) => {
      const m = Math.max(1, Math.ceil((Date.parse(el.dataset.eta) - now) / 60000));
      const t = '~' + m + ' min';
      if (el.textContent !== t) el.textContent = t;
    });
  }, 1000);

  /* ---------- sound + vibration ---------- */
  let ac = null;
  const unlock = () => {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
    if (ac && ac.state === 'suspended') ac.resume();
  };
  ['click', 'touchstart', 'keydown'].forEach((ev) => document.addEventListener(ev, unlock, { passive: true }));
  YK.chime = (kind) => {
    try { if (navigator.vibrate) navigator.vibrate(kind === 'alarm' ? [200, 100, 200] : 120); } catch (e) {}
    if (!ac) return;
    const f = kind === 'alarm' ? [1318.51, 1975.53, 1318.51, 1975.53] : [1318.51, 1975.53];
    const d = 0.17; const t0 = ac.currentTime;
    f.forEach((hz, i) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t0 + i * d);
      g.gain.linearRampToValueAtTime(0.25, t0 + i * d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * d + d);
      o.connect(g); g.connect(ac.destination);
      o.start(t0 + i * d); o.stop(t0 + i * d + d + 0.05);
    });
  };

  /* ---------- order helpers used by every role ---------- */
  YK.ST = {
    awaiting_payment: ['Awaiting payment', 'warn'], confirmed: ['Waiting for kitchen', 'info'],
    accepted: ['Cooking', 'info'], ready: ['Ready for pickup', 'ok'], picked_up: ['On the way', 'ok'],
    delivered: ['Delivered', 'done'], rejected: ['Rejected', 'bad'], cancelled: ['Cancelled', 'bad'],
    refused_at_door: ['Refused at door', 'bad'],
  };
  YK.ACTIVE = ['awaiting_payment', 'confirmed', 'accepted', 'ready', 'picked_up'];
  YK.statusLabel = (o) => (o.status === 'awaiting_payment' && o.payment_status === 'submitted' ? 'Verifying payment' : YK.ST[o.status][0]);
  YK.pill = (o) => YK.html`<span class="pill ${YK.ST[o.status][1]}">${YK.statusLabel(o)}</span>`;
  YK.itemsText = (o) => (o.items || []).map((i) => i.qty + '× ' + i.name).join(', ');
  YK.payText = (o) => ({ upi: 'Paid by UPI', cod: 'Cash on delivery', advance_cod: 'Advance + cash' }[o.payment_method]);
  YK.isLate = (o) => o.promised_at && ['accepted', 'ready'].includes(o.status) &&
    Date.now() > Date.parse(o.promised_at) + YK.set('late_after_min', 10) * 60000;

  YK.icon = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
  YK.loadScript = (src) => new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
})();

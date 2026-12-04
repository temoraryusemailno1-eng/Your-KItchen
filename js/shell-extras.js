/* Your Kitchen V1.07 - opening animation, login hero, no-internet screen, maintenance screen. Loaded before app.js. */
(function () {
  'use strict';
  const { html, $ } = YK;
  const t = (s) => YK.t(s);
  const CFG = window.YK_CONFIG || {};
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const tagline = () => t('Hot food from local kitchens, delivered by our own riders.');

  /* ---------- opening animation (once per visit) ---------- */
  YK.splash = async function () {
    try { if (sessionStorage.getItem('yk-splash')) return; sessionStorage.setItem('yk-splash', '1'); } catch (e) {}
    if (reduce()) return;
    const el = document.createElement('div'); el.id = 'splash';
    el.innerHTML = String(html`<video muted playsinline autoplay preload="auto" poster="assets/splash-poster.jpg" src="assets/splash.mp4"></video>
      <div class="sp-text"><b>${YK.set('business_name', 'Your Kitchen')}.</b><span>${tagline()}</span></div><div class="sp-panel"></div>`);
    document.body.appendChild(el);
    const v = $('video', el), tx = $('.sp-text', el), pn = $('.sp-panel', el);
    let skip = false; el.addEventListener('click', () => { skip = true; });
    const until = (ms) => new Promise((r) => { const s = Date.now(); const i = setInterval(() => { if (skip || Date.now() - s >= ms) { clearInterval(i); r(); } }, 60); });
    try { await v.play(); } catch (e) {}
    await until(600); tx.classList.add('in');
    await until(Math.min(3600, ((v.duration || 4) * 1000) - 1400));
    el.classList.add('out');                 // rider slides out, text blurs and fades
    await wait(skip ? 150 : 650);
    pn.classList.add('grow');                // orange panel grows from the top into the login screen
    await wait(skip ? 150 : 650);
    el.classList.add('gone'); await wait(300); el.remove();
  };

  /* ---------- login screen hero (orange header above the white sheet) ---------- */
  function addHero(root) {
    root.querySelectorAll('.auth:not(.has-hero)').forEach((a) => {
      const card = $('.auth-card', a); if (!card || !$('.logo-img', card) || card.classList.contains('wide')) return;
      a.classList.add('has-hero');
      const h = document.createElement('div'); h.className = 'auth-hero';
      h.innerHTML = String(html`<div class="ah-text"><b>${YK.set('business_name', 'Your Kitchen')}</b><span>${tagline()}</span></div>
        <div class="ah-art"><video muted loop playsinline autoplay poster="assets/splash-poster.jpg" src="assets/splash.mp4"></video></div>`);
      a.insertBefore(h, a.firstChild);
      const v = $('video', h); if (v) v.play().catch(() => {});
    });
  }
  YK.heroInit = () => { addHero(document); new MutationObserver(() => addHero(document)).observe(document.getElementById('app'), { childList: true }); };

  /* ---------- no internet ---------- */
  let off = null;
  const showOff = () => {
    if (off) return;
    off = document.createElement('div'); off.id = 'netoff'; off.setAttribute('role', 'alert');
    off.innerHTML = String(html`<video muted loop playsinline autoplay src="assets/offline.mp4"></video><h2>${t('No internet connection')}</h2>
      <p>${t('Check your mobile data or Wi-Fi. Your cart is saved.')}</p><button class="btn lg" id="netretry">${t('Try again')}</button>`);
    document.body.appendChild(off); const v = $('video', off); if (v) v.play().catch(() => {});
    $('#netretry', off).onclick = async (e) => {
      const b = e.currentTarget; b.classList.add('busy');
      let ok = navigator.onLine;
      if (ok && CFG.SUPABASE_URL) { try { await fetch(CFG.SUPABASE_URL + '/auth/v1/health', { mode: 'no-cors', cache: 'no-store' }); } catch (x) { ok = false; } }
      b.classList.remove('busy'); if (ok) hideOff();
    };
  };
  const hideOff = () => { if (off) { off.remove(); off = null; } };
  YK.netInit = () => { window.addEventListener('offline', showOff); window.addEventListener('online', hideOff); if (!navigator.onLine) showOff(); };

  /* ---------- maintenance ---------- */
  YK.maintKey = (m) => (!YK.me || ['admin', 'semi_admin'].includes(YK.me.role) ? null : m === 'customer' ? 'customer' : YK.me.role === 'kitchen' ? 'kitchen' : YK.me.role === 'rider' ? 'rider' : null);
  YK.maintStatus = async () => { try { const { data, error } = await YK.sb.rpc('maintenance_status'); return error ? null : data; } catch (e) { return null; } };
  YK.maintScreen = (app, msg, retry) => {
    app.innerHTML = String(html`<div class="maint"><div class="auth-tools"><button data-act="lang.toggle">${YK.nextLang()[1]}</button></div>
      <img src="assets/maintenance.gif" alt="">
      <h1>${t('We are under maintenance')}</h1><p>${msg || t('We are improving Your Kitchen. Please come back soon.')}</p>
      <p class="small muted">${t('No orders can be placed for now. This page refreshes by itself.')}</p>
      <button class="btn lg" id="mtry">${t('Try again')}</button> <button class="btn ghost lg" data-act="logout">${t('Log out')}</button></div>`);
    const go = async () => { const b = $('#mtry'); if (b) b.classList.add('busy'); await retry(); const c = $('#mtry'); if (c) c.classList.remove('busy'); };
    $('#mtry').onclick = go;
    const id = setInterval(() => { if (!$('#mtry')) return clearInterval(id); retry(); }, 25000);
  };
})();

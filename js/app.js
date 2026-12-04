/* Your Kitchen V2 - boot, phone-OTP login, profile creation, mode picker, app shell */
(function () {
  'use strict';
  const { html, $ } = YK;
  const t = (s, v) => YK.t(s, v);
  const app = $('#app');
  const CFG = window.YK_CONFIG || {};
  let unmount = null, stopGlobals = null, mode = null;

  const VIEWS = {
    customer: { js: ['js/customer.js'], css: ['css/customer.css'] },
    kitchen: { js: ['js/kitchen.js'], css: ['css/staff.css'] },
    rider: { js: ['js/rider.js'], css: ['css/staff.css'] },
    admin: { js: ['js/admin-people.js', 'js/admin-catalog.js', 'js/admin-ops.js', 'js/admin.js'], css: ['css/admin.css'] },
  };
  const STAFF = ['kitchen', 'rider', 'semi_admin', 'admin'];
  const phoneOf = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length > 10 ? d.slice(-10) : d; };
  const authMsg = (m) => {
    m = String(m || '');
    if (/Invalid login/i.test(m)) return t('Wrong phone number or PIN.');
    if (/already registered|already been registered/i.test(m)) return t('This phone is already registered. Please log in.');
    if (/valid 10 digit/i.test(m)) return t('Enter a valid 10 digit mobile number.');
    if (/rate limit|too many|security purposes/i.test(m)) return t('Too many tries. Please wait a minute.');
    if (/Token has expired|invalid/i.test(m) && /otp|token/i.test(m)) return t('That OTP is wrong or expired. Request a new one.');
    if (/Unsupported phone provider|sms|provider/i.test(m)) return t('SMS is not set up yet. See SETUP.md, Step 3.');
    return YK.friendly(m);
  };

  const setupScreen = () => {
    app.innerHTML = String(html`<div class="auth"><div class="auth-card"><img class="logo-img" src="icons/icon.svg" alt=""><h1>Almost there!</h1>
      <p class="muted">Open <b>js/config.js</b> and paste your Supabase <b>Project URL</b> and <b>anon key</b>, then reload this page.</p>
      <p class="muted">Step-by-step help is in <b>SETUP.md</b>.</p></div></div>`);
  };

  /* ---------- data every screen needs ---------- */
  YK.refreshMe = async () => {
    const { data: u } = await YK.sb.auth.getUser();
    if (!u || !u.user) throw new Error('Please log in');
    const [p, c] = await Promise.all([
      YK.db(YK.sb.from('profiles').select('*').eq('id', u.user.id).single()),
      YK.db(YK.sb.from('contacts').select('*').eq('user_id', u.user.id).single()),
    ]);
    YK.me = Object.assign({}, p, { phone: c.phone, alt_phone: c.alt_phone, email: c.email, dob: c.dob, gender: c.gender, email_verified: c.email_verified });
    return YK.me;
  };
  YK.loadGlobals = async () => {
    const [s, r, z, c] = await Promise.all([
      YK.db(YK.sb.from('settings').select('*')),
      YK.db(YK.sb.from('restaurants').select('*').order('sort_order').order('name')),
      YK.db(YK.sb.from('zones').select('*').order('sort_order')),
      YK.db(YK.sb.from('categories').select('*').order('sort_order')),
    ]);
    const m = {}; s.forEach((x) => (m[x.key] = x.value));
    YK.state.settings = m; YK.state.rests = r; YK.state.zones = z; YK.state.cats = c;
  };

  /* ---------- login (phone + OTP; PIN fallback if AUTH_MODE is "pin") ---------- */
  function showAuth() {
    if ((CFG.AUTH_MODE || 'otp') === 'pin') return showPinAuth('login');
    let phone = '', timer = null;
    const stepPhone = () => {
      app.innerHTML = String(html`<div class="auth"><div class="auth-card">
        <img class="logo-img" src="icons/icon.svg" alt=""><h1>${t('Your Kitchen')}</h1><p class="muted center">${t('Hot food from local kitchens, delivered by our own riders.')}</p>
        <form id="af" novalidate>
          <label class="fld"><span>${t('Mobile number')}</span><div class="pfx"><b>+91</b><input name="phone" type="tel" inputmode="numeric" maxlength="14" placeholder="98765 43210" autocomplete="tel-national" value="${phone}" required></div></label>
          <p class="err" id="aerr" role="alert"></p>
          <button class="btn block lg" id="abtn">${t('Send OTP')}</button>
        </form><p class="small muted center mt">${t('New here? Just enter your number. We will create your account after the OTP.')}</p></div>
        <div class="auth-tools"><button data-act="lang.toggle">${YK.nextLang()[1]}</button></div></div>`);
      const form = $('#af'), err = $('#aerr'), btn = $('#abtn');
      form.phone.focus();
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); err.textContent = '';
        phone = phoneOf(form.phone.value);
        if (phone.length !== 10) return (err.textContent = t('Enter a valid 10 digit mobile number.'));
        btn.disabled = true; btn.classList.add('busy');
        try {
          const { error } = await YK.sb.auth.signInWithOtp({ phone: '+91' + phone, options: { shouldCreateUser: true } });
          if (error) throw new Error(error.message);
          stepCode();
        } catch (ex) { err.textContent = authMsg(ex.message); btn.disabled = false; btn.classList.remove('busy'); }
      });
    };
    const stepCode = () => {
      let left = 30;
      app.innerHTML = String(html`<div class="auth"><div class="auth-card">
        <div class="logo">💬</div><h1>${t('Enter the OTP')}</h1><p class="muted center">${t('We sent a code to')} <b>+91 ${phone}</b></p>
        <form id="af" novalidate>
          <input class="otp-in" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="••••••" required>
          <p class="err" id="aerr" role="alert"></p>
          <button class="btn block lg" id="abtn">${t('Verify')}</button>
        </form>
        <div class="row between mt"><button class="linkbtn" id="back">← ${t('Change number')}</button><button class="linkbtn" id="resend" disabled>${t('Resend OTP')} <span id="cd">30</span>s</button></div></div></div>`);
      const form = $('#af'), err = $('#aerr'), btn = $('#abtn'), rs = $('#resend');
      form.code.focus();
      clearInterval(timer);
      timer = setInterval(() => { left--; const c = $('#cd'); if (!c) return clearInterval(timer); if (left <= 0) { clearInterval(timer); rs.disabled = false; rs.textContent = t('Resend OTP'); } else c.textContent = left; }, 1000);
      $('#back').onclick = () => { clearInterval(timer); stepPhone(); };
      rs.onclick = async () => {
        rs.disabled = true;
        try { const { error } = await YK.sb.auth.signInWithOtp({ phone: '+91' + phone, options: { shouldCreateUser: true } }); if (error) throw new Error(error.message); YK.toast(t('OTP sent again'), 'ok'); stepCode(); }
        catch (ex) { err.textContent = authMsg(ex.message); }
      };
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); err.textContent = '';
        const code = form.code.value.replace(/\D/g, '');
        if (code.length < 4) return (err.textContent = t('Enter the OTP'));
        btn.disabled = true; btn.classList.add('busy');
        try {
          const { error } = await YK.sb.auth.verifyOtp({ phone: '+91' + phone, token: code, type: 'sms' });
          if (error) throw new Error(error.message);
          clearInterval(timer); await enter();
        } catch (ex) { err.textContent = authMsg(ex.message); btn.disabled = false; btn.classList.remove('busy'); }
      });
    };
    stepPhone();
  }

  // PIN login kept only as a zero-cost fallback while you have no SMS provider (config.js: AUTH_MODE: "pin")
  function showPinAuth(m) {
    let md = m;
    app.innerHTML = String(html`<div class="auth"><div class="auth-card"><img class="logo-img" src="icons/icon.svg" alt=""><h1>Your Kitchen</h1>
      <div class="seg" data-mode="${md}"><i></i><button type="button" data-m="login">${t('Log in')}</button><button type="button" data-m="signup">Sign up</button></div>
      <form id="af" novalidate>
        <label class="fld"><span>${t('Mobile number')}</span><div class="pfx"><b>+91</b><input name="phone" type="tel" inputmode="numeric" maxlength="14" placeholder="98765 43210" autocomplete="tel-national" required></div><small class="hint" id="h-phone"></small></label>
        <label class="fld"><span>PIN (4-6 digits)</span><input name="pin" type="password" inputmode="numeric" maxlength="6" placeholder="••••" autocomplete="current-password" required><small class="hint" id="h-pin"></small></label>
        <p class="err" id="aerr"></p><button class="btn block lg" id="abtn">${t('Continue')}</button></form>
      <button class="linkbtn mt" id="forgot">${t('Forgot PIN?')}</button></div></div>`);
    $('#forgot').onclick = () => showPinReset($('#af').phone.value.replace(/\D/g, '').slice(-10));
    const seg = $('.seg', app), form = $('#af'), err = $('#aerr'), btn = $('#abtn');
    const hint = (id, bad, msg) => { const h = $(id); h.textContent = bad ? msg : ''; };
    form.phone.addEventListener('blur', () => hint('#h-phone', form.phone.value && phoneOf(form.phone.value).length !== 10, t('Enter a valid 10 digit mobile number.')));
    form.pin.addEventListener('blur', () => hint('#h-pin', form.pin.value && !/^\d{4,6}$/.test(form.pin.value), t('Use 4 to 6 digits.')));
    form.phone.addEventListener('input', () => hint('#h-phone', false));
    seg.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { md = b.dataset.m; seg.dataset.mode = md; } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const phone = phoneOf(form.phone.value), pin = form.pin.value.trim();
      if (phone.length !== 10) return (err.textContent = t('Enter a valid 10 digit mobile number.'));
      if (!/^\d{4,6}$/.test(pin)) return (err.textContent = 'PIN must be 4 to 6 digits.');
      const c = { email: phone + '@yourkitchen.app', password: 'yk-' + pin };
      btn.disabled = true; btn.classList.add('busy');
      try {
        const r = md === 'signup' ? await YK.sb.auth.signUp({ ...c, options: { data: { phone } } }) : await YK.sb.auth.signInWithPassword(c);
        if (r.error) throw new Error(r.error.message);
        if (!r.data.session) throw new Error('Turn off "Confirm email" in Supabase (see SETUP.md).');
        await enter();
      } catch (ex) { err.textContent = authMsg(ex.message); btn.disabled = false; btn.classList.remove('busy'); }
    });
  }

  /* ---------- first-time profile (also shown to older accounts that miss Gmail, gender or birthday) ---------- */
  const mailOn = async () => { try { return !!(await YK.rpc('email_mode_on')); } catch (e) { return false; } };
  const digitsOnly = (el) => el.addEventListener('input', () => { const v = el.value.replace(/\D/g, ''); if (v !== el.value) el.value = v; });
  const todayISO = () => new Date().toISOString().slice(0, 10);
  const adultMax = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 18); return d.toISOString().slice(0, 10); };

  function profileSetup() {
    let addrId = null;
    const hasAddr = YK.me.profile_done;     // older accounts already have an address
    app.innerHTML = String(html`<div class="auth"><div class="auth-card wide">
      <img class="logo-img" src="icons/icon.svg" alt=""><h1>${t('Create your profile')}</h1><p class="muted center">${t('Just once. It makes every order faster.')}</p>
      <form id="pf" novalidate>
        <label class="fld"><span>${t('Your name')} *</span><input name="name" maxlength="60" autocomplete="name" value="${YK.me.name || ''}" required></label>
        <label class="fld"><span>${t('Mobile number')}</span><input value="+91 ${YK.me.phone}" disabled></label>
        <label class="fld"><span>${t('Gmail')} *</span><input name="email" type="email" maxlength="60" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="name@gmail.com" value="${YK.me.email || ''}" required>
          <small class="muted">${t('Small letters only. Only Gmail is accepted. We send a code to confirm it.')}</small></label>
        <label class="fld"><span>${t('Alternative number (optional)')}</span><input name="alt" type="tel" inputmode="numeric" maxlength="10" placeholder="${t('A family member or neighbour')}" value="${YK.me.alt_phone || ''}"><small class="muted">${t('Numbers only, 10 digits.')}</small></label>
        <div class="grid2"><label class="fld"><span>${t('Gender')} *</span><select name="gender" required><option value="">${t('Choose')}</option>
            ${[['male', 'Male'], ['female', 'Female'], ['other', 'Other']].map((g) => html`<option value="${g[0]}" ${YK.me.gender === g[0] ? 'selected' : ''}>${t(g[1])}</option>`)}</select></label>
          <label class="fld"><span>${t('Date of birth')} *</span><input name="dob" type="date" max="${adultMax()}" value="${YK.me.dob || ''}" required></label></div>
        <small class="muted" style="display:block;margin:-6px 0 12px">🎂 ${t('You must be 18 or older. We send you a birthday treat!')}</small>
        ${hasAddr ? '' : html`<div class="fld"><span>${t('Delivery address')} *</span>
          <button type="button" class="addrbox" id="addr"><span id="addrt" class="muted">+ ${t('Add address (GPS pin required)')}</span></button></div>`}
        <p class="err" id="aerr" role="alert"></p>
        <button class="btn block lg" id="abtn">${t('Save and continue')}</button>
      </form></div></div>`);
    const form = $('#pf'), err = $('#aerr'), btn = $('#abtn');
    digitsOnly(form.alt);
    if ($('#addr')) $('#addr').onclick = async () => {
      const id = await YK.addressSheet({});
      if (id) {
        addrId = id;
        const a = await YK.db(YK.sb.from('addresses').select('*').eq('id', id).single());
        const z = (YK.state.zones.find((x) => x.id === a.zone_id) || {}).name || '';
        $('#addrt').innerHTML = String(html`<b>${a.label}</b> · ${a.line}<br><small>${z}</small>`); $('#addrt').classList.remove('muted');
      }
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const mail = form.email.value.trim(), alt = form.alt.value.trim();
      if (form.name.value.trim().length < 2) return (err.textContent = t('Please enter your name'));
      if (!/^[a-z0-9.]{6,30}@gmail\.com$/.test(mail)) return (err.textContent = t('Use your Gmail address in small letters, like name@gmail.com'));
      if (alt && !/^\d{10}$/.test(alt)) return (err.textContent = t('Alternative number must be exactly 10 digits (numbers only)'));
      if (alt && alt === YK.me.phone) return (err.textContent = t('Alternative number must be different from your main number'));
      if (!form.gender.value) return (err.textContent = t('Please choose male, female or other'));
      if (!form.dob.value) return (err.textContent = t('Date of birth is needed'));
      if (form.dob.value > adultMax()) return (err.textContent = t('You must be 18 or older. Please ask a parent to order for you.'));
      if (!hasAddr && !addrId) return (err.textContent = t('Please add your delivery address'));
      btn.disabled = true; btn.classList.add('busy');
      try {
        await YK.rpc('save_profile', { p_name: form.name.value, p_email: mail, p_alt_phone: alt, p_dob: form.dob.value, p_gender: form.gender.value });
        await enter();
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.classList.remove('busy'); }
    });
  }

  /* ---------- confirm the Gmail with a 6-digit code ---------- */
  async function verifyEmailScreen(sent) {
    let left = 45, timer = null;
    app.innerHTML = String(html`<div class="auth"><div class="auth-card"><img class="logo-img" src="icons/icon.svg" alt=""><h1>${t('Confirm your Gmail')}</h1>
      <p class="muted center">${t('We sent a 6-digit code to')} <b>${YK.me.email}</b></p>
      <form id="af" novalidate><input class="otp-in" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required>
        <p class="err" id="aerr" role="alert"></p><button class="btn block lg" id="abtn">${t('Verify')}</button></form>
      <div class="row between mt"><button class="linkbtn" id="resend" disabled></button><button class="linkbtn" id="chg">${t('Wrong Gmail?')}</button></div>
      <button class="linkbtn mt" data-act="logout">${t('Log out')}</button></div></div>`);
    const form = $('#af'), err = $('#aerr'), btn = $('#abtn'), rs = $('#resend');
    digitsOnly(form.code);
    const tick = () => { rs.textContent = left > 0 ? t('Resend code in {s}s', { s: left }) : t('Send the code again'); rs.disabled = left > 0; if (left > 0) { left--; timer = setTimeout(tick, 1000); } };
    const send = async () => { try { const r = await YK.rpc('send_verify_code'); if (r === 'skipped') return enter(); YK.toast(t('Code sent to your Gmail'), 'ok'); } catch (ex) { err.textContent = ex.message; } left = 45; clearTimeout(timer); tick(); };
    rs.onclick = send; $('#chg').onclick = () => { clearTimeout(timer); profileSetup(); };
    if (!sent) send(); else tick();
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.classList.add('busy');
      try { await YK.rpc('verify_email_code', { p_code: form.code.value }); clearTimeout(timer); await enter(); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.classList.remove('busy'); }
    });
  }

  /* ---------- forgot PIN: email code, or a ticket for the admin when the email is lost ---------- */
  function showPinReset(startPhone) {
    const a = 3 + Math.floor(Math.random() * 7), b = 2 + Math.floor(Math.random() * 7), ans = String(a + b);
    const frame = (inner) => { app.innerHTML = String(html`<div class="auth"><div class="auth-card"><img class="logo-img" src="icons/icon.svg" alt=""><h1>${t('Forgot PIN')}</h1>${YK.raw(inner)}
      <button class="linkbtn mt" id="back">← ${t('Back to log in')}</button></div></div>`); $('#back').onclick = () => showPinAuth('login'); };
    const pinFields = `<label class="fld"><span>${YK.esc(t('New PIN (4-6 digits)'))}</span><input name="pin" type="password" inputmode="numeric" maxlength="6" required></label>
      <label class="fld"><span>${YK.esc(t('Confirm new PIN'))}</span><input name="pin2" type="password" inputmode="numeric" maxlength="6" required></label>`;
    const pinOk = (f, err) => { if (!/^\d{4,6}$/.test(f.pin.value)) { err.textContent = t('PIN must be 4 to 6 digits.'); return false; } if (f.pin.value !== f.pin2.value) { err.textContent = t('The two PINs are not the same.'); return false; } return true; };
    const done = () => { YK.toast(t('PIN changed. Please log in with your new PIN.'), 'ok'); showPinAuth('login'); };
    const step1 = (phone) => {
      frame(`<p class="muted center">${YK.esc(t('We will send a code to the Gmail saved in your account.'))}</p>
        <form id="f" novalidate><label class="fld"><span>${YK.esc(t('Mobile number'))}</span><input name="phone" type="tel" inputmode="numeric" maxlength="10" value="${YK.esc(phone || '')}" required></label>
        <label class="fld"><span>${YK.esc(t('Solve: {a} + {b} = ?', { a, b }))}</span><input name="cap" inputmode="numeric" maxlength="2" required></label>
        <p class="err" id="aerr"></p><button class="btn block lg" id="abtn">${YK.esc(t('Send code to my Gmail'))}</button></form>
        <button class="linkbtn mt" id="noemail">${YK.esc(t('I cannot open my Gmail'))}</button>`);
      const f = $('#f'), err = $('#aerr'); digitsOnly(f.phone); digitsOnly(f.cap);
      const ok = () => { if (f.phone.value.length !== 10) { err.textContent = t('Enter a valid 10 digit mobile number.'); return false; } if (f.cap.value !== ans) { err.textContent = t('The sum is not right. Try again.'); return false; } return true; };
      $('#noemail').onclick = () => { if (ok()) ticket(f.phone.value); };
      f.addEventListener('submit', async (e) => { e.preventDefault(); err.textContent = ''; if (!ok()) return; $('#abtn').disabled = true;
        try { const r = await YK.rpc('request_pin_reset', { p_phone: f.phone.value });
          if (r === 'noemail') { err.textContent = t('Email codes are not switched on yet. Please raise a request for the admin.'); $('#abtn').disabled = false; return; }
          step2(f.phone.value, r === 'none' ? '' : r); } catch (ex) { err.textContent = ex.message; $('#abtn').disabled = false; } });
    };
    const step2 = (phone, masked) => {
      frame(`<p class="muted center">${YK.esc(masked ? t('If this number is registered, a code was sent to') + ' ' + masked : t('If this number is registered, a code was sent to its Gmail.'))}</p>
        <form id="f" novalidate><label class="fld"><span>${YK.esc(t('6-digit code'))}</span><input name="code" inputmode="numeric" maxlength="6" class="otp-in" required></label>${pinFields}
        <p class="err" id="aerr"></p><button class="btn block lg" id="abtn">${YK.esc(t('Change PIN'))}</button></form>`);
      const f = $('#f'), err = $('#aerr'); digitsOnly(f.code); digitsOnly(f.pin); digitsOnly(f.pin2);
      f.addEventListener('submit', async (e) => { e.preventDefault(); err.textContent = ''; if (!pinOk(f, err)) return; $('#abtn').disabled = true;
        try { await YK.rpc('reset_pin', { p_phone: phone, p_code: f.code.value, p_pin: f.pin.value }); done(); } catch (ex) { err.textContent = ex.message; $('#abtn').disabled = false; } });
    };
    const ticket = (phone) => {
      frame(`<p class="muted center">${YK.esc(t('Tell the admin who you are. They will check and approve your request.'))}</p>
        <form id="f" novalidate><label class="fld"><span>${YK.esc(t('Anything that helps (your name, your address)'))}</span><textarea name="note" rows="3" maxlength="300"></textarea></label>
        <p class="err" id="aerr"></p><button class="btn block lg" id="abtn">${YK.esc(t('Send request to admin'))}</button></form>
        <button class="linkbtn mt" id="have">${YK.esc(t('I already have a request code'))}</button>`);
      const f = $('#f'), err = $('#aerr');
      $('#have').onclick = () => waiting(phone, '');
      f.addEventListener('submit', async (e) => { e.preventDefault(); $('#abtn').disabled = true;
        try { const tok = await YK.rpc('request_pin_ticket', { p_phone: phone, p_note: f.note.value }); waiting(phone, tok, true); } catch (ex) { err.textContent = ex.message; $('#abtn').disabled = false; } });
    };
    const waiting = (phone, tok, fresh) => {
      frame(`${fresh ? `<p class="center">${YK.esc(t('Your request code'))}</p><div class="otp-in" style="font-size:30px;letter-spacing:.2em">${YK.esc(tok)}</div><p class="small muted center">${YK.esc(t('Write this code down. You need it to set a new PIN after the admin approves.'))}</p>` : ''}
        <form id="f" novalidate>${fresh ? '' : `<label class="fld"><span>${YK.esc(t('Your request code'))}</span><input name="tok" maxlength="6" autocapitalize="characters" required></label>`}
        <p class="err" id="aerr"></p><button class="btn block lg ghost" id="abtn">${YK.esc(t('Check if approved'))}</button></form><div id="setpin"></div>`);
      const f = $('#f'), err = $('#aerr');
      f.addEventListener('submit', async (e) => { e.preventDefault(); err.textContent = ''; const tk = (tok || f.tok.value).trim().toUpperCase(); $('#abtn').disabled = true;
        try { const st = await YK.rpc('pin_ticket_status', { p_phone: phone, p_token: tk });
          if (st === 'approved') { $('#f').hidden = true; $('#setpin').innerHTML = `<form id="g" novalidate>${pinFields}<p class="err" id="gerr"></p><button class="btn block lg" id="gbtn">${YK.esc(t('Change PIN'))}</button></form>`;
            const g = $('#g'); digitsOnly(g.pin); digitsOnly(g.pin2);
            g.addEventListener('submit', async (e2) => { e2.preventDefault(); const ge = $('#gerr'); ge.textContent = ''; if (!pinOk(g, ge)) return; $('#gbtn').disabled = true;
              try { await YK.rpc('reset_pin_with_ticket', { p_phone: phone, p_token: tk, p_pin: g.pin.value }); done(); } catch (ex) { ge.textContent = ex.message; $('#gbtn').disabled = false; } }); }
          else err.textContent = st === 'pending' ? t('Not approved yet. The admin will check soon. Try again in a little while.') : st === 'rejected' ? t('The admin did not approve this request. Please call support.') : st === 'used' ? t('This request was already used.') : t('Request code not found.');
        } catch (ex) { err.textContent = ex.message; } $('#abtn').disabled = false; });
    };
    step1(startPhone);
  }

  /* ---------- who are you today? (kitchen / rider / admin people can also order as customers) ---------- */
  function modePicker() {
    const role = YK.me.role, vm = role === 'semi_admin' ? 'admin' : role;
    const label = { kitchen: ['🍳', 'Use as kitchen', 'Receive and cook orders'], rider: ['🛵', 'Use as rider', 'Deliver orders and collect cash'], admin: ['🧭', 'Use as manager', 'Run the business'] }[vm];
    app.innerHTML = String(html`<div class="auth"><div class="auth-card"><div class="logo">${label[0]}</div><h1>${t('Hi {n}', { n: (YK.me.name || '').split(' ')[0] })}</h1>
      <p class="muted center">${t('How do you want to use Your Kitchen?')}</p>
      <button class="modecard" data-mode="${vm}"><span class="mi">${label[0]}</span><span><b>${t(label[1])}</b><small>${t(label[2])}</small></span></button>
      <button class="modecard" data-mode="customer"><span class="mi">🛍️</span><span><b>${t('Use as customer')}</b><small>${t('Order food like everyone else')}</small></span></button>
      <button class="linkbtn mt" data-act="logout">${t('Log out')}</button></div></div>`);
    app.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => startShell(b.dataset.mode)));
  }

  /* ---------- main entry after login ---------- */
  async function enter() {
    try { await YK.refreshMe(); await YK.loadGlobals(); }
    catch (e) { await YK.sb.auth.signOut(); showAuth(); const er = $('#aerr'); if (er) er.textContent = t('Could not load your account.') + ' ' + e.message; return; }
    if (YK.me.lang && YK.me.lang !== YK.lang && YK.me.profile_done) { YK.lang = YK.me.lang; try { localStorage.setItem('yk-lang', YK.lang); } catch (e) {} document.documentElement.lang = YK.lang; }
    if (YK.me.blocked) {
      app.innerHTML = String(html`<div class="auth"><div class="auth-card"><div class="logo">⛔</div><h1>${t('Account on hold')}</h1>
        <p class="muted center">${t('Your account is on hold.')} ${YK.me.block_reason || ''}</p>
        <p class="center">${YK.set('support_phone', '') ? html`<a class="btn block" href="tel:${YK.set('support_phone', '')}">📞 ${t('Call Your Kitchen')}</a>` : t('Please call the Your Kitchen team.')}</p>
        <button class="btn block ghost mt" data-act="logout">${t('Log out')}</button></div></div>`);
      return;
    }
    if (!YK.me.profile_done || !YK.me.gender || !YK.me.dob || !YK.me.email) return profileSetup();
    if (!YK.me.email_verified && await mailOn()) return verifyEmailScreen();
    if (STAFF.includes(YK.me.role)) {
      let m = null; try { m = sessionStorage.getItem('yk-mode'); } catch (e) {}
      return m ? startShell(m) : modePicker();
    }
    startShell('customer');
  }

  let maintTimer = null;
  async function startShell(m) {
    mode = m; YK.mode = m;
    clearInterval(maintTimer);
    const mk = YK.maintKey(m);
    if (mk) {
      const st = await YK.maintStatus();
      const poll = async () => { const x = await YK.maintStatus(); if (x && !!x[mk] !== !!(st && st[mk])) startShell(m); };
      if (st && st[mk]) {
        if (unmount) { try { unmount(); } catch (e) {} unmount = null; }
        if (stopGlobals) { stopGlobals(); stopGlobals = null; }
        document.body.dataset.role = '';
        return YK.maintScreen(app, st.message, poll);
      }
      maintTimer = setInterval(poll, 45000);
    }
    try { sessionStorage.setItem('yk-mode', m); } catch (e) {}
    if (unmount) { try { unmount(); } catch (e) {} unmount = null; }
    if (stopGlobals) { stopGlobals(); stopGlobals = null; }
    const view = m === 'customer' ? 'customer' : (YK.me.role === 'semi_admin' ? 'admin' : m);
    const role = YK.me.role, staff = STAFF.includes(role);
    const other = m === 'customer' ? (role === 'semi_admin' || role === 'admin' ? 'manager' : role) : 'customer';
    app.innerHTML = String(html`<header class="top"><div class="brand">🍳 <b>${YK.set('business_name', 'Your Kitchen')}</b></div>
      <div class="grow"></div><i id="conn" data-on="0" title="Live connection"></i>
      ${staff ? html`<button class="pillbtn" data-act="mode.switch" title="${t('Switch mode')}">⇄ ${t(m === 'customer' ? 'Staff' : 'Customer')}</button>` : ''}
      <button class="icon-btn" data-act="app.refresh" aria-label="${t('Refresh')}" title="${t('Refresh')}">↻</button>
      <button class="icon-btn" data-act="lang.toggle" aria-label="Language">${YK.nextLang()[2]}</button>
      <button class="icon-btn" data-act="theme.cycle" aria-label="Theme">${{ light: '☀️', dark: '🌙', auto: '🌓' }[YK.theme()]}</button>
      <button class="icon-btn" data-act="logout" aria-label="${t('Log out')}">⎋</button></header>
      <div id="offline" hidden>${t('You are offline. Changes will not save until you reconnect.')}</div>
      <main id="view" class="role-${view}"></main>`);
    document.body.dataset.role = view;
    const v = VIEWS[view];
    try {
      v.css.forEach((c) => YK.loadCss(c + '?v=3'));
      for (const s of v.js) if (!YK.views['_' + s]) { await YK.loadScript(s + '?v=3'); YK.views['_' + s] = 1; }
      unmount = YK.views[view].mount($('#view'));
    } catch (e) { console.error(e); $('#view').innerHTML = String(html`<div class="empty">${t('Could not start:')} ${e.message}</div>`); }
    stopGlobals = YK.live(['settings', 'restaurants', 'zones', 'categories', 'profiles'], async () => { await YK.loadGlobals(); await YK.refreshMe(); }, 60000);
  }

  /* ---------- global actions ---------- */
  YK.act('app.refresh', async () => {
    if (unmount) { try { unmount(); } catch (e) {} unmount = null; }
    try { await YK.refreshMe(); await YK.loadGlobals(); } catch (e) { YK.toast(e.message, 'err'); }
    await enter(); YK.toast(t('Refreshed'), 'ok');
  });
  YK.act('logout', async () => {
    if (unmount) { try { unmount(); } catch (e) {} unmount = null; }
    if (stopGlobals) { stopGlobals(); stopGlobals = null; }
    YK.keepAwake(false); document.body.dataset.role = '';
    try { sessionStorage.clear(); localStorage.removeItem('yk-cart'); } catch (e) {}
    await YK.sb.auth.signOut();
    showAuth();
  });
  YK.act('mode.switch', () => { const m = mode === 'customer' ? (YK.me.role === 'semi_admin' ? 'admin' : YK.me.role) : 'customer'; YK.keepAwake(false); startShell(m); });
  YK.act('lang.toggle', () => { YK.setLang(YK.nextLang()[0]); });
  YK.act('theme.cycle', () => { const n = { light: 'dark', dark: 'auto', auto: 'light' }[YK.theme()]; YK.setTheme(n); const b = document.querySelector('[data-act="theme.cycle"]'); if (b) b.textContent = { light: '☀️', dark: '🌙', auto: '🌓' }[n]; });
  document.addEventListener('yk-lang', () => { if (YK.me && mode && $('#view')) startShell(mode); else if (!YK.me) showAuth(); });

  const net = () => { const o = $('#offline'); if (o) o.hidden = true; };
  window.addEventListener('online', net); window.addEventListener('offline', net);

  (async function boot() {
    YK.setTheme(YK.theme());
    YK.heroInit(); YK.netInit();
    const sp = YK.splash();
    if (!CFG.SUPABASE_URL || /PASTE_/.test(String(CFG.SUPABASE_URL) + String(CFG.SUPABASE_ANON_KEY)) || !window.supabase) return setupScreen();
    YK.sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { realtime: { params: { eventsPerSecond: 5 } } });
    const { data } = await YK.sb.auth.getSession();
    if (data.session) await enter(); else showAuth();
    await sp;
  })();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();

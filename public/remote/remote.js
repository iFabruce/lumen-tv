// Phone remote. The same page runs in two places:
// - in the phone's browser, served by the TV (QR deviceLanguage): requests go to the TV itself;
// - in the Lumen app on Android (window.LumenRemote): the app finds the TV and does speech recognition.
(() => {
  const codes = ['es', 'pt', 'de', 'it', 'zh', 'hi', 'ar'];
  const deviceLanguage = navigator.language.split('-')[0].toLowerCase();
  const index = codes.indexOf(deviceLanguage);
  const lang = index >= 0 || deviceLanguage === 'fr' ? deviceLanguage : 'en';
  const locale = lang === deviceLanguage ? navigator.language : lang;
  const labelFor = (en) => window.remoteLabels?.[en]?.[index] ?? en;
  const translate = (fr, en) => lang === 'fr' ? fr : labelFor(en);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  if (lang !== 'fr') {
    document.title = labelFor('Lumen Remote');
    for (const el of document.querySelectorAll('[data-en]')) {
      const label = el.firstElementChild?.tagName === 'svg' ? el.lastChild : el;
      label.textContent = labelFor(el.dataset.en);
    }
    for (const el of document.querySelectorAll('[data-label]')) el.setAttribute('aria-label', labelFor(el.dataset.label));
    document.getElementById('text').placeholder = index < 0 ? 'watch TF1, volume to 30…' : labelFor('Voice commands in English or French');
  }
  const app = window.LumenRemote;
  const $ = (id) => document.getElementById(id);
  const KEY = 'lumen.remote';

  let tv = null; // { address, name, token }
  try {
    tv = JSON.parse(localStorage.getItem(KEY));
  } catch {
    /* start over */
  }
  const save = () => {
    try {
      if (tv) localStorage.setItem(KEY, JSON.stringify(tv));
      else localStorage.removeItem(KEY);
    } catch {
      /* private browsing: paired for this visit only */
    }
  };

  // ---- transport ------------------------------------------------------------
  let seq = 0;
  const waiting = new Map();

  async function post(path, body, address = tv && tv.address, token = (tv && tv.token) || '') {
    let status = 0;
    let text = '';
    if (app) {
      const id = ++seq;
      ({ status, body: text } = await new Promise((done) => {
        waiting.set(id, done);
        app.post(id, address, path, token, JSON.stringify(body));
      }));
    } else {
      try {
        const r = await fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) },
          body: JSON.stringify(body),
        });
        status = r.status;
        text = await r.text();
      } catch {
        /* status 0 */
      }
    }
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* no body */
    }
    if (status === 401 && tv) {
      tv = null;
      save();
      show();
      toast(translate('Ce téléphone n’est plus associé à la TV', 'This phone is no longer paired with the TV'), true);
    }
    return { status, data };
  }

  // ---- screens --------------------------------------------------------------
  function show() {
    const paired = !!(tv && tv.token);
    $('pairing').hidden = paired;
    $('remote').hidden = !paired;
    $('bell').hidden = !paired;
    $('who').disabled = !paired;
    $('tv').textContent = paired ? tv.name : 'Lumen';
    setStatus(paired ? translate('Connexion…', 'Signing in…') : translate('Télécommande', 'Remote'));
    if (paired) {
      ping();
      idle();
      if (app) app.prepareMic(); // permission asked now, not at the first command
    }
    else if (app) app.discover();
  }

  function setStatus(text, cls) {
    $('status').textContent = text;
    $('status').className = cls || '';
  }

  let toastTimer = 0;
  function toast(text, bad) {
    const el = $('toast');
    el.textContent = text;
    el.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = ''), 3500);
  }

  function online(status) {
    if (!tv) return;
    if (status) setStatus(translate('Connecté', 'Connected'), 'ok');
    else {
      setStatus(translate('TV injoignable : ouvrez Lumen sur la TV', 'Can’t reach the TV. Open Lumen on your TV.'), 'ko');
      if (app) app.discover(); // the TV may have a new address
    }
  }

  async function ping() {
    if (!tv) return;
    online((await post('/ping', {})).status);
    loadReminders();
  }

  // ---- pairing --------------------------------------------------------------
  async function pair(address, code) {
    const name = app ? app.deviceName() : /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : translate('Téléphone', 'Phone');
    const { status, data } = await post('/pair', { code, name }, address, '');
    if (status === 200 && data.token) {
      tv = { address, name: data.name, token: data.token };
      save();
      if (app) app.stopDiscover();
      show();
    } else toast(data.message || translate('TV injoignable. Le téléphone est-il sur le même Wi-Fi ?', 'Can’t reach the TV. Is your phone on the same Wi-Fi network?'), true);
  }

  $('pair').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('code').value.replace(/\D/g, '');
    const address = $('address').value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (app && !address) return toast(translate('Choisissez la TV ou saisissez son adresse', 'Choose a TV or enter its address'), true);
    if (code.length !== 6) return toast(translate('Le code a 6 chiffres', 'Enter the 6-digit code'), true);
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    await pair(address, code);
    btn.disabled = false;
  });

  function forget() {
    tv = null;
    save();
    if (app) app.syncReminders('[]'); // this phone no longer rings for that TV
    show();
  }

  // ---- guide and reminders ------------------------------------------------------
  let reminders = [];
  async function loadReminders() {
    const { status, data } = await post('/reminders', {});
    if (status !== 200 || !Array.isArray(data.list)) return;
    reminders = data.list;
    $('bell-count').textContent = reminders.length || '';
    $('bell').setAttribute('aria-label', reminders.length ? translate('Rappels : ', 'Reminders: ') + reminders.length : translate('Rappels', 'Reminders'));
    if (app) app.syncReminders(JSON.stringify(reminders));
  }

  function when(ms) {
    const d = Math.floor((ms - new Date().setHours(0, 0, 0, 0)) / 864e5);
    const day = d === 0 ? translate('aujourd’hui', 'today') : d === 1 ? translate('demain', 'tomorrow') : new Date(ms).toLocaleDateString(locale, { weekday: 'long' });
    return day + translate(' à ', ' at ') + new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  }

  function openReminders() {
    sheet(
      translate('Rappels', 'Reminders'),
      !reminders.length
        ? translate('Aucun rappel. Choisissez une émission dans le guide, ou dites « rappelle-moi TF1 à 21 h ».', 'No reminders. Choose a show in the guide or say “remind me about TF1 at 9 PM”.')
        : app
          ? translate('Ce téléphone vous prévient 5 minutes avant, comme la TV.', 'This phone and your TV will alert you 5 minutes before the show starts.')
          : translate('La TV vous prévient 5 minutes avant. Pour être prévenu aussi sur ce téléphone, utilisez l’app Lumen Télécommande.', 'Your TV will alert you 5 minutes before the show starts. Use Lumen Remote to get alerts on this phone too.'),
      { label: translate('Ouvrir le guide sur la TV', 'Open guide on TV'), run: openGuide },
    );
    for (const r of reminders) {
      const li = document.createElement('li');
      const text = document.createElement('div');
      const title = document.createElement('b');
      const info = document.createElement('span');
      const off = document.createElement('button');
      title.textContent = r.title;
      info.textContent = r.channel + ', ' + when(r.start);
      off.textContent = translate('Retirer', 'Remove');
      off.setAttribute('aria-label', translate('Retirer le rappel ', 'Remove reminder') + r.title);
      off.addEventListener('click', async () => {
        li.remove();
        await post('/forget', { id: r.id });
        setTimeout(loadReminders, 400);
      });
      text.append(title, info);
      li.append(text, off);
      $('sheet-list').append(li);
    }
  }
  $('bell').addEventListener('click', openReminders);
  $('who').addEventListener('click', () => sheet(tv.name, translate('Ce téléphone pilote cette TV.', 'This phone controls this TV.'), { label: translate('Changer de TV', 'Switch TV'), run: forget }));

  async function openGuide() {
    buzz();
    const { status } = await post('/guide', {});
    online(status);
    if (status) heard(translate('Guide ouvert sur la TV', 'Guide opened on TV'), 'good', 3000);
  }
  $('guide').addEventListener('click', openGuide);

  const buzz = () => (app ? app.haptic() : navigator.vibrate && navigator.vibrate(12));

  // ---- buttons --------------------------------------------------------------
  // One request at a time, so quick presses arrive in order.
  let queue = Promise.resolve();
  let pending = 0;
  function press(key) {
    if (pending > 8) return; // TV not answering: don't pile up
    pending++;
    queue = queue.then(async () => {
      const { status } = await post('/key', { key });
      pending--;
      online(status);
    });
  }

  const REPEAT = new Set(['up', 'down', 'left', 'right', 'volup', 'voldown']);
  for (const b of document.querySelectorAll('[data-key]')) {
    const key = b.dataset.key;
    let timer = 0;
    const stop = () => {
      clearInterval(timer);
      clearTimeout(timer);
      b.classList.remove('on');
    };
    b.addEventListener('pointerdown', () => {
      stop();
      b.classList.add('on');
      buzz();
      press(key);
      if (REPEAT.has(key))
        timer = setTimeout(() => {
          timer = setInterval(() => pending < 2 && press(key), 130);
        }, 420);
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, stop);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    // Keyboard and screen readers click without a pointer.
    b.addEventListener('click', (e) => e.detail === 0 && press(key));
  }

  // ---- voice ----------------------------------------------------------------
  let micState = '';
  function mic(state) {
    micState = state;
    $('mic').className = state;
    $('mic').setAttribute('aria-label', state === 'listening' ? translate('Terminer', 'Done') : translate('Commande vocale', 'Voice control'));
  }

  /** The line under the mic: what is heard, then what the TV did. */
  let heardTimer = 0;
  function heard(text, cls, ms) {
    clearTimeout(heardTimer);
    $('heard').textContent = text;
    $('heard').className = cls || '';
    if (ms) heardTimer = setTimeout(idle, ms);
  }
  const EXAMPLES = [translate('mets TF1', 'watch TF1'), translate('volume à 30', 'volume to 30'), translate('qu’est-ce qu’il y a ce soir', 'what’s on tonight'), translate('rappelle-moi TF1 à 21 h', 'remind me about TF1 at 9 PM'), translate('la redif du match PSG', 'replay the PSG match'), translate('baisse un peu le son', 'turn the volume down')];
  let example = 0;
  const idle = () => heard(translate('Touchez le micro et dites « ', 'Tap the mic and say “') + EXAMPLES[example++ % EXAMPLES.length] + translate(' »', '”'));

  function write(open) {
    $('say').hidden = !open;
    $('write').hidden = open;
    if (open) $('text').focus();
  }

  /** Bottom sheet; ok and alt are { label, href } or { label, run }. */
  function sheet(title, text, ok, alt) {
    $('sheet-list').textContent = '';
    $('sheet-title').textContent = title;
    $('sheet-text').textContent = text;
    for (const [id, a] of [['sheet-ok', ok], ['sheet-alt', alt]]) {
      const el = $(id);
      el.hidden = !a;
      if (!a) continue;
      el.textContent = a.label;
      el.href = a.href || '#';
      el.onclick = (e) => {
        if (!a.href) e.preventDefault();
        if (!a.stay) $('sheet').hidden = true;
        if (a.run) a.run();
      };
    }
    $('sheet').hidden = false;
    $('sheet-ok').focus();
  }
  $('sheet-no').addEventListener('click', () => ($('sheet').hidden = true));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && ($('sheet').hidden = true));

  const MIC = {
    silence: translate('Je n’ai rien entendu. Touchez le micro et réessayez.', 'I didn’t hear anything. Tap the mic and try again.'),
    offline: translate('Reconnaissance vocale indisponible : vérifiez Internet sur le téléphone.', 'Speech recognition unavailable. Check your phone’s internet connection.'),
    busy: translate('Micro occupé, réessayez dans un instant.', 'Mic busy. Try again in a moment.'),
    denied: translate('Lumen a besoin du micro pour vous entendre.', 'Lumen needs microphone access to hear you.'),
  };
  function micEvent(state) {
    if (state === 'listening') {
      mic('listening');
      heard(translate('Je vous écoute…', 'Listening…'), 'live');
    } else if (state === 'thinking') mic('thinking');
    else if (state === 'granted') idle();
    else {
      mic('');
      if (state === 'blocked')
        sheet(translate('Autoriser le micro', 'Allow microphone access'), translate('Dans l’écran suivant, ouvrez Autorisations, puis Microphone, et choisissez Autoriser. Puis revenez ici.', 'On the next screen, open Permissions, select Microphone and choose Allow. Then return here.'), { label: translate('Ouvrir les réglages', 'Open settings'), run: () => app.openSettings(false) });
      else if (state === 'service')
        sheet(translate('Autoriser le micro pour Google', 'Allow Google to use the microphone'), translate('La reconnaissance vocale du téléphone n’a pas accès au micro. Dans l’écran suivant, ouvrez Autorisations, puis Microphone, et choisissez Autoriser.', 'Your phone’s speech recognition service needs microphone access. Open Permissions, select Microphone and choose Allow.'), { label: translate('Ouvrir les réglages', 'Open settings'), run: () => app.openSettings(true) });
      if (MIC[state]) heard(MIC[state], 'bad', 6000);
      else idle();
    }
  }

  // Browsers refuse the microphone to http pages: on Android the button continues
  // in the Lumen app (already connected), elsewhere it opens the keyboard dictation.
  function browserMic() {
    if (/Android/.test(navigator.userAgent)) {
      const q = new URLSearchParams({ a: location.host, n: tv.name, t: tv.token });
      sheet(
        translate('Parler avec Lumen Télécommande', 'Use voice control with Lumen Remote'),
        translate('Le navigateur bloque le micro. L’app l’utilise directement, et elle sera déjà connectée à cette TV.', 'Your browser blocks microphone access. The app can use the mic and will connect to this TV automatically.'),
        { label: translate('Ouvrir l’app', 'Open app'), href: 'intent://remote?' + q + '#Intent;scheme=lumenremote;end' },
        { label: translate('Pas encore installée ? Télécharger depuis la TV', 'Need the app? Download it from the TV'), href: '/Lumen-Telecommande.apk', stay: true },
      );
    } else {
      write(true);
      heard(translate('Touchez le micro de votre clavier, parlez, puis envoyez.', 'Tap the mic on your keyboard, speak, then send.'));
    }
  }

  async function say(text) {
    mic('thinking');
    heard('« ' + text + ' »', 'live');
    const { status, data } = await post('/voice', { text });
    online(status);
    mic('');
    if (tv) heard(data.message || (status ? 'OK' : translate('TV injoignable', 'Can’t reach the TV')), data.ok ? 'good' : 'bad', 5000);
    if (tv) loadReminders();
  }

  $('say').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('text').value.trim();
    if (!text) return;
    $('text').value = '';
    $('text').blur();
    say(text);
  });
  $('write').addEventListener('click', () => write(true));
  $('mic').addEventListener('click', () => {
    buzz();
    if (!app) browserMic();
    else if (micState === 'listening') app.finishListening();
    else if (!micState) {
      heard(translate("Un instant…", 'One moment…'), "live", 8000);
      app.listen();
    }
  });

  // ---- events from the app ----------------------------------------------------
  window.remoteEvent = (e) => {
    if (e.type === 'response') {
      const done = waiting.get(e.id);
      waiting.delete(e.id);
      if (done) done(e);
    } else if (e.type === 'speech') {
      if (e.text) say(e.text);
      else micEvent('silence');
    } else if (e.type === 'partial') heard(e.text, 'live');
    else if (e.type === 'mic') micEvent(e.state);
    else if (e.type === 'nospeech') {
      mic('');
      write(true);
      heard(translate('Reconnaissance vocale absente de ce téléphone : utilisez le micro du clavier.', 'Speech recognition unavailable. Use your keyboard’s mic.'), 'bad');
    } else if (e.type === 'tv') {
      if (tv) {
        if (e.name === tv.name && e.address !== tv.address) {
          tv.address = e.address;
          save();
          app.stopDiscover();
          ping();
        }
        return;
      }
      if ([...$('found').children].some((b) => b.dataset.address === e.address)) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = e.name;
      b.dataset.address = e.address;
      b.addEventListener('click', () => {
        for (const o of $('found').children) o.classList.toggle('sel', o === b);
        $('address').value = e.address;
        $('code').focus();
      });
      $('found').append(b);
      if (!$('address').value) b.click();
    }
  };

  // ---- start ------------------------------------------------------------------
  $('address-field').hidden = !app;
  $('close').hidden = !app || app.standalone();
  $('get').hidden = !!app || !/Android/.test(navigator.userAgent);
  if (app) {
    window.lumenUpdate = (u) => {
      $('update').hidden = !['ready', 'permission', 'installing'].includes(u.state);
      $('update').disabled = u.state === 'installing';
      $('update').lastElementChild.textContent =
        u.state === 'installing' ? translate('Installation…', 'Installing…') : u.state === 'permission' ? translate('Autorisez Lumen à installer des applications, puis touchez ici', 'Allow Lumen to install apps, then tap here') : 'Version ' + u.version + translate(' : toucher pour l’installer', ': tap to install');
    };
    window.lumenUpdate(JSON.parse(app.updateState()));
    $('update').addEventListener('click', () => app.installUpdate());
  }
  $('close').addEventListener('click', () => app.close());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return ping();
    if (micState === 'listening') {
      mic(''); // the app stops listening in the background
      idle();
    }
  });

  const link = app && app.link();
  if (link) {
    tv = JSON.parse(link);
    save();
  }

  // The QR code carries the pairing code after the #: never sent in a URL.
  const code = /^#(\d{6})$/.exec(location.hash);
  if (code) history.replaceState(null, '', location.pathname);
  if (code && !app) {
    tv = null;
    show();
    $('code').value = code[1];
    pair(location.host, code[1]);
  } else show();

  // Opened from a reminder on this phone: the TV switches to the channel.
  const reminded = app && tv ? app.reminded() : 0;
  if (reminded) post('/watch', { ch: reminded }).then(({ status }) => (online(status), status && heard(translate('C’est parti sur la TV', 'Playing on TV'), 'good', 4000)));
})();

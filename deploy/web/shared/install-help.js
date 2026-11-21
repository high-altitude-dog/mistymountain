// 1.12 Install as an app: detect the device and browser, and give the right steps. Shared by the staff app and admin.
// mistyInstall.detect(ua, env) is pure (unit-tested with user-agent strings); env = {touch, standalone, displayStandalone,
// referrer, bip}. Feature checks come first (installed? install prompt available?), the user agent second.
(function (root) {
  const MENU_NOTE = 'Menu names can differ slightly between versions.';
  const THIRD = "If you don't see Add to Home Screen, open this page in Safari.";
  const PRIVATE = 'Private browsing can hide this option. Use a normal tab.';

  function iosSteps(browser, ver, ipad) {
    if (browser === 'Safari') {
      if (ver >= 26) return ['Tap ••• next to the address bar' + (ipad ? ' (or Share at the top right)' : ' (at the bottom)') + '.', 'Tap Share.', 'Tap Add to Home Screen (scroll down if you need to).', 'Keep Open as Web App on, then tap Add.', 'Open Misty from your home screen.'];
      return [ipad ? 'Tap Share (the square with an arrow) at the top right.' : 'Tap Share (the square with an arrow) in the toolbar.', 'Tap Add to Home Screen.', 'Tap Add.', 'Open Misty from your home screen.'];
    }
    if (ver && ver < 16.4) return ['Open this page in Safari to install it.'];
    if (browser === 'Firefox') return ['Tap ≡ (the menu).', 'Tap Share.', 'Tap Add to Home Screen.', 'Open Misty from your home screen.', THIRD];
    if (browser === 'Chrome' || browser === 'Edge') return ['Tap Share in the address bar (top right).', 'Tap Add to Home Screen.', 'Open Misty from your home screen.', THIRD];
    return ['Use the browser\'s Share menu and choose Add to Home Screen.', THIRD];
  }
  function androidSteps(browser) {
    if (browser === 'Samsung Internet') return ['Tap the install icon in the address bar, or tap ≡ (the menu).', 'Tap Add page to, then Home screen.', 'Open Misty from your home screen.'];
    if (browser === 'Firefox') return ['Tap ⋮ (the menu).', 'Tap Add to Home screen.', 'Open Misty from your home screen. It opens in Firefox.'];
    return ['Tap ⋮ at the top right.', 'Tap Add to Home screen or Install app.', 'Tap Install.', 'Open Misty from your home screen.'];
  }
  function desktopSteps(browser, safariVer) {
    if (browser === 'Edge') return ['Click … (Settings and more) at the top right.', 'Choose Apps, then Install this site as an app.'];
    if (browser === 'Safari') return safariVer >= 17 ? ['Choose File, then Add to Dock.'] : ['Safari on this Mac can\'t install sites as apps. Keep a bookmark, or update to macOS 14 or later.'];
    if (browser === 'Firefox') return ['Firefox can\'t install sites as apps: keep a bookmark, or use Chrome, Edge or Safari.'];
    return ['Click ⋮ at the top right.', 'Choose Cast, save and share, then Install page as app (older versions: Install Misty).'];
  }

  function detect(ua, env) {
    ua = ua || ''; env = env || {};
    const installed = !!(env.standalone || env.displayStandalone || /^android-app:\/\//.test(env.referrer || ''));
    const ipadDesk = /Macintosh/.test(ua) && (env.touch || 0) > 1;
    const ios = /iPhone|iPod|iPad/.test(ua) || ipadDesk, ipad = /iPad/.test(ua) || ipadDesk;
    const android = !ios && /Android/.test(ua);
    const inApp = /FBAN|FBAV|Instagram|\bLine\/|GSA\/|WhatsApp/.test(ua) || (android && /; wv\)/.test(ua));
    const out = {installed, canPrompt: !!env.bip, platform: ios ? (ipad ? 'iPad' : 'iPhone') : android ? 'Android' : 'Desktop', os: ios ? 'iOS' : android ? 'Android' : 'desktop', browser: '', version: null, inApp, steps: [], notes: [MENU_NOTE], openIn: null};
    if (ios) {
      const b = /CriOS/.test(ua) ? 'Chrome' : /EdgiOS/.test(ua) ? 'Edge' : /FxiOS/.test(ua) ? 'Firefox' : /OPiOS|OPT\//.test(ua) ? 'Opera' : /DuckDuckGo/.test(ua) ? 'DuckDuckGo' : 'Safari';
      const sv = ua.match(/Version\/(\d+)(?:\.(\d+))?/), ov = ua.match(/OS (\d+)_(\d+)/);
      // Safari's Version/NN is the real OS release (iOS 26 freezes the OS part of the user agent); else the OS part.
      out.version = b === 'Safari' && sv ? +(sv[1] + '.' + (sv[2] || 0)) : ov ? +(ov[1] + '.' + ov[2]) : sv ? +sv[1] : null;
      out.browser = b;
      if (inApp) { out.steps = ['Open this page in Safari: tap the menu (often ••• or the compass) and choose Open in Safari, or copy the link below and paste it into Safari.']; out.openIn = 'Safari'; }
      else { out.steps = iosSteps(b, out.version, ipad); if (b === 'Safari') out.notes.unshift(PRIVATE); }
    } else if (android) {
      const b = /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox/.test(ua) ? 'Firefox' : /EdgA/.test(ua) ? 'Edge' : /OPR/.test(ua) ? 'Opera' : 'Chrome';
      const av = ua.match(/Android (\d+(?:\.\d+)?)/);
      out.version = av ? +av[1] : null; out.browser = b;
      if (inApp) { out.steps = ['Open this page in Chrome: tap the menu (⋮) and choose Open in Chrome, or copy the link below and paste it into Chrome.']; out.openIn = 'Chrome'; }
      else out.steps = env.bip ? ['Tap Install Misty below, then Install.', 'Open Misty from your home screen.'] : androidSteps(b);
    } else {
      const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'your browser';
      const sv = ua.match(/Version\/(\d+)/);
      out.browser = b; out.version = b === 'Safari' && sv ? +sv[1] : null;
      out.steps = env.bip ? ['Click Install below, then Install.'] : desktopSteps(b, out.version);
    }
    const v = out.version ? String(out.version).replace(/\.0$/, '') : '';
    out.label = 'Detected: ' + out.platform + ' · ' + out.browser + (v && ios ? ' · iOS ' + v : v && android ? ' · Android ' + v : '') + (inApp ? ' (in-app browser)' : '');
    return out;
  }
  // Generic instructions for the 'Show other devices' tabs.
  const OTHER = {
    'iPhone or iPad': {steps: iosSteps('Safari', 26, false), notes: ['On iOS 16.4 to 18: tap Share in the toolbar, then Add to Home Screen, then Add.', 'In Chrome, Edge or Firefox on iOS: use Share, then Add to Home Screen. ' + THIRD, MENU_NOTE]},
    'Android': {steps: androidSteps('Chrome'), notes: ['Samsung Internet: tap the install icon in the address bar, or ≡ → Add page to → Home screen.', 'Firefox: ⋮ → Add to Home screen.', MENU_NOTE]},
    'Desktop': {steps: desktopSteps('Chrome'), notes: ['Edge: … → Apps → Install this site as an app.', 'Safari on macOS 14 or later: File → Add to Dock.', 'Firefox can\'t install sites as apps.', MENU_NOTE]}
  };
  // Snooze state per app ('misty.install.staff' / 'misty.install.admin'): {done, never, until}.
  const st = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const env = () => { let ds = false; try { ds = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches; } catch (e) {}
    return {touch: navigator.maxTouchPoints || 0, standalone: navigator.standalone === true, displayStandalone: ds, referrer: document.referrer, bip: !!root.mistyInstall.bip}; };
  root.mistyInstall = {detect, OTHER, bip: null, env,
    state: k => st(k), set: (k, v) => put(k, Object.assign(st(k), v)),
    due: (k, now) => { const s = st(k); return !s.done && !s.never && !(s.until && (now || Date.now()) < s.until); },
    snooze: (k, days) => put(k, Object.assign(st(k), {until: Date.now() + days * 864e5})),
    current: () => detect(navigator.userAgent, env())};
  if (root.addEventListener) {
    root.addEventListener('beforeinstallprompt', e => { e.preventDefault(); root.mistyInstall.bip = e; if (root.mistyInstall.onchange) root.mistyInstall.onchange(); });
    root.addEventListener('appinstalled', () => { root.mistyInstall.bip = null; root.mistyInstall.installedNow = true; if (root.mistyInstall.onchange) root.mistyInstall.onchange(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);

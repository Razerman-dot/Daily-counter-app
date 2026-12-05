/**
 * Runs only on the website chosen in the settings. Watches for clicks on the
 * chosen button (e.g. "Mark as applied") and asks the background worker to
 * count them. Shows a small toast so you always know what happened.
 */
(function () {
  if (window.__dailyCounterClicks) return; // injected twice (e.g. frames) – run once
  window.__dailyCounterClicks = true;

  const { DEFAULTS, textOf, amountForText, CLICKABLE } = self.DCLib;
  let settings = { ...DEFAULTS };

  const load = () =>
    chrome.storage.local.get(Object.keys(DEFAULTS)).then((s) => {
      settings = { ...DEFAULTS, ...s };
    });
  load();
  chrome.storage.onChanged.addListener((_changes, area) => area === 'local' && load());

  // ---- Toast (in a shadow root so the website's CSS can't break it) --------
  let toastBox = null;
  let hideTimer = null;
  function toast(message, kind) {
    if (window.top !== window.self) return; // only show in the main page, not in iframes
    if (!toastBox) {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:none;';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<style>
        .t{font:600 14px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#fff;background:#4f46e5;
           padding:10px 14px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:320px;
           opacity:0;transform:translateY(8px);transition:opacity .15s,transform .15s}
        .t.show{opacity:1;transform:none}.t.error{background:#e11d48}.t.busy{background:#334155}.t.undo{background:#475569}
      </style><div class="t" role="status" aria-live="polite"></div>`;
      (document.body || document.documentElement).appendChild(host);
      toastBox = shadow.querySelector('.t');
    }
    toastBox.textContent = message;
    toastBox.className = `t show ${kind || ''}`;
    clearTimeout(hideTimer);
    if (kind !== 'busy') hideTimer = setTimeout(() => (toastBox.className = 't'), kind === 'error' ? 6000 : 3500);
  }

  // ---- Click handling --------------------------------------------------------
  const DOUBLE_CLICK_MS = 2500;
  let last = { el: null, amount: 0, at: 0 };

  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted) return; // only real clicks by you, never scripts on the page
      const el = event.target instanceof Element ? event.target.closest(CLICKABLE) : null;
      if (!el) return;
      const amount = amountForText(textOf(el), settings);
      if (!amount) return;

      // A quick double-click (or a site that fires click twice) counts once.
      const now = Date.now();
      if (last.el === el && last.amount === amount && now - last.at < DOUBLE_CLICK_MS) return;
      last = { el, amount, at: now };

      if (!settings.key) {
        toast('Daily Counter: add your counting key in the extension settings.', 'error');
        return;
      }

      const slow = setTimeout(() => toast('Daily Counter is waking up… still counting', 'busy'), 2500);
      toast(amount > 0 ? 'Counting…' : 'Undoing…', 'busy');
      chrome.runtime
        .sendMessage({ type: 'count', amount })
        .then((res) => {
          clearTimeout(slow);
          if (!res?.ok) return toast(`Not counted: ${res?.error || 'unknown problem'}`, 'error');
          if (amount > 0) toast(`✓ Counted · ${res.count} today (${res.counter})`);
          else if (res.applied === false) toast(`Nothing to undo · ${res.counter} is at 0 today`, 'undo');
          else toast(`↩ Undone · ${res.count} today (${res.counter})`, 'undo');
        })
        .catch(() => {
          clearTimeout(slow);
          toast('Daily Counter extension was updated – reload this page and click again.', 'error');
        });
    },
    true // capture: we see the click even if the site stops it from bubbling
  );
})();

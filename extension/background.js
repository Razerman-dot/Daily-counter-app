/**
 * Background worker for the Daily Counter extension.
 *
 * Ways to count:
 *  - click the toolbar icon            -> +1
 *  - Alt+Shift+A (changeable)          -> +1
 *  - Alt+Shift+Z / right-click "Undo"  -> -1
 *  - optional: clicking a chosen button on a chosen website (content.js)
 */
importScripts('lib.js');
const { DEFAULTS, KEY_PATTERN, originsFor } = self.DCLib;

const SCRIPT_ID = 'daily-counter-clicks';
// Render's free plan can take ~50 s to wake up, so be patient.
const REQUEST_TIMEOUT_MS = 90_000;
// Two presses this close together are treated as one (accidental double-click).
const DOUBLE_PRESS_MS = 1200;

async function getSettings() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

async function callApi(path, init = {}) {
  const { apiBase, key } = await getSettings();
  if (!KEY_PATTERN.test(key)) return { ok: false, needsSetup: true, error: 'add your counting key in the extension settings.' };

  // Keep this worker alive while a slow (waking-up) request is in flight.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${apiBase}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error =
        res.status === 401
          ? 'the counting key was turned off or replaced. Paste the new one in the extension settings.'
          : data.error || `Daily Counter answered with error ${res.status}.`;
      return { ok: false, needsSetup: res.status === 401, error };
    }
    return { ok: true, ...data };
  } catch (err) {
    return {
      ok: false,
      error: err.name === 'AbortError' ? 'Daily Counter took too long to answer.' : 'couldn’t reach Daily Counter. Check your internet.',
    };
  } finally {
    clearTimeout(timer);
    clearInterval(keepAlive);
  }
}

const sendCount = (amount) => callApi('/api/hook/count', { method: 'POST', body: JSON.stringify({ amount: amount === -1 ? -1 : 1 }) });

// ---------------------------------------------------------------------------
// Feedback: toolbar badge + a toast on the current page
// ---------------------------------------------------------------------------

async function setBadge(text, color) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
  } catch {
    /* ignore */
  }
}
const badgeCount = (n) => setBadge(n > 999 ? '999+' : String(n), '#4f46e5');

/** Injected into the page – must not use anything from outside its own body. */
function pageToast(message, kind) {
  const ID = 'daily-counter-toast-host';
  let host = document.getElementById(ID);
  if (!host) {
    host = document.createElement('div');
    host.id = ID;
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
      .t{font:600 14px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#fff;background:#4f46e5;
         padding:10px 14px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:320px;
         opacity:0;transform:translateY(8px);transition:opacity .15s,transform .15s}
      .t.show{opacity:1;transform:none}.t.error{background:#e11d48}.t.busy{background:#334155}.t.undo{background:#475569}
    </style><div class="t" role="status" aria-live="polite"></div>`;
    (document.body || document.documentElement).appendChild(host);
  }
  const box = host.shadowRoot.querySelector('.t');
  box.textContent = message;
  box.className = `t show ${kind || ''}`;
  clearTimeout(window.__dcToastTimer);
  if (kind !== 'busy') window.__dcToastTimer = setTimeout(() => (box.className = 't'), kind === 'error' ? 6000 : 3000);
}

/** Show a toast in the given tab. Silently skipped on pages Chrome protects (chrome://, Web Store…). */
async function toastInTab(tabId, message, kind) {
  if (tabId == null || tabId < 0) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: pageToast, args: [message, kind] });
  } catch {
    /* page doesn't allow it – the badge still shows the result */
  }
}

// ---------------------------------------------------------------------------
// Counting from the icon / shortcuts / menu
// ---------------------------------------------------------------------------

let lastPress = { amount: 0, at: 0 };

async function quickCount(amount, tab) {
  const now = Date.now();
  if (lastPress.amount === amount && now - lastPress.at < DOUBLE_PRESS_MS) return;
  lastPress = { amount, at: now };

  const { key } = await getSettings();
  if (!KEY_PATTERN.test(key)) {
    chrome.runtime.openOptionsPage();
    return;
  }

  const tabId = tab?.id;
  await setBadge('…', '#334155');
  const slow = setTimeout(() => toastInTab(tabId, 'Daily Counter is waking up… still counting', 'busy'), 2500);
  await toastInTab(tabId, amount > 0 ? 'Counting…' : 'Undoing…', 'busy');

  const res = await sendCount(amount);
  clearTimeout(slow);

  if (!res.ok) {
    await setBadge('!', '#e11d48');
    await toastInTab(tabId, `Not counted: ${res.error}`, 'error');
    if (res.needsSetup) chrome.runtime.openOptionsPage();
    return;
  }
  await badgeCount(res.count);
  if (amount > 0) await toastInTab(tabId, `✓ Counted · ${res.count} today (${res.counter})`);
  else if (res.applied === false) await toastInTab(tabId, `Nothing to undo · ${res.counter} is at 0 today`, 'undo');
  else await toastInTab(tabId, `↩ Undone · ${res.count} today (${res.counter})`, 'undo');
}

chrome.action.onClicked.addListener((tab) => quickCount(1, tab));

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'count-plus-one') quickCount(1, tab);
  else if (command === 'undo-one') quickCount(-1, tab);
});

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'undo', title: 'Undo last count (−1)', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'today', title: 'Show today’s count', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'shortcuts', title: 'Change keyboard shortcuts', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'settings', title: 'Settings', contexts: ['action'] });
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'undo') return quickCount(-1, tab);
  if (info.menuItemId === 'settings') return chrome.runtime.openOptionsPage();
  if (info.menuItemId === 'shortcuts') return chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  if (info.menuItemId === 'today') {
    const res = await callApi('/api/hook/status');
    if (res.ok) {
      await badgeCount(res.count);
      await toastInTab(tab?.id, `${res.counter}: ${res.count} today`);
    } else {
      await toastInTab(tab?.id, `Couldn’t check: ${res.error}`, 'error');
    }
  }
});

// ---------------------------------------------------------------------------
// Optional: count a button on a chosen website (content.js)
// ---------------------------------------------------------------------------

async function syncContentScript() {
  const { site } = await getSettings();
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  if (!site) return;
  const origins = originsFor(site);
  if (!(await chrome.permissions.contains({ origins }))) return;
  await chrome.scripting.registerContentScripts([
    { id: SCRIPT_ID, matches: origins, js: ['lib.js', 'content.js'], runAt: 'document_idle', allFrames: true },
  ]);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'count') {
    sendCount(msg.amount).then(async (res) => {
      if (res.ok) await badgeCount(res.count);
      sendResponse(res);
    });
    return true; // answer asynchronously
  }
  if (msg?.type === 'sync') {
    syncContentScript().then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: err.message })
    );
    return true;
  }
  if (msg?.type === 'refreshBadge') {
    callApi('/api/hook/status').then(async (res) => {
      if (res.ok) await badgeCount(res.count);
      sendResponse(res);
    });
    return true;
  }
  return false;
});

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(({ reason }) => {
  createMenus();
  syncContentScript().catch(() => {});
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => {
  createMenus();
  syncContentScript().catch(() => {});
});
// If you remove a site's access in chrome://extensions, stop watching it.
chrome.permissions.onRemoved.addListener(() => syncContentScript().catch(() => {}));

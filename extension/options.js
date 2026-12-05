/** Settings page: save the key / website / button text, and test the connection. */
const { DEFAULTS, KEY_PATTERN, normalizeSite, originsFor, normalizeApiBase } = self.DCLib;

const $ = (id) => document.getElementById(id);
const fields = ['key', 'apiBase', 'site', 'countText', 'undoText'];
let saved = { ...DEFAULTS };

function setStatus(text, kind) {
  $('status').textContent = text;
  $('status').className = kind || '';
}

async function load() {
  saved = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  for (const f of fields) $(f).value = saved[f] || '';
  $('matchContains').checked = !!saved.matchContains;
}

/** Read and check the form. Returns { values } or { error, field }. */
function readForm() {
  const key = $('key').value.trim();
  if (!KEY_PATTERN.test(key)) return { error: 'That doesn’t look like a counting key. It starts with “dck_”.', field: 'key' };
  const apiBase = normalizeApiBase($('apiBase').value || DEFAULTS.apiBase);
  if (!apiBase) return { error: 'The app address must be an https:// address.', field: 'apiBase' };
  // The website part is optional: empty means "only the icon and shortcuts".
  const siteRaw = $('site').value.trim();
  const site = siteRaw ? normalizeSite(siteRaw) : '';
  if (siteRaw && !site) return { error: 'Enter the website’s address, e.g. jobs.example.com', field: 'site' };
  const countText = $('countText').value.trim();
  if (site && !countText) return { error: 'Enter the text of the website button that should add +1.', field: 'countText' };
  return {
    values: { key, apiBase, site, countText, undoText: $('undoText').value.trim(), matchContains: $('matchContains').checked },
  };
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { values, error, field } = readForm();
  if (error) {
    setStatus(error, 'err');
    $(field).focus();
    return;
  }

  // Ask Chrome for access to the website / a custom app address, if needed.
  // This must happen straight from the click, before anything else is awaited.
  const origins = values.site ? [...originsFor(values.site)] : [];
  if (values.apiBase !== DEFAULTS.apiBase) origins.push(`${values.apiBase}/*`);
  if (origins.length) {
    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins });
    } catch (err) {
      setStatus(`Chrome refused: ${err.message}`, 'err');
      return;
    }
    if (!granted) {
      setStatus(`Not saved: Chrome needs your permission for ${values.site || values.apiBase}.`, 'err');
      return;
    }
  }

  // Stop watching the previous website if it changed.
  if (saved.site && saved.site !== values.site) {
    await chrome.permissions.remove({ origins: originsFor(saved.site) }).catch(() => {});
  }

  await chrome.storage.local.set(values);
  saved = { ...saved, ...values };
  for (const f of fields) $(f).value = values[f];
  const sync = await chrome.runtime.sendMessage({ type: 'sync' });
  if (!sync?.ok) {
    setStatus(`Saved, but couldn’t start watching the site: ${sync?.error || 'unknown error'}`, 'err');
    return;
  }
  chrome.runtime.sendMessage({ type: 'refreshBadge' }).catch(() => {});
  setStatus(
    values.site
      ? `Saved ✓ Click the icon or press ${$('plusKey').textContent} to count. Reload your ${values.site} tab for the website button to work.`
      : `Saved ✓ Click the Daily Counter icon or press ${$('plusKey').textContent} to count +1.`,
    'ok'
  );
});

// Show the real shortcuts (you may have changed them) and link to change them.
chrome.commands.getAll((commands) => {
  for (const c of commands) {
    const label = c.shortcut || 'not set';
    if (c.name === 'count-plus-one') $('plusKey').textContent = label;
    if (c.name === 'undo-one') $('undoKey').textContent = label;
  }
});
$('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

$('test').addEventListener('click', async () => {
  const key = $('key').value.trim();
  const apiBase = normalizeApiBase($('apiBase').value || DEFAULTS.apiBase);
  if (!KEY_PATTERN.test(key)) return setStatus('Paste your counting key first (it starts with “dck_”).', 'err');
  if (!apiBase) return setStatus('The app address must be an https:// address.', 'err');

  $('test').disabled = true;
  setStatus('Checking… (can take up to a minute if Daily Counter is waking up)');
  try {
    const res = await fetch(`${apiBase}/api/hook/status`, { headers: { Authorization: `Bearer ${key}` } });
    const data = await res.json().catch(() => ({}));
    if (res.ok) setStatus(`Connected ✓ “${data.counter}” is at ${data.count} today. Testing didn’t change it.`, 'ok');
    else if (res.status === 401) setStatus('This key isn’t valid any more. Create a new one in Daily Counter → Counters.', 'err');
    else setStatus(data.error || `Daily Counter answered with error ${res.status}.`, 'err');
  } catch {
    setStatus('Couldn’t reach Daily Counter. Check your internet and the app address.', 'err');
  } finally {
    $('test').disabled = false;
  }
});

$('toggleKey').addEventListener('click', () => {
  const show = $('key').type === 'password';
  $('key').type = show ? 'text' : 'password';
  $('toggleKey').textContent = show ? 'Hide' : 'Show';
  $('toggleKey').setAttribute('aria-pressed', String(show));
});

load();

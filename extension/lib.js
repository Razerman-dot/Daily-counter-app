/**
 * Shared helpers for the Daily Counter extension (used by the settings page,
 * the background worker and the content script). Plain script, no imports.
 */
(function (root) {
  const DEFAULTS = {
    apiBase: 'https://daily-counter-app.vercel.app',
    key: '',
    site: '',
    countText: '',
    undoText: '',
    matchContains: false,
  };

  const KEY_PATTERN = /^dck_[A-Za-z0-9_-]{32}$/;

  /** Collapse whitespace and ignore case, so "  Mark   as Applied " === "mark as applied". */
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  /**
   * "https://www.Jobs.example.com/path?x" -> "jobs.example.com". Returns '' if
   * it isn't a plausible host name. "www." is dropped so every subdomain matches.
   */
  function normalizeSite(input) {
    let s = String(input || '').trim().toLowerCase();
    s = s.replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^\*\./, '');
    s = s.replace(/^www\./, '');
    if (s === 'localhost') return s;
    return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(s) ? s : '';
  }

  /** Chrome match patterns for a site and all its subdomains (http and https). */
  function originsFor(site) {
    return site === 'localhost' ? ['*://localhost/*'] : [`*://*.${site}/*`];
  }

  /** "https://x.vercel.app/" -> "https://x.vercel.app", or '' if invalid. */
  function normalizeApiBase(input) {
    try {
      const u = new URL(String(input || '').trim());
      if (u.protocol !== 'https:' && u.hostname !== 'localhost') return '';
      return u.origin;
    } catch {
      return '';
    }
  }

  /** The text a person sees on a clickable element. */
  function textOf(el) {
    return norm(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '');
  }

  /**
   * What should a click on an element with this text do?
   * Returns 1 (count), -1 (undo) or 0 (nothing).
   */
  function amountForText(text, settings) {
    const t = norm(text);
    if (!t) return 0;
    const contains = !!settings.matchContains;
    const hit = (wanted) => {
      const w = norm(wanted);
      return !!w && (t === w || (contains && t.includes(w)));
    };
    // Undo is checked first: its text is usually the longer, more specific one.
    if (hit(settings.undoText)) return -1;
    if (hit(settings.countText)) return 1;
    return 0;
  }

  /** Elements people click that can carry a button label. */
  const CLICKABLE =
    'button, a, summary, label, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="checkbox"], [role="switch"], [role="option"], input[type="button"], input[type="submit"], input[type="checkbox"]';

  root.DCLib = { DEFAULTS, KEY_PATTERN, norm, normalizeSite, originsFor, normalizeApiBase, textOf, amountForText, CLICKABLE };
})(typeof self !== 'undefined' ? self : globalThis);

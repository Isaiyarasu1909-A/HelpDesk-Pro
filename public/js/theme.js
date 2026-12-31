/* HelpDesk Pro – Theme Manager (loaded in <head> to prevent light/dark flash) */
(function () {
  'use strict';

  const STORAGE_KEY = 'hd_theme';

  function readStored() {
    try {
      const val = window.localStorage.getItem(STORAGE_KEY);
      return val === 'dark' || val === 'light' ? val : 'light';
    } catch {
      return 'light';
    }
  }

  function apply(theme) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', normalized);
    return normalized;
  }

  function set(theme) {
    const normalized = apply(theme);
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
    window.dispatchEvent(new CustomEvent('hd-theme-change', { detail: { theme: normalized } }));
    return normalized;
  }

  function get() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function toggle() {
    return set(get() === 'dark' ? 'light' : 'dark');
  }

  apply(readStored());

  window.HDTheme = { get, set, toggle, apply };
})();

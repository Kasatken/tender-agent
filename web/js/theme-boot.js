(() => {
  let saved = null;
  try {
    saved = localStorage.getItem('theme');
  } catch {
    saved = null;
  }
  const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
  const theme = saved ?? (prefersLight ? 'light' : 'dark');
  document.documentElement.dataset.theme = theme;
})();

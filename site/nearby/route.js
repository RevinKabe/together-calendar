// Keep pre-existing recovery and invitation links on the original app.
if (window.top !== window.self) throw new Error('Open Together directly.');
// Set the palette before first paint, even before the calendar database opens.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'auto';
  try { choice = localStorage.getItem('together-appearance') || 'auto'; } catch {}
  function apply(value) {
    choice = ['light','dark'].includes(value) ? value : 'auto';
    const dark = choice === 'auto' ? (window.TogetherAndroid?.systemDark() ?? system.matches) : choice === 'dark';
    document.documentElement.dataset.appearance = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#11131f' : '#f5f6fc';
    for (const button of document.querySelectorAll('[data-theme]')) {
      button.setAttribute('aria-pressed',String(button.dataset.theme === choice));
    }
    window.TogetherAndroid?.appearance(dark);
  }
  apply(choice);
  system.addEventListener('change',() => apply(choice));
  window.addEventListener('storage',e => { if (e.key === 'together-appearance') apply(e.newValue); });
  document.addEventListener('DOMContentLoaded',() => {
    apply(choice);
    for (const button of document.querySelectorAll('[data-theme]')) button.onclick = () => {
      apply(button.dataset.theme);
      try { localStorage.setItem('together-appearance',choice); } catch {}
    };
  });
})();
const fragment = new URLSearchParams(location.hash.slice(1));
const query = new URLSearchParams(location.search);
if (['access_token','invite','error_description','refresh_token','type','code'].some(k => fragment.has(k) || query.has(k))) {
  location.replace('./legacy.html' + location.search + location.hash);
}

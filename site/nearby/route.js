// Keep pre-existing recovery and invitation links on the original app.
if (window.top !== window.self) throw new Error('Open Together directly.');
const fragment = new URLSearchParams(location.hash.slice(1));
const query = new URLSearchParams(location.search);
if (['access_token','invite','error_description','refresh_token','type','code'].some(k => fragment.has(k) || query.has(k))) {
  location.replace('./legacy.html' + location.search + location.hash);
}

// GoatCounter event adapter. Add the official counter script in index.html after creating a GoatCounter site:
// <script data-goatcounter="https://YOUR-CODE.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
// Without a configured counter, tracking is a no-op and the app makes no analytics requests.

const goatScript = typeof document !== 'undefined'
  ? document.querySelector('script[data-goatcounter]')
  : null;
const ready = goatScript ? new Promise((resolve) => {
  if (window.goatcounter && typeof window.goatcounter.count === 'function') resolve();
  else goatScript.addEventListener('load', resolve, { once: true });
}) : null;

export function trackEvent(name) {
  if (!ready || !/^[a-z][a-z0-9_]*$/.test(name)) return;
  ready.then(() => {
    const api = window.goatcounter;
    if (api && typeof api.count === 'function') {
      api.count({ path: name, title: name, event: true, no_session: true });
    }
  });
}

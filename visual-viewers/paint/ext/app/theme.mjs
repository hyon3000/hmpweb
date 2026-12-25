// Dark and light theme for Paint's own window (checklist 242): follows the system by default, with a switch in Preferences
// (Automatic / Light / Dark). Only #dlg-paint changes, never the rest of HMP. The dark CSS is made from Paint's style sheets
// (theme-core.mjs) and uses CSS variables.
import { store, later } from './store.mjs?v=70f6a263';
import { parseCss, darkCss } from './theme-core.mjs?v=30301fa7';

export const MODES = [['auto', 'Automatic (like the system)'], ['light', 'Light'], ['dark', 'Dark']];
export default {
  id: 'app.theme',
  name: 'Dark and light theme',
  setup(paint) {
    let style = null, built = false, mq = null;
    const dark = () => { const m = store.get('theme', 'auto'); return m === 'dark' || (m === 'auto' && !!mq?.matches); };
    async function build() {
      if (built) return; built = true;
      const sheets = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href).filter(u => /\/paint\//.test(u) && !/pt-dark/.test(u));
      const texts = await Promise.all(sheets.map(u => fetch(u).then(r => r.ok ? r.text() : '').catch(() => '')));
      const rules = texts.flatMap(t => parseCss(t));
      style ||= Object.assign(document.createElement('style'), { id: 'pt-dark-theme' });
      style.textContent = darkCss(rules).css;
      document.head.append(style);
    }
    async function apply() {
      const d = paint.app.dialog; if (!d) return;
      const on = dark();
      if (on) await build();
      d.classList.toggle('pt-dark', on);
      d.dataset.theme = on ? 'dark' : 'light';
    }
    later(() => {
      mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
      mq?.addEventListener?.('change', () => apply());
      store.on(k => { if (k === 'theme') apply(); });
      paint.on('doc', () => { if (dark() && !built) apply(); });
      apply();
    });
    // other features' style sheets are added after this one: rebuild once everything is loaded
    paint.on('close', () => { built = false; style?.remove(); });
  },
};

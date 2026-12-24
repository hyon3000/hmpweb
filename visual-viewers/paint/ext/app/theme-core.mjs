// Dark and light theme of Paint's window (checklist 242). Paint's style sheets are written with light colours; the dark theme is
// made FROM them: every rule that has colours is repeated under "#dlg-paint.pt-dark" with each colour replaced by a CSS variable
// whose dark value is worked out here (lightness turned over, hue kept). So new rules and other features' style sheets follow
// the theme without edits. This file is pure (node tests): parse, map colours, make the CSS.

/* ---------- colours ---------- */
const NAMED = { white: [255, 255, 255, 1], black: [0, 0, 0, 1], red: [255, 0, 0, 1], gray: [128, 128, 128, 1], grey: [128, 128, 128, 1] };
export function parseColor(s) {
  s = String(s).trim().toLowerCase();
  if (NAMED[s]) return NAMED[s].slice();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let x = m[1];
    if (x.length === 3 || x.length === 4) x = [...x].map(c => c + c).join('');
    if (x.length !== 6 && x.length !== 8) return null;
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), x.length === 8 ? Math.round(parseInt(x.slice(6), 16) / 2.55) / 100 : 1];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]];
  return null;
}
export const toCss = ([r, g, b, a]) => a >= 0.995 ? '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('') : `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Math.round(a * 100) / 100})`;
export function toHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hh * 60, s, l];
}
export function fromHsl([h, s, l]) {
  const f = n => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
export const luminance = ([r, g, b]) => { const c = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const isMidSaturated = ([, s, l]) => s > 0.4 && l > 0.25 && l < 0.68;

// kind: 'bg' | 'fg' | 'border'. Returns the dark colour for a light-theme colour.
export function darken(c, kind) {
  const [r, g, b, a] = c, hsl = toHsl(c), [h, s, l] = hsl;
  if (a < 0.9 && l < 0.25) return c.slice();               // dark translucent veils and shadows stay
  if (kind === 'bg' && isMidSaturated(hsl)) return c.slice(); // blue buttons, red close button: white text on them stays readable
  if (kind === 'fg' && isMidSaturated(hsl)) { const [R, G, B] = fromHsl([h, s, Math.min(0.78, l + 0.22)]); return [R, G, B, a]; } // blue links lighten
  const L = kind === 'fg' ? 0.2 + (1 - l) * 0.8 : 0.13 + (1 - l) * 0.76, S = s * (kind === 'fg' ? 0.85 : 0.55);
  const [R, G, B] = fromHsl([h, Math.min(1, S), L]);
  return [R, G, B, a];
}

/* ---------- CSS ---------- */
// A small CSS reader: [{ selector, decls: [[prop, value, important]], media?: 'text after @media' }] (comments dropped).
export function parseCss(text) {
  const out = [], src = String(text).replace(/\/\*[\s\S]*?\*\//g, '');
  const walk = (s, media) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i); if (open < 0) break;
      const head = s.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < s.length && depth) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++; }
      const body = s.slice(open + 1, j - 1);
      i = j;
      if (head.startsWith('@media') || head.startsWith('@supports')) { if (head.startsWith('@media')) walk(body, head.slice(6).trim()); continue; }
      if (head.startsWith('@')) continue;
      const decls = [];
      for (const d of splitDecls(body)) { const k = d.indexOf(':'); if (k < 0) continue; let v = d.slice(k + 1).trim(), imp = false; if (/!\s*important\s*$/i.test(v)) { imp = true; v = v.replace(/!\s*important\s*$/i, '').trim(); } decls.push([d.slice(0, k).trim().toLowerCase(), v, imp]); }
      out.push({ selector: head, decls, ...(media ? { media } : {}) });
    }
  };
  walk(src, '');
  return out;
}
function splitDecls(body) { const out = []; let cur = '', depth = 0, q = ''; for (const ch of body) { if (q) { cur += ch; if (ch === q) q = ''; continue; } if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; } if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ';' && !depth) { out.push(cur); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur); return out; }

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b/g;
const kindOf = p => /^(color|fill|stroke|caret-color|accent-color|text-decoration-color)$/.test(p) ? 'fg' : /^(border|outline)/.test(p) ? 'border' : /^background/.test(p) ? 'bg' : null;

// The dark theme's CSS for the given rules: { css, vars } where vars is the palette (name -> colour).
export function darkCss(rules, { scope = '#dlg-paint', cls = 'pt-dark' } = {}) {
  const palette = new Map(), vars = [];
  const nameFor = (kind, c) => { const dark = toCss(darken(c, kind)), key = dark; if (!palette.has(key)) { palette.set(key, '--pt-d' + palette.size); vars.push([palette.get(key), dark]); } return `var(${palette.get(key)})`; };
  const blocks = [];
  for (const r of rules) {
    if (!r.selector.includes(scope)) continue;
    const satBg = r.decls.some(([p, v]) => kindOf(p) === 'bg' && (v.match(COLOR_RE) || []).some(t => { const c = parseColor(t); return c && c[3] > 0.5 && isMidSaturated(toHsl(c)); }));
    const out = [];
    for (const [p, v, imp] of r.decls) {
      const kind = kindOf(p); if (!kind || /url\(/.test(v) || !COLOR_RE.test(v)) { COLOR_RE.lastIndex = 0; continue; }
      COLOR_RE.lastIndex = 0;
      let changed = false;
      const nv = v.replace(COLOR_RE, t => {
        const c = parseColor(t); if (!c) return t;
        if (kind === 'fg' && satBg && luminance(c) > 0.6) return t; // white text on a coloured button stays white
        changed = true; return nameFor(kind, c);
      });
      if (changed) out.push(`${p}:${nv}${imp ? '!important' : ''}`);
    }
    if (!out.length) continue;
    const sel = r.selector.split(',').map(s => s.trim().split(scope).join(scope + '.' + cls)).join(',');
    const rule = `${sel}{${out.join(';')}}`;
    blocks.push(r.media ? `@media ${r.media}{${rule}}` : rule);
  }
  const root = `${scope}.${cls}{color-scheme:dark;${vars.map(([n, v]) => `${n}:${v}`).join(';')}}`;
  const scroll = `${scope}.${cls},${scope}.${cls} *{scrollbar-color:#5b6475 #1f242d}`; // scroll bars follow the theme too
  return { css: root + '\n' + scroll + '\n' + blocks.join('\n'), vars: Object.fromEntries(vars) };
}

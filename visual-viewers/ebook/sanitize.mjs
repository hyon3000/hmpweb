// MIT License. Copyright (c) HMP Web contributors.
// ONE sanitizer for every book format that is shown as HTML (EPUB chapters, MOBI/AZW3 sections, FB2 sections).
// It never lets a book run code or reach the network: scripts, frames, objects, forms, event handlers, javascript: links and every remote
// resource are removed; local pictures / styles / fonts are swapped for blob: URLs made by the caller. Works on a parsed Document.
const DROP = new Set(['script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'param', 'form', 'input', 'button', 'textarea', 'select', 'option', 'meta', 'base', 'title', 'audio', 'video', 'source', 'track', 'canvas', 'template', 'portal', 'dialog', 'marquee']);
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)/gi;
const CSS_IMPORT = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)|"([^"]*)"|'([^']*)')[^;]*;?/gi;
const isRemote = v => /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(v) && !/^\s*(?:data|blob|hmp(?:flow|img|fp|pos)):/i.test(v);
export const isExternalLink = v => /^\s*(?:https?:|mailto:)/i.test(v);
const replaceAsync = async (s, re, fn) => { const jobs = []; s.replace(re, (...m) => { jobs.push(fn(m)); return ''; }); const out = await Promise.all(jobs); let i = 0; return s.replace(re, () => out[i++]); };

// css: stylesheet text. base: path of the file that contains it. ctx: {resUrl(href,base), cssText(href,base)}. depth limits @import chains.
export async function cleanCss(css, base, ctx, depth = 0) {
  css = String(css).replace(/\/\*[\s\S]*?\*\//g, '');
  css = await replaceAsync(css, CSS_IMPORT, async m => {
    const ref = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').trim();
    if (!ref || isRemote(ref) || depth >= 3) return '';
    const t = await ctx.cssText(ref, base).catch(() => null);
    return t ? await cleanCss(t, ctx.pathOf ? ctx.pathOf(ref, base) : base, ctx, depth + 1) : '';
  });
  css = await replaceAsync(css, CSS_URL, async m => {
    const ref = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!ref) return 'none';
    if (/^data:/i.test(ref)) return /^data:(image|font|application\/(x-font|font|vnd\.ms-fontobject))/i.test(ref) ? m[0] : 'none';
    if (isRemote(ref)) return 'none';
    const u = await ctx.resUrl(ref, base).catch(() => null);
    return u ? 'url("' + u + '")' : 'none';
  });
  return css.replace(/expression\s*\(|-moz-binding\s*:|behavior\s*:|javascript\s*:/gi, 'x-blocked(');
}

// Returns {body, css}: body is the sanitized <body> element (still inside doc), css the cleaned stylesheet text in document order.
export async function buildChapter(doc, ctx) {
  const base = ctx.path, cssParts = [], jobs = [];
  const root = doc.body || doc.documentElement;
  // stylesheets and style elements, in order, from the whole document (head too)
  const sheets = [...doc.querySelectorAll('link[href], style')];
  const order = [];
  for (const e of sheets) {
    if (e.localName === 'style') { const t = e.textContent; order.push(cleanCss(t, base, ctx)); }
    else if (/\bstylesheet\b/i.test(e.getAttribute('rel') || '') && !isRemote(e.getAttribute('href'))) order.push(ctx.cssText(e.getAttribute('href'), base).then(t => t ? cleanCss(t, ctx.pathOf ? ctx.pathOf(e.getAttribute('href'), base) : base, ctx) : '').catch(() => ''));
  }
  for (const e of [...root.querySelectorAll('*')]) {
    const tag = e.localName.toLowerCase();
    if (DROP.has(tag) || (tag === 'link') || tag === 'style' || (e.namespaceURI && /svg/.test(e.namespaceURI) && tag === 'script')) { e.remove(); continue; }
    for (const at of [...e.attributes]) {
      const n = at.name.toLowerCase();
      if (n.startsWith('on') || n === 'srcdoc' || n === 'formaction' || n === 'ping' || n === 'integrity' || n === 'crossorigin') e.removeAttribute(at.name);
    }
    const style = e.getAttribute('style');
    if (style) jobs.push(cleanCss('x{' + style + '}', base, ctx).then(t => { const m = /^x\{([\s\S]*)\}$/.exec(t); e.setAttribute('style', m ? m[1] : ''); }));
    const refAttr = tag === 'img' || tag === 'input' ? 'src' : (tag === 'image' ? (e.hasAttribute('href') ? 'href' : 'xlink:href') : null);
    if (refAttr) {
      const v = e.getAttribute(refAttr) ?? '';
      if (/^data:image\//i.test(v)) { /* inline picture: fine */ }
      else if (!v || isRemote(v)) { e.removeAttribute(refAttr); if (tag === 'img' && !e.getAttribute('alt')) e.setAttribute('alt', 'Picture not available'); }
      else jobs.push(ctx.resUrl(v, base).then(u => { if (u) e.setAttribute(refAttr, u); else e.removeAttribute(refAttr); }).catch(() => e.removeAttribute(refAttr)));
      e.removeAttribute('srcset'); e.removeAttribute('loading');
    }
    if (tag === 'img' && ctx.imgAttr) ctx.imgAttr(e, jobs); // formats with their own image reference (MOBI recindex / kindle:embed)
    if (tag === 'a' || tag === 'area') {
      const v = e.getAttribute('href') ?? e.getAttribute('xlink:href');
      if (v != null) {
        e.removeAttribute('href'); e.removeAttribute('xlink:href'); e.removeAttribute('target');
        const link = ctx.linkFor ? ctx.linkFor(v, base) : null;
        if (link?.ext) { e.setAttribute('href', '#'); e.setAttribute('data-hmp-ext', link.ext); }
        else if (link) { e.setAttribute('href', '#'); e.setAttribute('data-hmp-ch', String(link.ch)); if (link.frag) e.setAttribute('data-hmp-frag', link.frag); }
        else if (v.startsWith('#')) { e.setAttribute('href', '#'); e.setAttribute('data-hmp-frag', v.slice(1)); e.setAttribute('data-hmp-ch', 'self'); }
        else if (isExternalLink(v)) { e.setAttribute('href', '#'); e.setAttribute('data-hmp-ext', v.trim()); }
      }
    }
  }
  await Promise.all(jobs);
  for (const p of await Promise.all(order)) if (p) cssParts.push(p);
  return { body: root, css: cssParts.join('\n') };
}

// Where a link target (path#fragment) is: used by every format with a spine of files.
export const splitHref = h => { const i = String(h).indexOf('#'); return i < 0 ? [h, ''] : [h.slice(0, i), h.slice(i + 1)]; };

// Same removals as buildChapter, for the detached copy used by whole-book search (so the text of both copies agrees).
export function stripForSearch(root) { for (const e of [...root.querySelectorAll('*')]) if (DROP.has(e.localName.toLowerCase()) || e.localName === 'link' || e.localName === 'style') e.remove(); }

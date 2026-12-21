// Extra "where did the user click" adapters for binary HWP editing (used by doc-rebuild-edit.mjs). The normal page view (Document
// view, pages drawn as SVG pictures) is handled there. This file covers the other places where HWP text is shown:
//  - the Quick section view (plain paragraphs "12. text", also the only text view for files over 8 MB),
//  - the saved first-page preview and any other picture-only view: the click silently switches to the Document view, waits for
//    the page, and finds the same spot there (so the first click is never wasted).
// Returns the same hint shape as the other adapters ({text, off, ratio, u, forced?}). Nothing here grows with the file.
export function makeHwpViews({ container, norm, cssOf, unionRect, byKey, items, fromHwp, toast }) {
  const sectionNo = () => Number(container.querySelector('input[aria-label="HWP section number"]')?.value) || 1;

  // The colour behind the text (this view follows the page theme, it can be dark): the box must cover the old words exactly.
  const backdrop = el => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba?\(0, 0, 0, 0\)|transparent/.test(b)) return b; } return '#fff'; };

  // Quick section view: one <p> per paragraph, text "<number>. <text>". office-region/hwp-region.mjs numbers paragraphs exactly like
  // the rebuild reader (body + table-cell paragraphs; header/footer/text-box ones are skipped), so number n is id "<section-1>:<n-1>".
  function fromRegion(h) {
    const t = h.node?.parentElement || h.target;
    let p = t?.closest?.('p');
    if (!p || !container.contains(p) || p.closest('[data-page]') || p.closest('.hmp-rb')) {
      p = null; // a click between paragraphs: the nearest one in the same text view
      if (h.y != null) { let bd = 1e9; for (const q of container.querySelectorAll('p')) { if (q.closest('[data-page]') || !/^\d+\. /.test(q.textContent)) continue; const r = q.getBoundingClientRect(), d = h.y < r.top ? r.top - h.y : h.y > r.bottom ? h.y - r.bottom : 0; if (d < bd && d < 80) { bd = d; p = q; } } }
    }
    if (!p) return null;
    const m = /^(\d+)\. /.exec(p.textContent); const tn = p.firstChild;
    if (!m || !tn || tn.nodeType !== 3) return null;
    const text = p.textContent.slice(m[0].length);
    const rng = document.createRange(); rng.setStart(tn, m[0].length); rng.setEnd(tn, tn.length);
    const rect = unionRect(rng), c = cssOf(p), multi = rect.height > c.fs * 1.9;
    let off = 0; if (h.node === tn) off = Math.max(0, Math.min(text.length, (h.nodeOff ?? 0) - m[0].length));
    const kids = [...p.parentElement.children].filter(e => e.tagName === 'P'), idx = kids.indexOf(p) + 1;
    const id = (sectionNo() - 1) + ':' + (Number(m[1]) - 1), forced = byKey.has('0:' + id) && norm(items[byKey.get('0:' + id)].para.text) === norm(text) ? items[byKey.get('0:' + id)] : null;
    return { forced, text, off, ratio: 0, u: { host: p, hostSel: `p:nth-of-type(${idx})`, root: container, rect: multi ? { ...rect, width: p.getBoundingClientRect().width - (rect.left - p.getBoundingClientRect().left) } : rect, ...c, multi, bg: backdrop(p) } };
  }

  // Picture-only views (saved preview): go to the Document view and map the click to the same relative spot.
  let switching = null;
  async function viaDocumentView(h) {
    let rx = 0.5, ry = 0.1;
    const f = h.frame;
    if (f) { const pg = f.doc.elementsFromPoint(f.x, f.y).find(e => e.matches?.('.page')); if (pg) { const r = pg.getBoundingClientRect(); rx = (f.x - r.left) / Math.max(1, r.width); ry = (f.y - r.top) / Math.max(1, r.height); } }
    else if (h.x == null) return null;
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Document view');
    if (!btn) return null;
    const hasPage = () => container.querySelector('[data-page] img');
    if (hasPage() && !f) return null; // already in the page view: the click simply missed the text
    if (!hasPage()) {
      toast?.('Opening the full page view so you can edit…');
      if (!switching) switching = (async () => {
        const end = Date.now() + 15000; let clicked = false;
        while (Date.now() < end && !hasPage()) { if (!clicked && !btn.disabled) { btn.click(); clicked = true; } await new Promise(r => setTimeout(r, 200)); }
        await new Promise(r => setTimeout(r, 300));
      })().finally(() => { switching = null; });
      await switching;
    }
    const img = hasPage(); if (!img) return null;
    const ir = img.getBoundingClientRect();
    return fromHwp({ ratio: 0, x: ir.left + rx * ir.width, y: ir.top + ry * ir.height, target: img });
  }

  return {
    async locate(h) { return fromRegion(h) || await viaDocumentView(h); },
  };
}

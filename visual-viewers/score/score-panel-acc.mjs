// The "more accidentals" button group of the score editor toolbar (double / triple signs and quarter tones). MIT.
import { QA_INFO, accGlyph } from './score-accidentals.mjs?v=220';
import { GL, cp } from './score-glyphs.mjs?v=220';
const SHOWN = [-6, -4, -3, -1, 1, 3, 4, 6];
export function mountAccPalette(host, getEd, run) {
  const btns = new Map();
  for (const q of SHOWN) {
    const b = document.createElement('button'), info = QA_INFO[q];
    b.type = 'button'; b.textContent = cp(accGlyph(q, GL)); b.style.cssText = "font-family:Bravura,serif;font-size:17px;line-height:1;min-width:26px;padding:1px 4px";
    b.title = info.name + ' (keys + - step through sharp and flat signs, * and / move by quarter tones)'; b.setAttribute('aria-label', info.name);
    b.onclick = () => run(() => getEd().setAccidentalQ(q)); host.append(b); btns.set(q, b);
  }
  return { refresh() { const ed = getEd(), cur = ed ? ed.input.qa : null; for (const [q, b] of btns) b.classList.toggle('on', cur === q); } };
}

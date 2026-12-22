// The "more accidentals" button group of the score editor toolbar (double / triple signs and quarter tones). MIT.
import { QA_INFO } from './score-accidentals.mjs?v=d8381332';
import { ACC_ICON } from './score-acc-icons.mjs?v=f6fa52b1';
const SHOWN = [-6, -4, -3, -1, 1, 3, 4, 6];
export function mountAccPalette(host, getEd, run) {
  const btns = new Map();
  for (const q of SHOWN) {
    const b = document.createElement('button'), info = QA_INFO[q];
    b.type = 'button'; b.style.cssText = 'min-width:26px;padding:1px 4px';
    const ic = ACC_ICON[q], i = document.createElement('span'); // image, so a missing music font never shows an empty box
    i.style.cssText = `display:inline-block;vertical-align:middle;height:18px;width:${Math.round(18 * ic[1])}px;background:currentColor;-webkit-mask:url("${ic[0]}") center/contain no-repeat;mask:url("${ic[0]}") center/contain no-repeat`; b.append(i);
    b.title = info.name + ' (keys + - step through sharp and flat signs, * and / move by quarter tones)'; b.setAttribute('aria-label', info.name);
    b.onclick = () => run(() => getEd().setAccidentalQ(q)); host.append(b); btns.set(q, b);
  }
  return { refresh() { const ed = getEd(), cur = ed ? ed.input.qa : null; for (const [q, b] of btns) b.classList.toggle('on', cur === q); } };
}

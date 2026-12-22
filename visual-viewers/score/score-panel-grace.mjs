// 'Grace' palette of the score editor panel (editor only). Buttons, entry mode and keys for grace notes. MIT.
import { GRACE_KINDS } from './score-editor-grace.mjs?v=ba422cff';
const SHORT = { acc: 'Acciaccatura', app: 'Appoggiatura', after: 'After-grace' };
export function gracePalette(X) {
  const { p, ed, run, say, needSel, btn } = X, E = () => ed();
  const mode = document.createElement('div'); mode.className = 'se-dim'; mode.append('Type new notes as: ');
  for (const [k, tip] of GRACE_KINDS) { const b = btn(SHORT[k], () => run(() => { const g = E().toggleGraceMode(k); say(g ? SHORT[g] + ' entry on: the notes you enter become grace notes, placed before the note at the cursor' + (g === 'after' ? ' (after-grace: after the note before the cursor)' : '') + '. Press the button again to stop.' : 'Grace entry off.'); }), tip + '. Keys: Alt+G acciaccatura, Alt+Shift+G appoggiatura, Ctrl+Shift+G after-grace.'); b.dataset.grace = k; mode.append(b); }
  p.append(mode);
  p.append(btn('Make grace notes', () => { if (needSel()) run(() => { const n = E().toggleGraceSel('acc'); say(n + ' note(s) changed. Grace notes take no time in the bar.'); }); }, 'Turn the selected notes into grace notes (or back into normal notes). Ctrl+G'),
    btn('Set to appoggiatura', () => { if (needSel()) run(() => E().convertGrace('app')); }, 'Selected notes become unslashed grace notes'),
    btn('Set to slashed', () => { if (needSel()) run(() => E().convertGrace('acc')); }, 'Selected notes become slashed grace notes'),
    btn('Set to after-grace', () => { if (needSel()) run(() => E().convertGrace('after')); }, 'Selected notes become grace notes played after the note before them'),
    btn('Slur on', () => { if (needSel()) run(() => E().setGraceSlur(true)); }, 'Draw a slur from the selected grace group to its main note'),
    btn('Slur off', () => { if (needSel()) run(() => E().setGraceSlur(false)); }, 'No slur for the selected grace group'),
    btn('Slur: automatic', () => { if (needSel()) run(() => E().setGraceSlur(null)); }, 'Slur on for appoggiaturas, off for slashed grace notes'));
  const up = () => { for (const b of mode.querySelectorAll('button')) b.classList.toggle('on', E()?.input.grace === b.dataset.grace); };
  up(); return up;
}
// key handling: returns true when the key was a grace shortcut
export function graceKey(e, ed, run, say) {
  const k = e.key.toLowerCase(); if (k !== 'g') return false;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && !e.shiftKey && !e.altKey) { run(() => { try { const n = ed.toggleGraceSel('acc'); say(n + ' note(s) changed. Grace notes take no time in the bar.'); } catch (x) { say(x.message); } }); return true; }
  const kind = ctrl && e.shiftKey ? 'after' : e.altKey ? (e.shiftKey ? 'app' : 'acc') : null; if (!kind) return false;
  run(() => { const g = ed.toggleGraceMode(kind); say(g ? SHORT[g] + ' entry on. Enter notes to add grace notes before the note at the cursor. Same key again to stop.' : 'Grace entry off.'); }); return true;
}

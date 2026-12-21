// Ornament editing for ScoreEditor (mixin installed by score-editor.mjs). Editor only. One undo step per call. MIT.
const hasDur = e => e && (e.k === 'n' || e.k === 'c');
// marks that exclude each other on one note (a trill is either plain or with an accidental ...)
export const ORN_EXCL = [['trill', 'trill-flat', 'trill-sharp', 'trill-nat'], ['mord', 'mord-inv', 'prall'], ['turn', 'turn-inv', 'turn-slash'], ['trem1', 'trem2', 'trem3', 'trem4', 'trem5', 'trem-z'], ['arp', 'arp-up', 'arp-down', 'nonarp'], ['fer', 'fer-short', 'fer-long', 'fer-below'], ['breath', 'caesura'], ['fall', 'doit', 'scoop', 'plop', 'slide-up', 'slide-down'], ['upbow', 'downbow'], ['open', 'stopped']];
export function installOrnEdit(C) {
  const P = C.prototype;
  // switch ornament `id` on for the selected notes (off when every selected note already has it); related marks are replaced
  P.toggleOrn = function (id) {
    const notes = this.selected().map(r => this.eventAt(r)).filter(hasDur); if (!notes.length) return false;
    const off = notes.every(e => e.ar && e.ar.includes(id)), group = ORN_EXCL.find(g => g.includes(id)) || [id];
    return this._forSel(e => { if (!hasDur(e)) return; let ar = (e.ar || []).filter(a => !group.includes(a)); if (!off) ar.push(id); if (ar.length) e.ar = ar; else delete e.ar; });
  };
}

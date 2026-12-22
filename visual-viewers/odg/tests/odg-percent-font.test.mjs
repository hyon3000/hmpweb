// A child's percent font size is a share of the size it inherits (parent style or enclosing span), not of the 18 pt default.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/odg/tests/odg-percent-font.test.mjs
import assert from 'node:assert/strict';
import {assignText} from '../odg-style.mjs';
const a=assignText({'fo:font-size':'20pt'},{'fo:font-size':'50%'});assert.equal(a['fo:font-size'],(20*96/72*.5).toFixed(3)+'px');
const b=assignText({'fo:font-size':'200%'},{'fo:font-size':'50%'});assert.equal(b['fo:font-size'],'100%');
const c=assignText({},{'fo:font-size':'50%'});assert.equal(c['fo:font-size'],'50%');
const d=assignText({'fo:font-size':'12pt','fo:color':'#f00'},{'fo:font-weight':'bold'});assert.equal(d['fo:font-size'],'12pt');assert.equal(d['fo:color'],'#f00');
console.log('PASS odg-percent-font');

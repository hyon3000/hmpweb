const assert = require('node:assert/strict');
const fs = require('node:fs');
const { pageSource } = require('./tools/page-source.cjs');
const vm = require('node:vm');
const page = process.argv[2] || 'index_dev.html', html = pageSource(page);   // the released page by default
const start = html.indexOf('const playbackCurveButtons = new Map();');
const end = html.indexOf("document.addEventListener('DOMContentLoaded'", start);
assert(start >= 0 && end > start);
class Field {
  constructor(type) { this.type=type; this.value=''; this.validity={badInput:false}; this.events={}; this.style={}; }
  get valueAsNumber() { return this.value.trim() === '' ? NaN : Number(this.value); }
  addEventListener(type, fn) { (this.events[type] ||= []).push(fn); }
  dispatchEvent(e) { for (const fn of this.events[e.type] || []) fn(e); }
  setAttribute() {}
  after(f) { this.companion=f; }
}
const speed=new Field('number'), pitch=new Field('number');
const curves={speed:[{x:0,y:150}],pitch:[{x:0,y:4}]};
let applied;
const ctx={Map,Set,Number,Math,Event,document:{activeElement:speed,createElement:()=>new Field('number')},
  $:id=>id==='speed'?speed:pitch,
  clearPlaybackCurve:id=>{delete curves[id]}, appliedPlaybackCurves:new Map(),
  playbackScalar:()=>100, player:{signedSpeed:1}};   // the page's global player (forward playback)
vm.createContext(ctx);
vm.runInContext(html.slice(start,end),ctx);
vm.runInContext("installPlaybackNumber('speed', $('speed'), 'Speed')",ctx);
speed.onchange=()=>{applied=Number(speed.value)/100};
for (const text of ['2','20','200']) {
  speed.value=text; speed.dispatchEvent(new Event('input'));
  assert.equal(speed.value,text);
  assert.equal(curves.speed,undefined);
  assert.equal(curves.pitch[0].y,4);
}
speed.dispatchEvent(new Event('change')); speed.onchange();
assert.equal(applied,2);
assert(/HMP Web v\d+/.test(html));
new vm.Script(fs.readFileSync('hmp-playback-graph.js','utf8'));
console.log('Numeric input regression passed (' + page + ')');

async function checkSpeedCommit() {
  const begin=html.indexOf("$('speed').onchange = e => run(");
  const end=html.indexOf("$('pitch').onchange",begin);
  const dirty=new Set(['speed']), calls=[], field={value:'100',validity:{badInput:false}};
  const player={signedSpeed:1,video:{},setSpeed:v=>calls.push(['speed',v])};
  const context={$:()=>field,run:fn=>fn(),player,playbackDirty:dirty,
    clearPlaybackCurve:()=>false,playbackCurveFile:()=>null,playbackCurves:new Map(),
    restartCurvePlayback:()=>calls.push(['restart']),hmpSetSignedSpeed:v=>calls.push(['fallback',v])};
  vm.runInNewContext(html.slice(begin,end),context);
  await field.onchange({target:field});
  assert.deepEqual(calls,[['speed',1]]);
  player.video=null; dirty.add('speed'); calls.length=0;
  await field.onchange({target:field});
  assert.deepEqual(calls,[['restart'],['fallback',1]]);
}
checkSpeedCommit().catch(error=>{console.error(error);process.exitCode=1});

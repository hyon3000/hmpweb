/* HMP app module "./visual-timeline.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./visual-timeline.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports,"__esModule",{value:true});
exports.VISUAL_SPAN=8;exports.VISUAL_LEAD=.75;exports.VISUAL_REFRESH=.20;exports.MEV_VISUAL_LEAD=12;
class VisualTimeline {
    get span(){return exports.VISUAL_SPAN;}
    constructor(){this.reset();}
    reset(){this.chunks=[];this.runs=[];this.start=Infinity;this.end=-Infinity;this.revision=(this.revision||0)+1;this.lastRequest=-Infinity;this.lastTime=null;this.key=null;this.secondsPerWindow=0;}
    observe(time,key){if(this.key!==key || (this.lastTime!==null && Math.abs(time-this.lastTime)>1 && (time<this.start-.011||time>this.end+.011))){this.reset();this.key=key;}this.lastTime=time;this.reverse=String(key).endsWith(":true");this.prune(time);return this.revision;}
    prune(time){const cutoff=Math.max(0,time-(this.reverse?15.1:.10));while(this.chunks.length&&this.chunks[0].clipEnd<=cutoff)this.chunks.shift();this.start=this.chunks.length?this.chunks[0].start:Infinity;this.end=this.chunks.length?this.chunks.at(-1).clipEnd:-Infinity;}
    request(time,playing){if(this.reverse){this.requestedSpan=this.span;const start=Math.max(0,time-15.1);return {start,end:time+1};}const covered=time>=this.start-.011&&time<this.end;const start=covered&&playing?time+exports.VISUAL_LEAD:time;this.requestedSpan=this.span;return {start,end:start+this.span-.01};}
    needs(time,playing){return !Number.isFinite(this.lastRequest)||this.requestedSpan!==this.span||playing&&time-this.lastRequest>=exports.VISUAL_REFRESH||!playing&&Math.abs(time-this.lastRequest)>=.05;}
    accept(result,time,elapsed=0){const {start,end}=result;if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return;
        if(elapsed>0)this.secondsPerWindow=this.secondsPerWindow?this.secondsPerWindow*.8+elapsed*.2:elapsed;
        if(this.reverse||start>this.end+.011||end<=this.start){this.chunks=[];}
        while(this.chunks.length&&this.chunks.at(-1).start>=start-.000001)this.chunks.pop();
        if(this.chunks.length){const tail=this.chunks.at(-1);tail.clipEnd=Math.min(tail.clipEnd,start);}
        this.chunks.push({...result,clipEnd:end});this.prune(time);
    }
    target(time,speed,duration){const wall=Math.max(exports.MEV_VISUAL_LEAD,this.secondsPerWindow*3);return Math.min(duration,time+this.span+Math.min(40,Math.max(6,wall*Math.max(.1,speed))));}
    covers(time,speed,duration){return this.start<=time+.011&&this.end>=this.target(time,speed,duration)-.00001;}
    visibleReady(time,duration){return this.start<=time+.011&&this.end>=Math.min(duration,time+this.span)-.011;}
    aheadRequest(time,speed,duration,urgent=false){const target=this.target(time,speed,duration);if(this.start<=time+.011&&this.end>=target-.00001)return null;const current=this.start<=time+.011&&this.end>=time-.00001;const firstFrame=current?Math.round(this.end*100):Math.max(0,Math.floor(time*100+1e-7));const frameCount=Math.max(1,Math.min(500,Math.ceil(duration*100-1e-7)-firstFrame));return {firstFrame,frameCount,start:firstFrame/100,end:(firstFrame+frameCount)/100};}
    *visibleRuns(time,end){const n={start:0,end:0,ch:0,key:0,track:0};for(const w of this.chunks){if(w.clipEnd<=time||w.start>=end)continue;const p=w.packedRuns;if(p){for(let i=0;i<p.length;i+=5){const a=(w.first+p[i])/100,b=Math.min(w.clipEnd,(w.first+p[i+1])/100);if(b<=time||a>=end||b<=a)continue;n.start=a;n.end=b;n.ch=p[i+2];n.key=p[i+3];n.track=p[i+4];yield n;}}else for(const r of w.runs||[]){const b=Math.min(r.end,w.clipEnd);if(b>time&&r.start<end&&b>r.start){n.start=r.start;n.end=b;n.ch=r.ch;n.key=r.key;n.track=r.track;yield n;}}}}
    countAt(time){for(let i=this.chunks.length-1;i>=0;i--){const w=this.chunks[i];if(time>=w.start-.000001&&time<w.clipEnd+.000001){if(!w.counts?.length)return w.count;const j=Math.max(0,Math.min(w.counts.length-1,Math.floor((time-w.start)*100+1e-7)));return w.counts[j];}}return undefined;}
}
exports.VisualTimeline=VisualTimeline;

};

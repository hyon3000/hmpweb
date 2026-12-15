/* Convert a two-finger distance ratio to the existing wheel zoom law.
   Pointer capture and cancellation prevent simultaneous one-finger drag. */
(function(g){'use strict';
function attach(el, sensitivity=.002){
 const controller=new AbortController(),opts={signal:controller.signal,capture:true},points=new Map();let pinching=false,last=0;
 const stop=e=>{e.preventDefault();e.stopImmediatePropagation();};
 const distance=()=>{const [a,b]=points.values();return Math.hypot(a.x-b.x,a.y-b.y);};
 const pos=e=>({x:e.clientX,y:e.clientY});
 el.style.touchAction='none';
 el.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch'||!e.isTrusted)return;points.set(e.pointerId,pos(e));if(points.size<2&&!pinching)return;stop(e);if(!pinching){pinching=true;for(const [id,p] of points){if(id===e.pointerId)continue;el.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:id,pointerType:'touch',clientX:p.x,clientY:p.y}));}}try{el.setPointerCapture(e.pointerId);}catch{}last=points.size===2?distance():0;},opts);
 el.addEventListener('pointermove',e=>{if(e.pointerType!=='touch'||!e.isTrusted||!points.has(e.pointerId))return;points.set(e.pointerId,pos(e));if(!pinching)return;stop(e);if(points.size!==2)return;const d=distance(),[a,b]=points.values();if(last>0&&d>0){const delta=-Math.log(d/last)/sensitivity;if(Number.isFinite(delta)&&delta!==0)el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:delta,deltaMode:0,clientX:(a.x+b.x)/2,clientY:(a.y+b.y)/2}));}last=d;},opts);
 const end=e=>{if(e.pointerType!=='touch'||!e.isTrusted||!points.has(e.pointerId))return;points.delete(e.pointerId);if(pinching)stop(e);if(!points.size)pinching=false;last=points.size===2?distance():0;};
 for(const ev of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(ev,end,opts);
 return ()=>{controller.abort();points.clear();};
}
g.HMPPinchWheel={attach};
})(globalThis);

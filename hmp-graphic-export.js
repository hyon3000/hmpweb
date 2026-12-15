/* Local graphics export. Never modifies the source file. */
(() => {
  'use strict';
  const limit = 32 * 1024 ** 2;
  function canvas(w, h) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w*h > limit || Math.max(w,h)>16384)
      throw Error('Graphics export exceeds the safe canvas limit (32 Mi pixels / 16384 px per side).');
    const c = document.createElement('canvas'); c.width=w; c.height=h; return c;
  }
  function snapshot(values) {
    const filter = document.getElementById('video-gamma-filter').cloneNode(true);
    filter.id = 'hmp-export-gamma-' + crypto.randomUUID();
    document.getElementById('video-gamma-filter').parentNode.append(filter);
    return { css: HMPVideoColor.filter(values,filter), dispose:()=>filter.remove() };
  }
  async function image(surface, values, signal) {
    const r=surface?.hmpSaveAsRaster, w=r?.width ?? surface?.naturalWidth ?? surface?.width, h=r?.height ?? surface?.naturalHeight ?? surface?.height;
    if (!surface || !w || !h) throw Error('Wait for the image to load.');
    // The viewport raster API is only guaranteed for bounded regions.
    if (r && w*h>1024**2) throw Error('Full-resolution export of tiled images above 1 Mi pixels is not yet supported.');
    const c=canvas(w,h), ctx=c.getContext('2d'), fx=snapshot(values);
    try {
      let src=surface;
      if(r){src=canvas(w,h);const p=await r.render({x:0,y:0,w,h,cols:w,rows:h},signal);src.getContext('2d').putImageData(new ImageData(p,w,h),0,0);}
      signal.throwIfAborted(); ctx.filter=fx.css;
      if(ctx.filter==='none' && fx.css!=='none') throw Error('This browser does not support the graphics export filter.');
      ctx.drawImage(src,0,0,w,h);
      const blob=await new Promise((resolve,reject)=>c.toBlob(b=>b?.size?resolve(b):reject(Error('PNG encoding failed')),'image/png'));
      signal.throwIfAborted();return blob;
    } finally {fx.dispose();c.width=c.height=1;}
  }
  function videoType(){return ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(t=>globalThis.MediaRecorder?.isTypeSupported(t));}
  async function video(file, values, sink, signal, progress=()=>{}) {
    const mime=videoType();if(!mime)throw Error('WebM recording is not supported by this browser.');
    const url=URL.createObjectURL(file), v=document.createElement('video');
    v.playsInline=true; v.preload='auto';
    // Keep the decoder attached and visible to the rendering scheduler, but off the main stage.
    Object.assign(v.style,{position:'fixed',left:'0',top:'0',width:'1px',height:'1px',opacity:'0.01',pointerEvents:'none'});document.body.append(v);
    let ac, stream, recorder, fx, c, callback, pending=0, writes=Promise.resolve(), failure=null, stopped;
    const abort=()=>{v.pause();if(recorder?.state==='recording')recorder.stop();};
    signal.addEventListener('abort',abort,{once:true});
    const check=()=>{signal.throwIfAborted();if(failure)throw failure;};
    try {
      // Create/resume within the caller's activation where possible. No speaker output.
      ac=new AudioContext();const source=ac.createMediaElementSource(v), dest=ac.createMediaStreamDestination();source.connect(dest);
      await ac.resume();check();
      await new Promise((resolve,reject)=>{const timer=setTimeout(()=>done(Error('Video decoder timed out')),30000);function done(e){clearTimeout(timer);v.removeEventListener('loadeddata',ok);v.removeEventListener('error',bad);signal.removeEventListener('abort',cancel);e?reject(e):resolve();}const ok=()=>done(),bad=()=>done(Error('Native decoder cannot open this video')),cancel=()=>done(signal.reason);v.addEventListener('loadeddata',ok,{once:true});v.addEventListener('error',bad,{once:true});signal.addEventListener('abort',cancel,{once:true});v.src=url;});check();
      if(!v.videoWidth||!Number.isFinite(v.duration)||v.duration<=0)throw Error('A finite, native-decodable video is required.');
      if(!v.requestVideoFrameCallback)throw Error('Video frame callbacks are unavailable.');
      c=canvas(v.videoWidth,v.videoHeight);const ctx=c.getContext('2d');fx=snapshot(values);ctx.filter=fx.css;
      if(ctx.filter==='none'&&fx.css!=='none')throw Error('Graphics export filter is unsupported.');
      const draw=()=>{ctx.clearRect(0,0,c.width,c.height);ctx.drawImage(v,0,0,c.width,c.height);};draw();
      stream=c.captureStream(0);const track=stream.getVideoTracks()[0];if(!track?.requestFrame)throw Error('Manual canvas capture unavailable.');
      for(const t of dest.stream.getAudioTracks())stream.addTrack(t);
      recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:Math.min(40000000,Math.max(2000000,c.width*c.height*5)),audioBitsPerSecond:192000});
      stopped=new Promise(resolve=>recorder.addEventListener('stop',resolve,{once:true}));
      const fail=e=>{failure??=e;abort();};
      recorder.onerror=e=>fail(e.error||Error('Video recording failed'));
      recorder.ondataavailable=e=>{if(!e.data.size||failure||signal.aborted)return;pending+=e.data.size;if(pending>64*1024**2){fail(Error('Output disk cannot keep up with recording'));return;}writes=writes.then(()=>sink.write(e.data)).catch(fail).finally(()=>{pending-=e.data.size;});};
      const frame=()=>{if(signal.aborted||failure||v.ended)return;try{draw();track.requestFrame();progress(v.currentTime/v.duration);callback=v.requestVideoFrameCallback(frame);}catch(e){fail(e);}};
      const ended=()=>{if(recorder.state==='recording')recorder.stop();};v.addEventListener('ended',ended,{once:true});v.addEventListener('error',()=>fail(Error('Video decode failed')),{once:true});
      recorder.start(500);track.requestFrame();callback=v.requestVideoFrameCallback(frame);await v.play();await stopped;await writes;check();if(!v.ended)throw Error('Video ended unexpectedly.');progress(1);
    } finally {
      v.pause();if(callback!==undefined)v.cancelVideoFrameCallback(callback);if(recorder?.state==='recording')recorder.stop();if(stopped)await stopped;await writes;stream?.getTracks().forEach(t=>t.stop());if(ac)await ac.close().catch(()=>{});fx?.dispose();v.removeAttribute('src');v.load();v.remove();URL.revokeObjectURL(url);signal.removeEventListener('abort',abort);if(c)c.width=c.height=1;
    }
  }
  globalThis.HMPGraphicExport={image,video,videoType};
})();

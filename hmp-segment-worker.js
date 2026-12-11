/* Local FFmpeg core, bounded output, no full-file copy. */
let ff, input, info, selectedAudio, gapPolicy="strict", logs=[];
function run(method,args){logs=[];try{ff[method](...args);if(ff.ret!==0&&!(method==='ffprobe'&&ff.ret===-1&&ff.FS.analyzePath('/probe.json').exists))throw Error(method+' failed ('+ff.ret+'): '+logs.slice(-8).join('\n'));}finally{ff.reset();}}
function unlink(p){try{ff.FS.unlink(p);}catch{}}
self.onmessage=async({data:m})=>{
 try{
  if(m.op==='open'){
   if(m.core){const url=URL.createObjectURL(m.core.js),wasm=URL.createObjectURL(m.core.wasm);
    try{importScripts(url);ff=await createFFmpegCore({wasmBinary:new Uint8Array(await m.core.wasm.arrayBuffer()),mainScriptUrlOrBlob:url+'#'+btoa(JSON.stringify({wasmURL:wasm,workerURL:''}))});}finally{URL.revokeObjectURL(url);URL.revokeObjectURL(wasm);}
   }else{
    const js=new URL(m.coreURL,self.location.href).href,wasm=js.replace(/\.js$/i,'.wasm');
    importScripts(js);ff=await createFFmpegCore({mainScriptUrlOrBlob:js+'#'+btoa(JSON.stringify({wasmURL:wasm,workerURL:''}))});
   }
   ff.setLogger(({message})=>{logs.push(message);if(logs.length>100)logs.shift();});
   if(!ff.FS.filesystems.WORKERFS)throw Error('WORKERFS missing');
   const ext=(m.file.name?.match(/\.[a-z0-9]{1,12}$/i)||['.bin'])[0];
   ff.FS.mkdir('/input');ff.FS.mount(ff.FS.filesystems.WORKERFS,{blobs:[{name:'source'+ext,data:m.file}]},'/input');
   input='/input/source'+ext;
   // ffprobe writes JSON to a bounded temporary result, not a full media copy.
   run('ffprobe',['-v','error','-show_entries','format=duration:stream=index,codec_type,codec_name,channels,sample_rate,duration,width,height,avg_frame_rate','-of','json','-o','/probe.json',input]);
   info=JSON.parse(ff.FS.readFile('/probe.json',{encoding:'utf8'}));unlink('/probe.json');
   const tracks=info.streams.filter(s=>s.codec_type==='audio'),video=info.streams.find(s=>s.codec_type==='video');
   selectedAudio=m.audioStreamIndex===undefined?tracks[0]:tracks.find(s=>s.index===m.audioStreamIndex);
   if(m.audioStreamIndex!==undefined&&!selectedAudio)throw Error('Requested audio stream does not exist');
   gapPolicy=m.gapPolicy??'strict';if(!['strict','legacy-pad'].includes(gapPolicy))throw Error('Unknown gap policy');
   const audio=selectedAudio;if(!audio&&!video)throw Error('No playable stream');
   const duration=Number(audio?.duration||info.format?.duration||video?.duration);
   if(!Number.isFinite(duration)||duration<=0)throw Error('Unknown duration: indexed container required');
   self.postMessage({id:m.id,result:{duration,channels:audio?.channels||0,rate:Number(audio?.sample_rate||0),audio:!!audio,video:!!video,videoInfo:video||null,audioStreamIndex:audio?.index??null,audioTracks:tracks}});
  }else if(m.op==='decode'){
   const {start,count,rate,channels,bits=32}=m;
   if(!Number.isSafeInteger(start)||start<0||!Number.isInteger(count)||count<1||count>rate*2||!Number.isInteger(rate)||rate<8000||rate>192000||!Number.isInteger(channels)||channels<1||channels>32)throw Error('Invalid block');
   const audio=selectedAudio;if(!audio){const planes=Array.from({length:channels},()=>new Float32Array(count));self.postMessage({id:m.id,result:planes},planes.map(a=>a.buffer));return;}const source=audio.channels;
   const filters=[];
   if(source>channels){
    const terms=Array.from({length:source-channels},(_,i)=>'+0.5*c'+(i+channels)).join('');
    filters.push('pan='+channels+'c|'+Array.from({length:channels},(_,i)=>'c'+i+'=c'+i+terms).join('|'));
   }
   // resample with FFmpeg's anti-aliasing filter. Decode from a short preroll
   // to reduce filter/codec startup artifacts at page boundaries.
   const lead=Math.min(start,Math.round(rate*.25)),at=(start-lead)/rate;
   filters.push('aresample='+rate);
   if(lead)filters.push('atrim=start_sample='+lead);
   filters.push('asetpts=PTS-STARTPTS');
   // Container millisecond seek granularity can return a few samples short. Pad only within declared duration.
   const declared=Number(audio.duration||info.format?.duration),expected=Math.min(count,Math.max(0,Math.ceil(declared*rate)-start));
   if(gapPolicy==='legacy-pad'&&expected>0)filters.push('apad=whole_len='+expected);
   const path='/block.f32';unlink(path);
   try{
    run('exec',['-hide_banner','-v','error',...(at>0?['-ss',String(at)]:[]),'-i',input,'-map','0:'+audio.index,'-vn','-sn','-dn','-af',filters.join(','),'-ac',String(channels),'-ar',String(rate),'-t',String(count/rate),'-c:a','pcm_f32le','-f','f32le',path]);
    const raw=ff.FS.readFile(path),v=new DataView(raw.buffer,raw.byteOffset,raw.byteLength),n=Math.min(count,Math.floor(raw.byteLength/(4*channels)));
    if(raw.byteLength%(4*channels))throw Error('Partial decoded PCM frame');
    if(!n)throw Error('No decoded samples at requested position');
    if(gapPolicy==='strict'&&n<count&&start+count<Math.floor(declared*rate))throw Error('Short audio block before declared end; no synthetic padding');
    const padded=gapPolicy==='legacy-pad'&&expected>n&&expected-n<=Math.ceil(rate*.005)?expected:n;
    const planes=Array.from({length:channels},()=>new Float32Array(padded));
    const scale=bits===16||bits===24?2**(bits-1):0;
    for(let i=0;i<n;i++)for(let c=0;c<channels;c++){let x=v.getFloat32((i*channels+c)*4,true);x=Math.max(-1,Math.min(1,Number.isFinite(x)?x:0));if(scale)x=Math.max(-scale,Math.min(scale-1,Math.round(x*scale)))/scale;planes[c][i]=x;}
    self.postMessage({id:m.id,result:planes},planes.map(x=>x.buffer));
   }finally{unlink(path);}
  }else if(m.op==='video'){
   const {at,seconds,width,height,fps}=m;
   if(!Number.isFinite(at)||at<0||!Number.isFinite(seconds)||seconds<=0||seconds>1||!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||!Number.isInteger(fps)||fps<1||fps>30||width*height*4*Math.ceil(seconds*fps)>32*1024**2)throw Error('Video output exceeds bound');
   const path='/frames.rgba';unlink(path);
   try{
    run('exec',['-hide_banner','-v','error','-ss',String(at),'-i',input,'-map','0:v:0','-an','-sn','-dn','-vf',`fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,'-t',String(seconds),'-frames:v',String(Math.ceil(seconds*fps)),'-c:v','rawvideo','-pix_fmt','rgba','-f','rawvideo',path]);
    const raw=ff.FS.readFile(path),stride=width*height*4;if(raw.byteLength%stride)throw Error('Invalid video block');
    const bytes=raw.slice();self.postMessage({id:m.id,result:{at,width,height,fps,bytes}},[bytes.buffer]);
   }finally{unlink(path);}
  }else throw Error('Unknown command');
 }catch(e){self.postMessage({id:m.id,error:String(e?.message||e)});}
};

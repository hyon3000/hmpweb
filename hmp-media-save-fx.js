/* Bounded FFmpeg Save As filter plan. No whole-stream reverse/areverse filter. */
(function(g){'use strict';
const num=(v,lo,hi,label)=>{v=Number(v);if(!Number.isFinite(v)||v<lo||v>hi)throw Error('Invalid '+label);return v;};
const f=x=>String(+x.toFixed(10));
function tempo(speed){if(!(speed>0&&Number.isFinite(speed)))throw Error('Invalid tempo factor');const out=[];while(speed<.5){out.push('atempo=0.5');speed*=2;}while(speed>2){out.push('atempo=2');speed/=2;}if(Math.abs(speed-1)>1e-9)out.push('atempo='+f(speed));return out;}
function audio(s,rate,channels){
 const speed=Math.abs(num(s.speed,-5,5,'speed')),pitch=num(s.pitch??0,-48,48,'pitch'),gain=num(s.gain??1,0,100,'volume');if(!speed)throw Error('Zero playback speed has no finite export duration');
 const rate0=num(rate,1,768000,'audio sample rate'),factor=2**(pitch/12),out=[];
 if(pitch){const shifted=Math.max(1,Math.round(rate0*factor));out.push('asetrate='+shifted,'aresample='+rate0);out.push(...tempo(speed/(shifted/rate0)));}else out.push(...tempo(speed));
 const noise=num(s.noise??0,0,100,'noise reduction');if(noise)out.push('afftdn=nr='+f(noise*.36)+':tn=1');
 const points=(s.eq||[]).map(p=>({x:num(p.x,0,1,'EQ frequency'),db:num(p.db,-24,24,'EQ gain')})).sort((a,b)=>a.x-b.x);if(points.length>512)throw Error('Too many EQ points');
 if(points.some(p=>p.db!==0)){
  const value=x=>{if(x<=points[0].x)return points[0].db;for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];if(x<=b.x)return a.db+(b.db-a.db)*(x-a.x)/(b.x-a.x||1);}return points.at(-1).db;};
  // Sample the original log-frequency curve, plus every user knot. FIR interpolation is approximate.
  const freqs=[0,rate0/2,...Array.from({length:65},(_,i)=>20*1000**(i/64)),...points.map(p=>20*1000**p.x)];
  const entries=[...new Set(freqs.filter(x=>x>=0&&x<=rate0/2).map(x=>+x.toFixed(6)))].sort((a,b)=>a-b).map(x=>`entry(${f(x)},${f(value(Math.max(0,Math.min(1,Math.log(Math.max(20,x)/20)/Math.log(1000)))))})`);
  out.push("firequalizer=zero_phase=1:gain_entry='"+entries.join(';')+"'");
 }
 const chorus=num(s.chorus??0,0,100,'chorus')/100,reverb=num(s.reverb??0,0,100,'reverb')/100,balance=num(s.balance??0,-100,100,'balance')/100;
 if(chorus)out.push('chorus=1:1:18|24:'+f(.225*chorus)+'|'+f(.225*chorus)+':0.75|0.92:3|3');
 if(reverb)out.push('aecho=1:1:47|113|211|401|701|1103:'+ [.16,.13,.11,.09,.07,.045].map(x=>f(x*reverb)).join('|'));
 if(s.compressor){const db=num(s.threshold??-24,-60,0,'compressor threshold'),ratio=num(s.ratio??4,1,20,'compressor ratio');out.push('acompressor=threshold='+f(10**(db/20))+':ratio='+f(ratio)+':attack=3:release=200:knee=3.9810717:detection=peak');}
 if(balance){if(channels>2)throw Error('Stereo balance cannot be exported on a multichannel source without an explicit downmix');out.push('aformat=channel_layouts=stereo','pan=stereo|c0='+f(1-Math.max(0,balance))+'*c0|c1='+f(1+Math.min(0,balance))+'*c1');}
 if(gain!==1)out.push('volume='+f(gain));
 return out;
}
function video(s){
 const speed=Math.abs(num(s.speed,-5,5,'speed'));if(!speed)throw Error('Zero playback speed has no finite export duration');const c=s.color||{},b=num(c.brightness??100,0,200,'brightness')/100,k=num(c.contrast??100,0,200,'contrast')/100,sat=num(c.saturation??100,0,200,'saturation')/100,h=num(c.hue??0,-180,180,'hue')*Math.PI/180,gamma=num(c.gamma??1,.2,3,'gamma'),out=[];
 const lut=e=>'lutrgb=r='+e+':g='+e+':b='+e;
 const matrix=m=>'colorchannelmixer='+['rr','rg','rb','gr','gg','gb','br','bg','bb'].map((key,i)=>key+'='+f(m[i])).join(':');
 if(b!==1||k!==1||sat!==1||h!==0||gamma!==1){out.push('format=gbrp');if(b!==1)out.push(lut('val*'+f(b)));if(k!==1)out.push(lut('(val-127.5)*'+f(k)+'+127.5'));
  if(sat!==1){const l=[.213,.715,.072];out.push(matrix(Array.from({length:9},(_,i)=>l[i%3]*(1-sat)+(Math.floor(i/3)===i%3?sat:0))));}
  if(h){const co=Math.cos(h),si=Math.sin(h),base=[.213,.715,.072,.213,.715,.072,.213,.715,.072],a=[.787,-.715,-.072,-.213,.285,-.072,-.213,-.715,.928],z=[-.213,-.715,.928,.143,.140,-.283,-.787,.715,.072];out.push(matrix(base.map((v,i)=>v+co*a[i]+si*z[i])));}
  if(gamma!==1)out.push(lut("255*pow(val/255\\,"+f(1/gamma)+')'));
 }
 const angle=num(s.rotation??0,0,360,'rotation'),sx=num(s.scaleX??100,10,400,'horizontal scale')/100,sy=num(s.scaleY??100,10,400,'vertical scale')/100;
 if(sx!==1||sy!==1)out.push('scale=round(iw*'+f(sx)+'):round(ih*'+f(sy)+')','setsar=1');
 if(angle%360){if(angle===90)out.push('transpose=clock');else if(angle===270)out.push('transpose=cclock');else if(angle===180)out.push('hflip','vflip');else {const a=f(angle*Math.PI/180);out.push('rotate='+a+':ow=rotw('+a+'):oh=roth('+a+'):c=black');}}
 if(speed!==1)out.push('settb=AVTB','setpts=PTS/'+f(speed));out.push('pad=ceil(iw/2)*2:ceil(ih/2)*2');return out;
}
// OPFS access adapter for raw fixed-width units. Audio frames are reversed as
// complete interleaved samples, video frames as complete images; bytes inside
// each unit never change. The adapter uses at most 64 KiB of scratch.
function reverseAccess(access,unit){
 const size=access.getSize();if(!Number.isSafeInteger(size)||size<0||!Number.isSafeInteger(unit)||unit<1||size%unit)throw Error('Invalid reverse media geometry');const units=size/unit,scratch=new Uint8Array(65536);
 const readExact=(dst,at)=>{const n=access.read(dst,{at});if(n!==dst.length)throw Error('Short reverse stage read');};
 return {getSize:()=>size,read(dst,{at}){if(!Number.isSafeInteger(at)||at<0)throw Error('Invalid reverse media offset');let n=Math.min(dst.length,Math.max(0,size-at)),done=0;while(done<n){const pos=at+done,index=Math.floor(pos/unit),off=pos%unit;
   if(!off&&unit<=scratch.length&&n-done>=unit){const count=Math.min(Math.floor((n-done)/unit),Math.floor(scratch.length/unit)),bytes=count*unit;readExact(scratch.subarray(0,bytes),(units-index-count)*unit);for(let i=0;i<count;i++)dst.set(scratch.subarray((count-i-1)*unit,(count-i)*unit),done+i*unit);done+=bytes;}
   else {const k=Math.min(n-done,unit-off);readExact(dst.subarray(done,done+k),(units-index-1)*unit+off);done+=k;}
  }return done;},write(){throw Error('Read-only reverse media')},truncate(){throw Error('Read-only reverse media')}};
}
g.HMPMediaSaveFx={audio,video,tempo,reverseAccess};
})(globalThis);

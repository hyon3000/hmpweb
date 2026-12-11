// Partial entity decoder. Supports modern model-space LINE only; no block references.
// The rest of the drawing must never be represented as fully rendered.
const NAME='AcDb:AcDbObjects';
class Bits{
 constructor(b,bit){this.b=b;this.bit=bit;}
 n(k){let v=0;for(let i=0;i<k;i++){if(this.bit>=this.b.length*8)throw Error('Truncated entity');v=v*2+((this.b[Math.floor(this.bit/8)]>>(7-this.bit%8))&1);this.bit++;}return v;}
 skip(k){if(!Number.isSafeInteger(k)||k<0||this.bit+k>this.b.length*8)throw Error('Invalid entity extent');this.bit+=k;}
 byte(){return this.n(8);}
 raw(n){let v=0;for(let i=0;i<n;i++)v+=this.byte()*256**i;return v;}
 bs(){const a=this.n(2);return a===0?this.raw(2):a===1?this.byte():a===2?0:256;}
 bl(){const a=this.n(2);if(a===3)throw Error('Invalid BL');return a===0?this.raw(4):a===1?this.byte():0;}
 rd(){const b=new Uint8Array(8);for(let i=0;i<8;i++)b[i]=this.byte();return new DataView(b.buffer).getFloat64(0,true);}
 bd(){const a=this.n(2);if(a===3)throw Error('Invalid BD');return a===0?this.rd():a===1?1:0;}
 dd(base){const a=this.n(2);if(a===0)return base;if(a===3)return this.rd();const b=new Uint8Array(8),d=new DataView(b.buffer);d.setFloat64(0,base,true);if(a===2){b[4]=this.byte();b[5]=this.byte();}for(let i=0;i<4;i++)b[i]=this.byte();return d.getFloat64(0,true);}
 handle(){const c=this.byte();this.skip((c&15)*8);}
}
export function entityData(reader,h){
 if(h.recordBytes>1024*1024||!['AC1024','AC1027','AC1032'].includes(reader.version))return null;
 const r=new Bits(reader.read(NAME,h.offset,h.recordBytes),h.dataBit);
 r.handle();for(let n=r.bs();n;n=r.bs()){r.handle();r.skip(n*8);}
 // Proxy graphics have version-dependent structures. Do not guess if present.
 if(r.n(1))return null;
 const mode=r.n(2);r.bl();r.n(1);if(reader.version!=='AC1024')r.n(1);
 const color=r.bs(),flag=color>>8;
 if((flag&0x80)&&!(flag&0x40))r.bl();
 if(flag&0x20)r.bl();
 if((flag&0x41)===0x41||(flag&0x42)===0x42)return null;
 r.bd();r.n(2);r.n(2);r.n(2);r.byte();r.n(3);
 const hidden=r.bs();r.byte();
 if(mode!==2||(hidden&1))return null;
 return r;
}
export function decodeLine(reader,h){
 if(h.type!==19)return null;const r=entityData(reader,h);if(!r)return null;
 const zzero=r.n(1),x=r.rd(),x2=r.dd(x),y=r.rd(),y2=r.dd(y),z=zzero?0:r.rd(),z2=zzero?0:r.dd(z);
 const thickness=r.n(1)?0:r.bd();const ext=r.n(1)?[0,0,1]:[r.bd(),r.bd(),r.bd()];
 if(thickness!==0||!ext.every(Number.isFinite))return null;
 const p=[[x,y,z],[x2,y2,z2]];if(!p.flat().every(Number.isFinite))throw Error('Invalid line coordinate');
 return p;
}

// Other fixed geometry entities. Curves are sampled polylines, not exact B-reps.
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const n=Math.hypot(...a);if(!Number.isFinite(n)||n===0)throw Error('Invalid extrusion');return a.map(x=>x/n);};
const valid=p=>p.every(q=>q.every(Number.isFinite));
const equal=(a,b)=>a.every((x,i)=>x===b[i]);
export function decodePrimitive(reader,h){
 if(h.type===19){const p=decodeLine(reader,h);return p?[p]:null;}
 if(![17,18,28].includes(h.type))return null;
 const r=entityData(reader,h);if(!r)return null;
 if(h.type===28){
  const noFlag=r.n(1),z0=r.n(1),a=[r.rd(),r.rd(),z0?0:r.rd()],b=a.map(x=>r.dd(x)),c=b.map(x=>r.dd(x)),d=c.map(x=>r.dd(x));
  if(!noFlag)r.bs();if(!valid([a,b,c,d]))throw Error('Invalid 3DFACE coordinates');
  return equal(c,d)?[[a,b,c]]:[[a,b,c],[a,c,d]];
 }
 const center=[r.bd(),r.bd(),r.bd()],radius=r.bd(),thick=r.n(1)?0:r.bd(),n=unit(r.n(1)?[0,0,1]:[r.bd(),r.bd(),r.bd()]);
 if(!Number.isFinite(radius)||radius<=0||thick!==0)return null;
 let start=h.type===17?r.bd():0,end=h.type===17?r.bd():2*Math.PI;
 if(!Number.isFinite(start)||!Number.isFinite(end))return null;
 const raw=end-start;let sweep=h.type===18?2*Math.PI:((raw%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
 if(h.type===17&&sweep<1e-12){if(Math.abs(raw)<1e-12)return null;sweep=2*Math.PI;}
 const ax=unit(cross(Math.abs(n[0])<1/64&&Math.abs(n[1])<1/64?[0,1,0]:[0,0,1],n)),ay=cross(n,ax);
 const c=[0,1,2].map(k=>center[0]*ax[k]+center[1]*ay[k]+center[2]*n[k]),out=[],steps=Math.max(4,Math.ceil(sweep/(Math.PI/64)));let prev;
 for(let j=0;j<=steps;j++){const t=start+sweep*j/steps,p=c.map((x,k)=>x+radius*(ax[k]*Math.cos(t)+ay[k]*Math.sin(t)));if(prev)out.push([prev,p]);prev=p;}
 return out.every(valid)?out:null;
}

// Autodesk Binary DXF group-value reader, bounded read-ahead, R10/R12 and R13+.
export const sentinel='AutoCAD Binary DXF\r\n\x1a\x00';
export async function binaryInfo(file){
 const b=new Uint8Array(await file.slice(0,65536).arrayBuffer()),s=new TextDecoder('windows-1252').decode(b);
 if(!s.startsWith(sentinel))return null;
 if(b.length<24||b[22]!==0)throw Error('Invalid binary DXF first group');
 return {legacy:b[23]!==0,ver:/\$ACADVER\x00[\s\S]{0,4}(AC\d{4})/.exec(s)?.[1],cp:/\$DWGCODEPAGE\x00[\s\S]{0,4}ANSI_(\d+)/.exec(s)?.[1]};
}
const range=(c,a,b)=>c>=a&&c<=b;
export function groupType(c){
 if(range(c,310,319)||c===1004)return 'chunk';
 if(range(c,10,59)||range(c,110,149)||range(c,210,239)||range(c,460,469)||range(c,1010,1059))return 'f64';
 if(range(c,160,169))return 'i64';
 if(range(c,90,99)||range(c,420,429)||range(c,440,459)||c===1071)return 'i32';
 if(range(c,60,79)||range(c,170,179)||range(c,270,289)||range(c,370,389)||range(c,400,409)||range(c,1060,1070))return 'i16';
 if(range(c,290,299))return 'bool';
 if(range(c,0,9)||range(c,100,102)||c===105||range(c,300,309)||range(c,320,369)||range(c,390,399)||range(c,410,419)||range(c,430,439)||range(c,470,481)||c===999||range(c,1000,1003)||c===1005)return 'str';
 throw Error('Unknown binary DXF group code '+c);
}
export async function* binaryPairs(file,encoding,info){
 const decoder=new TextDecoder(encoding),chunk=256*1024;
 let offset=22,buf=new Uint8Array(),i=0;
 async function ensure(n){if(buf.length-i>=n)return true;
  const tail=buf.subarray(i),next=new Uint8Array(await file.slice(offset,Math.min(file.size,offset+Math.max(chunk,n))).arrayBuffer());
  offset+=next.length;buf=new Uint8Array(tail.length+next.length);buf.set(tail);buf.set(next,tail.length);i=0;return buf.length>=n;}
 async function need(n){if(!await ensure(n))throw Error('Truncated binary DXF at byte '+(offset-buf.length+i));}
 for(;;){
  if(!await ensure(1))break;
  let c;if(info.legacy){c=buf[i++];if(c===255){await need(2);c=buf[i]+256*buf[i+1];i+=2;}}else{await need(2);c=buf[i]+256*buf[i+1];i+=2;}
  const t=groupType(c);let v;
  if(t==='str'){
   let end=buf.indexOf(0,i);while(end<0){const len=buf.length-i;if(len>=8*1024*1024)throw Error('Binary DXF string exceeds record budget');await need(len+1);end=buf.indexOf(0,i);}
   v=decoder.decode(buf.subarray(i,end));i=end+1;if(/[\r\n]/.test(v))throw Error('Embedded newline in binary DXF string cannot be represented in ASCII parser');
  }else if(t==='chunk'){await need(1);const len=buf[i++];await need(len);v=Array.from(buf.subarray(i,i+len),x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();i+=len;}
  else{const n=t==='bool'?1:t==='i16'?2:t==='i32'?4:8;await need(n);const d=new DataView(buf.buffer,buf.byteOffset+i,n);v=t==='bool'?d.getUint8(0):t==='i16'?d.getInt16(0,true):t==='i32'?d.getInt32(0,true):t==='i64'?d.getBigInt64(0,true):d.getFloat64(0,true);i+=n;if(t==='f64'&&!Number.isFinite(v))throw Error('Non-finite DXF float');if(t==='bool'&&v!==0&&v!==1)throw Error('Invalid DXF boolean');}
  yield [c,String(v)];
 }
}

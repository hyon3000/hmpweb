// Use fromCharCode in chunks: TextDecoder normalizes isolated surrogates and BOM.
function fromUnits(a){let s='';for(let p=0;p<a.length;p+=4096)s+=String.fromCharCode(...a.subarray(p,p+4096));return s}
export function jsHwpText(b){const a=new Uint16Array(b.length>>1);let n=0;for(let i=0;i+1<b.length;i+=2){const c=b[i]|b[i+1]<<8;if(c>=32)a[n++]=c;else if(c===9){a[n++]=9;i+=14;}else if(c===10||c===13)a[n++]=10;else if(c===24)a[n++]=45;else if(c===30||c===31)a[n++]=32;else if((c>=1&&c<=8)||c===11||c===12||(c>=14&&c<=23))i+=14;}return fromUnits(a.subarray(0,n))}

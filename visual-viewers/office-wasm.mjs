// HMP static Office adapter, no local server or network document upload.
const engineBase = new URL('./vendor/office-wasm/', import.meta.url);
const pdfBase = new URL('./vendor/pdfjs/build/', import.meta.url);
const version = 'v0.2.0';
// Explicit small-document compatibility limit; large inputs use region engines.
export const OFFICE_LAYOUT_LIMIT=8*1024*1024;
let boot, chain = Promise.resolve();
const groups = [
  ['writer_pdf_Export','doc docx docm dot dotx odt ott rtf txt wps wpd html htm fodt'],
  ['calc_pdf_Export','xls xlsx xlsm xlsb xlt xltx ods ots csv tsv fods'],
  ['impress_pdf_Export','ppt pptx pptm pps ppsx odp otp fodp'],
  ['draw_pdf_Export','odg otg fodg vsd vsdx pub']
];
export function rangeFilter(ext, start, end) {
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end<start||end-start>10)
    throw new RangeError('잘못된 PDF 페이지 구간 (최대 11페이지)');
  const filter=groups.find(([,extensions])=>extensions.split(' ').includes(ext))?.[0];
  if(!filter)throw new Error('지원하지 않는 문서 형식: '+ext);
  return 'pdf:'+filter+':'+JSON.stringify({PageRange:{type:'string',value:`${start}-${end}`}});
}
async function prepare() {
  if(!isSecureContext||!navigator.serviceWorker)throw new Error('Office 문서를 열려면 HTTPS 주소와 Service Worker가 필요합니다. 최신 Chrome, Edge 또는 Firefox에서 https 주소로 접속해 주세요. / Opening Office documents needs HTTPS and Service Workers; please use a recent Chrome, Edge or Firefox.');
  if(typeof WebAssembly.Suspending!=='function'||typeof WebAssembly.promising!=='function')
    throw new Error('이 브라우저에서는 Office 문서를 열 수 없습니다. 최신 Chrome·Edge(137 이상) 또는 Firefox(153 이상)를 사용해 주세요. 다른 기능은 그대로 사용할 수 있습니다. / This browser cannot open Office documents. Please use a recent Chrome or Edge (137+) or Firefox (153+). Everything else still works.');
  if(typeof DecompressionStream!=='function')throw new Error('gzip 스트리밍 해제를 지원하는 브라우저가 필요합니다.');
  const manifest=await fetch(new URL('assets.json',engineBase),{cache:'no-cache'});
  if(!manifest.ok)throw new Error('Office WASM 배포 파일이 설치되지 않았습니다.');
  const data=await manifest.json();
  if(data.version!==version)throw new Error('Office WASM 버전 불일치');
  const reg=await navigator.serviceWorker.register(new URL('office-assets-sw.js',engineBase),{scope:engineBase.href,updateViaCache:'none'});
  // navigator.serviceWorker.ready refers to the parent scope, not this engine scope.
  const until=Date.now()+30000;
  while(!reg.active || reg.active.state!=='activated') {
    if(Date.now()>until)throw new Error('Office 정적 리소스 Service Worker 초기화 실패');
    await new Promise(r=>setTimeout(r,100));
  }
}
function ensure() {
  return boot??=(prepare().catch(e=>{boot=null;throw e;}));
}
function run(file,filter,signal) {
  const job=async()=>{
    signal.throwIfAborted();
    await ensure();signal.throwIfAborted();
    const ext=file.name.split('.').at(-1).toLowerCase();
    const name='document.'+ext; // no untrusted file paths
    if(file.size>OFFICE_LAYOUT_LIMIT)throw new Error('문서 영역 보기 필요 / Region view required');
    signal.throwIfAborted();
    const frame=document.createElement('iframe');
    frame.hidden=true;frame.title='Office WASM conversion';
    const url=new URL('engine.html',engineBase);url.searchParams.set('v',version);
    frame.src=url.href;
    const id=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      let done=false,sent=false;
      function finish(error,value){
        if(done)return;done=true;clearTimeout(timer);window.removeEventListener('message',onMessage);
        signal.removeEventListener('abort',cancel);frame.remove();
        if(error)reject(error);else resolve(value);
      }
      function cancel(){finish(signal.reason??new DOMException('Aborted','AbortError'));}
      const timer=setTimeout(()=>finish(new Error('Office WASM 변환 시간 초과')),3*60*1000);
      function onMessage(e){
        if(e.origin!==engineBase.origin||e.source!==frame.contentWindow||!e.data)return;
        const d=e.data;
        if(d.type==='lo-ready'&&!sent){
          sent=true;
          const args=['--headless','--norestore','--convert-to',filter,'--outdir','/tmp/out','/tmp/in/'+name];
          frame.contentWindow.postMessage({type:'lo-run',id,args,files:[{name,blob:file}]},engineBase.origin);
        }else if(d.type==='lo-done'&&d.id===id){
          const result=d.files?.find(f=>f.name==='document.pdf'&&f.bytes instanceof ArrayBuffer);
          if(d.code!==0||!result?.bytes.byteLength)finish(new Error('지정 페이지 PDF 변환 실패 (범위 또는 문서 형식 확인)'));
          else finish(null,result.bytes);
        }
      }
      signal.addEventListener('abort',cancel,{once:true});window.addEventListener('message',onMessage);
      if(signal.aborted){cancel();return;}
      document.body.append(frame);
    });
  };
  const task=chain.then(job,job);
  chain=task.catch(()=>{});
  return task;
}
async function inspectPdf(bytes,limit){
  const pdf=await import(new URL('pdf.mjs',pdfBase).href);
  pdf.GlobalWorkerOptions.workerSrc=new URL('pdf.worker.mjs',pdfBase).href;
  // retain output via Blob before transferring the ArrayBuffer to the PDF worker
  const blob=new Blob([bytes],{type:'application/pdf'});
  const task=pdf.getDocument({data:new Uint8Array(bytes),disableAutoFetch:true,disableStream:true,isEvalSupported:false});
  try{
    const doc=await task.promise,count=doc.numPages;
    if(!Number.isSafeInteger(count)||count<1||count>limit)
      throw new Error('PDF 변환기의 페이지 범위 계약 위반');
    return {blob,count};
  }finally{await task.destroy();}
}
export function openOfficeSession(file) {
  if(!file?.size)throw new Error('빈 문서입니다.');
  if(file.size>OFFICE_LAYOUT_LIMIT)throw new Error('문서 영역 보기 필요 / Region view required');
  const controller=new AbortController();
  const ext=file.name.split('.').at(-1).toLowerCase();
  return {
    pages:null,
    async range(start,end){
      controller.signal.throwIfAborted();
      const bytes=await run(file,rangeFilter(ext,start,end),controller.signal);
      controller.signal.throwIfAborted();
      const result=await inspectPdf(bytes,end-start+1);
      controller.signal.throwIfAborted();
      return result;
    },
    close(){controller.abort();}
  };
}

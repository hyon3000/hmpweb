import {mountOoxmlPreview} from './mount-ooxml-preview.mjs';
import {readSavedHwpPreview} from './hwp-preview.mjs';
import {imageToPdf} from './hwp-raster-pdf.mjs';
const SMALL_LIMIT=8*1024*1024,MAXPIX=4194304;
// No DOM insertion. The SVG is used in image mode, never as executable markup.
export function pageSvgSize(svg){
 if(typeof svg!=='string'||svg.length>8*1024*1024)throw new Error('Invalid page SVG');
 const d=new DOMParser().parseFromString(svg,'image/svg+xml'),r=d.documentElement;
 if(r.localName!=='svg'||r.namespaceURI!=='http://www.w3.org/2000/svg'||d.querySelector('parsererror')||d.doctype)throw new Error('Invalid page SVG');
 const parse=s=>{const m=/^([0-9]+(?:\.[0-9]+)?)(px)?$/.exec(s??'');return m?Number(m[1]):NaN};
 let w=parse(r.getAttribute('width')),h=parse(r.getAttribute('height'));
 const vb=(r.getAttribute('viewBox')??'').trim().split(/[\s,]+/).map(Number);
 if(!(w>0&&h>0)&&vb.length===4&&vb.every(Number.isFinite)){w=vb[2];h=vb[3]}
 if(![w,h].every(n=>Number.isFinite(n)&&n>0&&n<=4096)||w*h>MAXPIX)throw new Error('Page raster budget exceeded');
 return {width:Math.ceil(w),height:Math.ceil(h),widthPt:w*.75,heightPt:h*.75};
}
export async function mountHwpReader(file,container,{mountPdf,workerFactory=()=>new Worker(new URL('./rhwp-body-worker.mjs',import.meta.url),{type:'module'})}={}){
 if(!mountPdf){({mountPdfFile:mountPdf}=await import('../pdf-viewer.mjs'))}
 const root=document.createElement('section'),bar=document.createElement('div'),holder=document.createElement('div'),status=document.createElement('span');
 Object.assign(root.style,{display:'flex',flexDirection:'column',width:'100%',height:'100%',minHeight:'0',overflow:'hidden'});
 Object.assign(bar.style,{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'6px',padding:'5px'});
 Object.assign(holder.style,{flex:'1 1 0',minHeight:'0',overflow:'hidden',position:'relative'});
 status.setAttribute('role','status');
 const button=t=>{const b=document.createElement('button');b.textContent=t;return b};
 const isHwpx=/\.hwpx$/i.test(file.name),native=button('XML 본문 (실험)'),saved=button('저장 미리보기'),body=button('본문 보기'),region=button('구역별 간이 보기'),prev=button('이전 쪽'),next=button('다음 쪽'),go=button('이동'),input=document.createElement('input');
 const zoom=document.createElement('select');zoom.setAttribute('aria-label','본문 확대');for(const [v,t] of [['fit','폭 맞춤'],['1','100%'],['1.5','150%'],['2','200%'],['3','300%']]){const o=document.createElement('option');o.value=v;o.textContent=t;zoom.append(o)}zoom.hidden=true;bar.append(zoom);
 const sectionInput=document.createElement('input'),sectionLabel=document.createElement('label');sectionInput.type='number';sectionInput.min='1';sectionInput.value='1';sectionInput.style.width='64px';sectionInput.setAttribute('aria-label','HWP 구역 번호');sectionLabel.textContent='구역';
 input.type='number';input.min='1';input.value='1';input.style.width='72px';input.setAttribute('aria-label','원본 쪽 번호');
 if(isHwpx)bar.append(native);bar.append(body,region,saved,prev,input,go,next,status);bar.insertBefore(sectionLabel,prev);bar.insertBefore(sectionInput,prev);root.append(bar,holder);container.append(root);
 let vectorImage=null,vectorWidth=0;
 let closed=false,worker=null,pending=null,serial=0,cleanupPdf=null,busy=false,pages=0,page=1,mode='',previewPdf=null,previewUnavailable=false,section=1,first=1,cleanupRegion=null;
 const ac=new AbortController();
 const report=e=>{if(!closed){status.textContent='문서의 이 부분을 표시하지 못했습니다. 다른 구역이나 저장 미리보기를 이용해 주세요. / Unable to display this part.';console.debug('HWP viewer:',e)}};
 function controls(){
  zoom.hidden=mode!=='rhwp'||!vectorImage;zoom.disabled=busy;
  const ranged=mode==='hwp-region';body.disabled=busy||mode==='rhwp'||file.size>SMALL_LIMIT;native.disabled=busy||mode==='layout';region.disabled=busy||mode==='region'||ranged;saved.disabled=busy||previewUnavailable||mode==='preview';
  prev.textContent=ranged?'이전 문단':'이전 쪽';next.textContent=ranged?'다음 문단':'다음 쪽';prev.disabled=busy||(ranged?first<=1:page<=1||!pages);next.disabled=busy||(!ranged&&(page>=pages||!pages));go.disabled=input.disabled=busy||(!ranged&&!pages);input.value=String(ranged?first:page);if(ranged)input.removeAttribute('max');else input.max=String(pages||1);
  input.setAttribute('aria-label',ranged?'문단 번호':'원본 쪽 번호');sectionInput.disabled=busy||!ranged;sectionInput.hidden=!ranged;sectionLabel.hidden=!ranged;
 }
 function disposeWorker(){worker?.terminate();worker=null;const p=pending;pending=null;if(p){clearTimeout(p.timer);p.reject(new DOMException('Worker stopped','AbortError'))}}
 function request(type,args={}){
  if(closed||pending)throw new Error('HWP worker unavailable');
  if(!worker)worker=workerFactory();
  const w=worker,id=++serial;
  return new Promise((resolve,reject)=>{
   const finish=(err,value)=>{if(w!==worker||!pending)return;clearTimeout(pending.timer);pending=null;err?reject(err):resolve(value)};
   const timer=setTimeout(()=>{finish(new Error('HWP 본문 처리 시간 제한 초과'));w.terminate();if(worker===w){worker=null;pages=0;mode=''}},30000);
   pending={reject,timer};
   w.onmessage=({data:m})=>{if(m.id===id)finish(m.error?new Error(m.error):null,m)};
   w.onerror=e=>finish(new Error(e.message||'HWP WASM worker error'));
   try{w.postMessage({type,id,...args})}catch(e){finish(e)}
  });
 }
 // Do not discard existing preview until the new PDF opens successfully.
 async function show(pdf,label){
  if(closed)return;
  const stage=document.createElement('div');Object.assign(stage.style,{width:'100%',height:'100%',position:'absolute',inset:'0',visibility:'hidden'});
  holder.style.position='relative';holder.append(stage);
  let fn;try{
   fn=await mountPdf(new File([pdf],`${file.name} — ${label}.pdf`,{type:'application/pdf'}),stage);
   if(closed){fn?.();stage.remove();return}
   cleanupRegion?.();cleanupRegion=null;cleanupPdf?.();for(const el of [...holder.children])if(el!==stage)el.remove();
   cleanupPdf=()=>{fn?.();stage.remove()};stage.style.visibility='visible';
  }catch(e){fn?.();stage.remove();throw e}
 }
 function resizeVector(){if(!vectorImage)return;vectorImage.style.width=zoom.value==='fit'?'100%':`${Math.round(vectorWidth*Number(zoom.value))}px`;vectorImage.style.maxWidth=zoom.value==='fit'?`${vectorWidth}px`:'none'}
 zoom.onchange=resizeVector;
 async function showVector(svg){
  pageSvgSize(svg);const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  const stage=document.createElement('div'),img=document.createElement('img');Object.assign(stage.style,{position:'absolute',inset:'0',overflow:'auto',background:'#eee',textAlign:'center'});Object.assign(img.style,{display:'inline-block',height:'auto',background:'#fff'});img.alt='원본 문서 페이지';
  try{img.src=url;await img.decode();if(closed){URL.revokeObjectURL(url);return}cleanupRegion?.();cleanupRegion=null;cleanupPdf?.();holder.replaceChildren(stage);stage.append(img);vectorImage=img;vectorWidth=img.naturalWidth||794;resizeVector();cleanupPdf=()=>{URL.revokeObjectURL(url);stage.remove();if(vectorImage===img)vectorImage=null};}catch(e){URL.revokeObjectURL(url);throw e}
 }
 async function draw(n){
  if(!pages||!Number.isSafeInteger(n)||n<1||n>pages)throw new Error('올바른 쪽 번호를 입력하세요.');
  const result=await request('page',{page:n});if(closed)return;
  if(mode==='layout')await show(result.pdf,`${n}쪽`);else {try{await showVector(result.svg)}catch(e){console.debug('HWP vector fallback:',e);await show(await imageToPdf(new Blob([result.svg],{type:'image/svg+xml'}),pageSvgSize(result.svg)),`${n}쪽`)}}
  if(closed)return;page=n;status.textContent=mode==='layout'?`추정 ${page}/${pages}쪽 · 실제 XML 본문 기반 실험 조판 · 표/글꼴 차이 가능 · 래스터`:`원본 ${page}/${pages}쪽 · rHWP 본문 렌더링 · ${vectorImage?'SVG 벡터':'래스터 대체'} 출력`;
 }
 async function action(fn){if(closed||busy)return;busy=true;controls();try{await fn()}catch(e){report(e)}finally{busy=false;controls()}}
 async function openLayout(){
  disposeWorker();pages=0;mode='';status.textContent='문서 조판 중 / Preparing document';
  const r=await request('open-saved-layout',{file});if(closed)return;mode='layout';pages=r.pages;await draw(1);
 }
 async function openBody(){
  disposeWorker();pages=0;mode='';status.textContent='본문 준비 중 / Preparing document';
  const r=await request('open',{file});if(closed)return;pages=r.pages;mode='rhwp';await draw(1);
 }
 function displayText(r){
  if(closed)return;const stage=document.createElement('div');Object.assign(stage.style,{height:'100%',overflow:'auto',padding:'12px',whiteSpace:'pre-wrap',overflowWrap:'anywhere'});
  for(const p of r.paragraphs){const line=document.createElement('p');line.textContent=`${p.number}. ${p.text}`;stage.append(line)}
  if(!r.paragraphs.length)stage.textContent='이 구간에 표시할 문단이 없습니다. / No paragraphs in this range.';
  cleanupPdf?.();cleanupPdf=null;cleanupRegion?.();cleanupRegion=null;holder.replaceChildren(stage);section=r.section;first=r.first;sectionInput.value=String(section);mode='hwp-region';pages=0;
  status.textContent=`구역 ${section} · 문단 ${first}–${first+7} · 간이 텍스트 보기 (원본 쪽·표·그림 아님) / Text preview, not original layout`;
 }
 async function openRegion(){
  disposeWorker();pages=0;mode='';status.textContent='구역별 보기 준비 중 / Preparing section preview';
  if(isHwpx){
   const stage=document.createElement('div');Object.assign(stage.style,{height:'100%',width:'100%',minHeight:'0',position:'absolute',inset:'0',visibility:'hidden'});holder.append(stage);
   let fn;try{fn=await mountOoxmlPreview(file,stage,'hwpx',{awaitFirst:true});if(closed){fn?.();stage.remove();return}cleanupPdf?.();cleanupPdf=null;cleanupRegion?.();for(const el of [...holder.children])if(el!==stage)el.remove();cleanupRegion=()=>{fn?.();stage.remove()};stage.style.visibility='visible';mode='region';status.textContent='구역별 간이 보기 · 원본 페이지와 다를 수 있습니다. / Section preview';}catch(e){fn?.();stage.remove();throw e}
  }else{displayText(await request('open-region',{file}))}
 }
 async function openPreview(){if(!previewPdf){if(previewUnavailable)throw new Error('No saved preview');try{const p=await readSavedHwpPreview(file,ac.signal);previewPdf=await imageToPdf(p.blob)}catch(e){previewUnavailable=true;throw e}}await show(previewPdf,'저장된 첫 쪽 미리보기');disposeWorker();mode='preview';pages=0;page=1;status.textContent='저장된 첫 쪽만 표시합니다. / Saved first-page preview only.';}
 async function fallback(paths){for(const fn of paths){if(closed)return;try{await fn();return}catch(e){console.debug('HWP fallback:',e);disposeWorker();pages=0;mode=''}}
  if(!closed)status.textContent='문서 내용을 표시하지 못했습니다. 보호된 문서이거나 아직 지원하지 않는 구조일 수 있습니다. / Unable to display this document.';
 }
 native.onclick=()=>action(()=>fallback([openLayout,...(file.size<=SMALL_LIMIT?[openBody]:[]),openRegion,openPreview]));
 body.onclick=()=>action(()=>fallback([openBody,openRegion,openPreview]));
 region.onclick=()=>action(()=>fallback([openRegion,openPreview]));
 saved.onclick=()=>action(openPreview);
 async function navigate(n){if(mode==='hwp-region'){if(!Number.isSafeInteger(n)||n<1||n>Number.MAX_SAFE_INTEGER-7)throw new Error('Invalid range');displayText(await request('range',{section:Number(sectionInput.value),first:n}));}else{if(!Number.isSafeInteger(n)||n<1||n>pages){status.textContent='올바른 쪽 번호를 입력하세요. / Enter a valid page number.';return}try{await draw(n)}catch(e){console.debug('HWP page:',e);await fallback([openRegion,openPreview])}}}
 prev.onclick=()=>action(()=>navigate(mode==='hwp-region'?Math.max(1,first-8):page-1));next.onclick=()=>action(()=>navigate(mode==='hwp-region'?first+8:page+1));go.onclick=()=>{const n=Number(input.value);return action(()=>navigate(n))};sectionInput.onchange=()=>action(()=>navigate(1));
 input.onkeydown=e=>{if(e.key==='Enter')go.click()};
 busy=true;controls();
 try{
  if(file.size<=SMALL_LIMIT)try{await openPreview()}catch(e){console.debug('HWP saved preview:',e)}
  await fallback([...(file.size<=SMALL_LIMIT?[openBody]:[]),...(isHwpx?[openLayout]:[]),openRegion,openPreview]);
 }finally{busy=false;controls()}
 return ()=>{closed=true;ac.abort();disposeWorker();cleanupPdf?.();cleanupRegion?.();root.remove()};
}

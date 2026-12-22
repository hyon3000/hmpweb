import {readRichRtfRange} from './rtf-rich-region.mjs';
import {resolveMarkdownReferences} from './markdown-references.mjs?v=e615d1d8';
import {parseMarkdownWindow} from './markdown-window.mjs';
import {readTextRange,readRtfRange,detectEncoding} from './text-regions.mjs?v=ef3a1d94';
import {readIndexedTxt} from './indexed-txt.mjs?v=86e85596';
import {createBlockPool} from './parallel-blocks.mjs';
import {openOpfsPrefixStore,prefixBudget} from './zip-prefix-cache.mjs?v=6db3cd95';
import {bindDocumentStore} from './document-temp.mjs';
let file,active,queued,running=false,ready=Promise.resolve(),pool;
self.onmessage=({data:m})=>{if(m.type==='open'){file=m.file;ready=(async()=>{if(m.session)try{const store=await openOpfsPrefixStore(m.session);if(store)bindDocumentStore(file,store,await prefixBudget())}catch{}})();return}if(m.type==='cancel'){queued=null;active?.abort();return}if(m.type!=='read'||!file)return;queued=m;active?.abort();void pump()};
async function pump(){if(running)return;running=true;try{await ready;while(queued){const m=queued;queued=null;const c=new AbortController();active=c;try{const signal=c.signal;let r;if(m.kind==='rtf')r=await readRichRtfRange(file,m.first,64,{signal});else if(m.kind==='txt'&&await detectEncoding(file)==='utf-8'){pool??=createBlockPool();r=await readIndexedTxt(file,m.first,64,{signal,pool});}else r=await readTextRange(file,m.first,64,{signal,markdown:m.kind==='md'});if(m.kind==='md'){const refs=await resolveMarkdownReferences(file,r.rows,{signal});const md=parseMarkdownWindow(r.rows,refs);r.tokens=md.tokens;r.count=md.used;r.rows=[]}if(!signal.aborted)self.postMessage({id:m.id,result:r})}catch(e){if(!c.signal.aborted)self.postMessage({id:m.id,error:String(e.message??e)})}finally{active=null}}}finally{running=false}}

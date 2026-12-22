import {openZip,readZipEntry} from './fcstd-zip.mjs?v=e6a131cf';
const MAX_XML=16*1024*1024;
const children=(node,tag)=>Array.from(node?.children||[]).filter(n=>n.localName===tag);
const first=(node,tag)=>children(node,tag)[0];
const prop=(node,name)=>children(first(node,'Properties'),'Property').find(n=>n.getAttribute('name')===name);
const attr=(node,name)=>node?.getAttribute(name)??null;
const identity=()=>[1,0,0,0,0,1,0,0,0,0,1,0];
export function multiply(a,b){const c=[];for(let r=0;r<3;r++){for(let j=0;j<3;j++)c.push(a[r*4]*b[j]+a[r*4+1]*b[4+j]+a[r*4+2]*b[8+j]);c.push(a[r*4]*b[3]+a[r*4+1]*b[7]+a[r*4+2]*b[11]+a[r*4+3]);}return c;}
function placement(node){const p=first(prop(node,'Placement'),'PropertyPlacement');if(!p)return identity();const v=['Px','Py','Pz','Q0','Q1','Q2','Q3'].map(k=>{const s=attr(p,k);return s===null?NaN:Number(s)});if(!v.every(Number.isFinite))throw Error('Invalid FCStd placement');const [px,py,pz]=v,norm=Math.hypot(...v.slice(3));if(norm<1e-12)throw Error('Invalid FCStd quaternion');const [x,y,z,w]=v.slice(3).map(n=>n/norm);return [1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),px,2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),py,2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y),pz];}
function xml(bytes){const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('FCStd XML document types/entities are unsupported');const doc=new DOMParser().parseFromString(text,'application/xml');if(doc.querySelector('parsererror'))throw Error('Invalid FCStd XML');return doc;}
export function parseDocument(doc,gui,entries){
 const root=doc.documentElement;if(root.localName!=='Document')throw Error('Not a FreeCAD Document.xml');
 const types=new Map(children(first(root,'Objects'),'Object').map(o=>[attr(o,'name'),attr(o,'type')]));
 const objs=new Map();for(const o of children(first(root,'ObjectData'),'Object')){const name=attr(o,'name');if(!name||objs.has(name))throw Error('Invalid FreeCAD object name');const shape=first(prop(o,'Shape'),'Part'),file=attr(shape,'file'),visibility=attr(first(prop(o,'Visibility'),'Bool'),'value');objs.set(name,{name,node:o,type:types.get(name)||'',label:attr(first(prop(o,'Label'),'String'),'value')||name,file,visible:visibility===null?null:visibility!=='false',parent:null});}
 if(gui?.documentElement){for(const p of children(first(gui.documentElement,'ViewProviderData'),'ViewProvider')){const obj=objs.get(attr(p,'name')),v=attr(first(prop(p,'Visibility'),'Bool'),'value');if(obj&&v!==null)obj.visible=v!=='false';}}
 // No stored visibility (older FreeCAD files): like FreeCAD, an object that feeds a boolean/extrusion/chamfer feature is hidden and only its result is shown.
 const consumed=new Set(),inputs=new Set(['Base','Tool','Shapes','Source','Sources','Sections','Spine','Profile','Object','Objects']);
 for(const o of objs.values())for(const pr of children(first(o.node,'Properties'),'Property')){if(!inputs.has(attr(pr,'name')))continue;for(const l of pr.getElementsByTagName('Link')){const t=objs.get(attr(l,'value'));if(t&&t!==o)consumed.add(t);}}
 for(const o of objs.values())if(o.visible===null)o.visible=!consumed.has(o);
 // Only geometric containment groups apply their Placement. An ordinary document group does not.
 for(const o of objs.values()){if(o.type!=='App::Part'&&o.type!=='PartDesign::Body')continue;const list=first(prop(o.node,'Group'),'LinkList');for(const link of children(list,'Link')){const target=objs.get(attr(link,'value'));if(!target)continue;if(target.parent&&target.parent!==o)throw Error('Ambiguous FCStd geometric parent');target.parent=o;}}
 const parts=[],warnings=[];for(const o of objs.values()){
  if(o.visible&&/^App::Link(?:$|Element|Group)/.test(o.type))warnings.push('Unsupported link instance: '+o.label);
  if(o.visible&&/^(Mesh|Points)::/.test(o.type))warnings.push('Unsupported non-BREP geometry: '+o.label);
  if(!o.file)continue;if(!entries.has(o.file))throw Error('FCStd shape entry missing: '+o.file);
  if(!/\.(brp|brep)$/i.test(o.file)) {warnings.push('Unsupported shape entry: '+o.file);continue;}
  let parent=o.parent,matrix=identity(),visible=o.visible,covered=false;const seen=new Set([o]);
  while(parent){if(seen.has(parent)||seen.size>128)throw Error('Cyclic or excessive FCStd group nesting');seen.add(parent);matrix=multiply(placement(parent.node),matrix);visible=visible&&parent.visible;if(parent.type==='PartDesign::Body'&&parent.file&&parent.visible)covered=true;parent=parent.parent;}
  // BREP already stores the shape's own placement; only ancestor placements are added.
  const wireOnly=/^Sketcher::SketchObject/.test(o.type);
  if(wireOnly&&visible&&!covered)warnings.push('Sketch/wire-only object not included in solid preview: '+o.label);
  if(!wireOnly)parts.push({name:o.name,label:o.label,file:o.file,matrix,visible:visible&&!covered});
 }
 if(!parts.length)throw Error('No stored BREP solid shape found in this FCStd document.');
 return {parts,warnings};
}
export async function readFcstd(file,{signal}={}){
 const zip=await openZip(file,{signal}),doc=xml(await readZipEntry(zip,'Document.xml',{maxBytes:MAX_XML,signal}));
 const gui=zip.entries.has('GuiDocument.xml')?xml(await readZipEntry(zip,'GuiDocument.xml',{maxBytes:MAX_XML,signal})):null;
 return parseDocument(doc,gui,zip.entries);
}

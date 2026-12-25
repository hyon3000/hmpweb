// Helper for test-pic-edit-sheet-big.py: scan (and with "save", edit + save) the pictures of a big workbook. Prints one JSON line.
// Usage: node test-pic-edit-sheet-big.mjs <scan|save> <file> <ext>
import {openAsBlob,openSync,writeSync,closeSync} from 'node:fs';
import {saveSheetFile,readSheetPictures} from './visual-viewers/sheet-pictures.mjs?v=6f0f93f9';
import {picId} from './visual-viewers/sheet-pic-xlsx.mjs?v=039290f0';
import {odsId} from './visual-viewers/sheet-pic-ods.mjs?v=cf91b527';
const [,, mode, path, ext, outPath]=process.argv, file=Object.assign(await openAsBlob(path),{name:'big.'+ext});
const rss=()=>Math.round(process.memoryUsage().rss/1048576);
const t0=Date.now(),l=await readSheetPictures(file,ext,0),res={pictures:l.map(p=>p.from.row),scanMs:Date.now()-t0,rssAfterScan:rss()};
if(mode==='add'){   // a NEW picture on a sheet that has no drawing yet: the sheet XML must stream through; the saved file is written to outPath
 const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0));
 const fd=openSync(outPath,'w');let n=0;
 const r=await saveSheetFile({file,ext,overlay:[],pictures:[{key:'pic:1',width:40,height:40,at:{kind:'cell',sheet:0,row:2500000,col:4,dx:2,dy:2},image:{bytes:png,mime:'image/png',pxWidth:1,pxHeight:1,name:'new.png'}}],
  write:async b=>{const u=b instanceof Uint8Array?b:new Uint8Array(await b.arrayBuffer());writeSync(fd,u);n+=u.length}});
 closeSync(fd);res.saved=n;res.saveExt=r.ext;res.rssAfterSave=rss();
}
if(mode==='save'){
 const id=i=>ext==='xlsx'?picId(0,'xl/drawings/drawing1.xml',i):odsId(0,i),z={l:0,t:0,r:0,b:0};
 const parts=[];let n=0;
 const r=await saveSheetFile({file,ext,pictures:[],overlay:[],write:async b=>{n+=b.size??b.length;if(ext!=='xlsx')parts.push(b)},
  edits:{pictures:[{id:id(1),ref:{width:40,height:40,crop:z},width:80,height:80,crop:{l:.25,t:0,r:0,b:0},at:{kind:'cell',sheet:0,row:7,col:7,dx:0,dy:0}},{id:id(2),ref:{width:40,height:40,crop:z},width:40,height:40,crop:z,deleted:true}],zorder:[{page:0,id:id(0),to:'front'}]}});
 res.saved=n;res.saveExt=r.ext;res.rssAfterSave=rss();
}
console.log(JSON.stringify(res));

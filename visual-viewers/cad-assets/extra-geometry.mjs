// Bounded text parsing; reject oversized records instead of accumulating them.
export async function* lines(file,encoding='utf-8'){
 const r=file.stream().pipeThrough(new TextDecoderStream(encoding)).getReader();let tail='';
 try{for(;;){const {value,done}=await r.read();if(done)break;const a=(tail+value).split(/\r\n|\n|\r(?!$)/);tail=a.pop();for(const l of a){if(l.length>1048576)throw Error('Record exceeds 1 Mi characters');yield l;}if(tail.length>1048576)throw Error('Record exceeds 1 Mi characters');}if(tail)yield tail.replace(/\r$/,'');}finally{await r.cancel().catch(()=>{});r.releaseLock();}
}
const point=a=>{const p=a.slice(0,3).map(Number);if(p.length!==3||!p.every(Number.isFinite))throw Error('Invalid vertex');return p;};
// Bounded random-access vertex table; OPFS for larger meshes.
// Paged-out vertex pages (4096 vertices = 96 KiB each) kept for random face indices: 340 pages = 32 MiB (the old 8 pages = 0.75 MiB re-read an OPFS file for almost every face of a mesh whose faces jump around).
const PAGE_CACHE=340;
class Vertices{
 constructor(dir){this.dir=dir;this.n=0;this.chunk=new Float64Array(4096*3);this.used=0;this.cache=new Map();this.pages=[];}
 async flush(){if(!this.used)return;const b=this.chunk.slice(0,this.used*3),i=this.pages.length;if(this.dir){const h=await this.dir.getFileHandle('vertices-'+i,{create:true}),w=await h.createWritable();await w.write(b);await w.close();this.pages.push(null);}else{if(i>=128)throw Error('OPFS required for more than 524288 vertices');this.pages.push(b);}this.used=0;}
 async add(p){if(this.n>=Number.MAX_SAFE_INTEGER/24)throw Error('Vertex index limit');this.chunk.set(p,this.used++*3);this.n++;if(this.used===4096)await this.flush();}
 // Resident vertex without an await (current chunk, RAM page or cached page); null = use get().
 at(i){if(!Number.isSafeInteger(i)||i<0||i>=this.n)return null;const k=Math.floor(i/4096),j=(i%4096)*3,b=k===this.pages.length?this.chunk:(this.pages[k]||this.cache.get(k));if(b&&this.pages[k]===null){this.cache.delete(k);this.cache.set(k,b);}return b?[b[j],b[j+1],b[j+2]]:null;}
 async get(i){if(!Number.isSafeInteger(i)||i<0||i>=this.n)throw Error('Invalid mesh index');const k=Math.floor(i/4096),j=(i%4096)*3;let b=k===this.pages.length?this.chunk:this.pages[k];if(!b){b=this.cache.get(k);if(!b){b=new Float64Array(await (await (await this.dir.getFileHandle('vertices-'+k)).getFile()).arrayBuffer());if(this.cache.size>=PAGE_CACHE)this.cache.delete(this.cache.keys().next().value);this.cache.set(k,b);}else{this.cache.delete(k);this.cache.set(k,b);}}return Array.from(b.subarray(j,j+3));}
}
// Ear clipping is deliberately not replaced by a triangle fan for concave faces.
function triangulate(p){if(p.length===3)return [p];if(p.length>256)throw Error('Polygon exceeds 256 vertices');const n=[0,0,0];for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];n[0]+=(a[1]-b[1])*(a[2]+b[2]);n[1]+=(a[2]-b[2])*(a[0]+b[0]);n[2]+=(a[0]-b[0])*(a[1]+b[1]);}const k=n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs))),q=p.map(a=>a.filter((_,i)=>i!==k));const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);const area=q.reduce((s,a,i)=>s+a[0]*q[(i+1)%q.length][1]-a[1]*q[(i+1)%q.length][0],0),sign=Math.sign(area),ids=q.map((_,i)=>i),out=[];if(!sign)throw Error('Degenerate polygon');while(ids.length>3){let found=false;for(let i=0;i<ids.length;i++){const a=ids[(i+ids.length-1)%ids.length],b=ids[i],c=ids[(i+1)%ids.length];if(sign*cross(q[a],q[b],q[c])<=0)continue;if(ids.some(j=>j!==a&&j!==b&&j!==c&&[cross(q[a],q[b],q[j]),cross(q[b],q[c],q[j]),cross(q[c],q[a],q[j])].every(x=>sign*x>=0)))continue;out.push([p[a],p[b],p[c]]);ids.splice(i,1);found=true;break;}if(!found)throw Error('Non-simple or degenerate polygon');}out.push(ids.map(i=>p[i]));return out;}
export async function parseMesh(file,format,dir,emit,stop=()=>false){const v=new Vertices(dir);let skipped=0,header=false,nv=0,nf=0,faces=0;for await(const raw of lines(file)){if(stop())return skipped;const l=raw.split('#')[0].trim();if(!l)continue;const a=l.split(/\s+/);if(format==='obj'){if(a[0]==='v'){await v.add(point(a.slice(1)));}else if(a[0]==='f'||a[0]==='l'){if(a.length>257)throw Error('Mesh record exceeds vertex limit');const p=[];for(const x of a.slice(1)){const i=Number(x.split('/')[0]),k=i<0?v.n+i:i-1;p.push(v.at(k)??await v.get(k));}if(a[0]==='f'){if(p.length<3)throw Error('Invalid face');for(const t of triangulate(p))await emit(t);}else for(let i=1;i<p.length;i++)await emit([p[i-1],p[i]]);}else if(!['vt','vn','vp','o','g','s','usemtl','mtllib'].includes(a[0]))skipped++;}else{if(!header){if(a.shift()!=='OFF')throw Error('Only ASCII OFF is supported');header=true;if(!a.length)continue;}if(!nv){nv=Number(a[0]);nf=Number(a[1]);if(!Number.isSafeInteger(nv)||nv<1||!Number.isSafeInteger(nf)||nf<0)throw Error('Invalid OFF counts');continue;}if(v.n<nv){await v.add(point(a));continue;}if(faces<nf){const count=Number(a.shift());if(!Number.isInteger(count)||count<3||count>256||a.length<count)throw Error('Invalid OFF face');const p=[];for(const x of a.slice(0,count)){const k=Number(x);p.push(v.at(k)??await v.get(k));}for(const t of triangulate(p))await emit(t);faces++;}}}if(format==='off'&&(v.n!==nv||faces!==nf))throw Error('Truncated OFF');return skipped;}
// G-code (RS-274 family: printers, CNC, laser/GRBL, Klipper). Streams the file in pieces (no record-length limit).
// Words it does not draw (feeds, tools, fans, coolant, probing, macros) are ignored, never an error. Linear moves and
// arcs (as polylines) are emitted as 2-point segments; canned drill cycles (G81-G89) as drill segments.
const GC_TAU = Math.PI * 2, GC_AX = 'XYZ', GC_IJK = 'IJK', GC_PIECE = 65536;
export async function gcodeEncoding(file) {
    const b = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    if (b[0] === 255 && b[1] === 254) return 'utf-16le';
    if (b[0] === 254 && b[1] === 255) return 'utf-16be';
    let even = 0, odd = 0;
    for (let i = 0; i < b.length; i++) if (b[i] === 0) { if (i & 1) odd++; else even++; }
    return even + odd > b.length * .1 ? (odd > even ? 'utf-16le' : 'utf-16be') : 'utf-8';
}
// UFP (UltiMaker package) and other ZIP files: the largest G-code entry (e.g. /3D/model.gcode), read through its central directory only.
// want = exact entry name to use (a 3MF 'Metadata/plate_2.gcode'); without it the largest G-code entry is taken.
async function zipGcodeEntry(file, want) {
    const tailN = Math.min(file.size, 65557), tail = new DataView(await file.slice(file.size - tailN).arrayBuffer());
    let e = -1;
    for (let i = tailN - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw Error('Not a ZIP package');
    const count = tail.getUint16(e + 10, true), len = tail.getUint32(e + 12, true), off = tail.getUint32(e + 16, true);
    if (count === 0xffff || off === 0xffffffff || len > 64 * 1048576 || off + len > file.size) throw Error('Unsupported ZIP layout');
    const cd = new DataView(await file.slice(off, off + len).arrayBuffer());
    let best = null;
    for (let i = 0, k = 0; k < count && i + 46 <= len && cd.getUint32(i, true) === 0x02014b50; k++) {
        const nl = cd.getUint16(i + 28, true), name = new TextDecoder().decode(new Uint8Array(cd.buffer, i + 46, nl)).replace(/^\/+/, '');
        const ent = { name, method: cd.getUint16(i + 10, true), csz: cd.getUint32(i + 20, true), usz: cd.getUint32(i + 24, true), lh: cd.getUint32(i + 42, true) };
        if (want ? name === want : /\.(gcode|gco|gc|g|nc|ngc|tap)$/i.test(name) && (!best || ent.usz > best.usz)) best = ent;
        i += 46 + nl + cd.getUint16(i + 30, true) + cd.getUint16(i + 32, true);
    }
    if (!best) throw Error('No G-code inside this package');
    if (best.method !== 0 && best.method !== 8) throw Error('Unsupported ZIP compression');
    const h = new DataView(await file.slice(best.lh, best.lh + 30).arrayBuffer());
    const begin = best.lh + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const stream = () => { const s = file.slice(begin, begin + best.csz).stream(); return best.method === 8 ? s.pipeThrough(new DecompressionStream('deflate-raw')) : s; };
    return { stream, enc: 'utf-8', size: best.usz, name: best.name };
}
// Opens a G-code source: plain text (any encoding), gzip (.gcode.gz) or a ZIP package (UFP). Returns {stream(), enc, size, name}.
export async function gcodeSource(file, wrap, entry) {
    if (wrap === 'gzip') {
        const t = new Uint8Array(await file.slice(file.size - 4).arrayBuffer());
        return { stream: () => file.stream().pipeThrough(new DecompressionStream('gzip')), enc: 'utf-8', size: (t[0] | t[1] << 8 | t[2] << 16 | t[3] << 24) >>> 0, name: file.name };
    }
    if (wrap === 'zip') return zipGcodeEntry(file, entry);
    { const h = new Uint8Array(await file.slice(0, 4).arrayBuffer()); if (h[0] === 0x47 && h[1] === 0x43 && h[2] === 0x44 && h[3] === 0x45) return (await import('./gcode-bgcode.mjs?v=c89a5efd')).bgcodeSource(file); }   // binary G-code (.bgcode)
    return { stream: () => file.stream(), enc: await gcodeEncoding(file), size: file.size, name: file.name };
}
// Physical lines split at CR, LF or CRLF; a line longer than GC_PIECE is cut at a space (end:false = same logical line continues).
async function* gcodeRecords(stream, enc) {
    const r = stream.pipeThrough(new TextDecoderStream(enc)).getReader();
    let tail = '', bom = true;
    try {
        for (;;) {
            const { value, done } = await r.read();
            if (done) break;
            let s = tail + value; tail = '';
            if (bom && s.length) { bom = false; if (s.charCodeAt(0) === 0xfeff) s = s.slice(1); }
            const parts = s.split(/\r\n|\n|\r/);
            tail = parts.pop();
            for (const t of parts) yield { t, end: true };
            while (tail.length > GC_PIECE) {
                let cut = tail.lastIndexOf(' ', GC_PIECE);
                if (cut < 1) cut = GC_PIECE;
                yield { t: tail.slice(0, cut), end: false };
                tail = tail.slice(cut);
            }
        }
        if (tail) yield { t: tail, end: true };
    } finally { await r.cancel().catch(() => {}); r.releaseLock(); }
}
// Removes (...) and ;... comments; the state carries across pieces of one long logical line.
function gcStrip(t, cs) {
    if (!cs.p && !cs.semi && !/[();]/.test(t)) return t;
    let o = '';
    for (const ch of t) {
        if (cs.semi) break;
        if (cs.p) { if (ch === ')') cs.p = 0; continue; }
        if (ch === '(') { cs.p = 1; continue; }
        if (ch === ';') { cs.semi = true; break; }
        o += ch;
    }
    return o;
}
// emit([a, b]) per straight segment (a, b are [x, y, z] in mm). Returns 0 (no unsupported count: unknown words are ignored).
export async function parseGcode(src, emit, stop = () => false) {
    const enc = src.enc || 'utf-8';
    let p = [0, 0, 0], abs = true, arcAbs = false, unit = 1, motion = -1, pl = [0, 1, 2], cz = 0, cr = 0;
    let B = {}, home = false, setPos = false, pm = false, skip = false, ident = false, open = false, first = false, cs = null;
    const seg = async (a, b) => { if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) return; await emit([a, b]); };
    const val = (i, v) => abs ? v * unit : p[i] + v * unit;
    async function commit() {
        const b = B; B = {};
        if (home) { home = false; let any = false; for (let i = 0; i < 3; i++) if (b[GC_AX[i]] !== undefined) { p[i] = 0; any = true; } if (!any) p = [0, 0, 0]; return; }
        if (setPos) { setPos = false; for (let i = 0; i < 3; i++) if (b[GC_AX[i]] !== undefined) p[i] = b[GC_AX[i]] * unit; return; }
        const q = p.slice(); let any = false;
        for (let i = 0; i < 3; i++) if (b[GC_AX[i]] !== undefined) { q[i] = val(i, b[GC_AX[i]]); any = true; }
        if (motion === 0 || motion === 1) { if (any) { await seg(p, q); p = q; } return; }
        if (motion === 2 || motion === 3) {
            if (!any && b.I === undefined && b.J === undefined && b.K === undefined && b.R === undefined) return;
            const [u, v, w] = pl; let c;
            if (b[GC_IJK[u]] !== undefined || b[GC_IJK[v]] !== undefined) {
                const o = i => b[GC_IJK[i]] === undefined ? 0 : b[GC_IJK[i]] * unit;
                c = [arcAbs ? o(u) : p[u] + o(u), arcAbs ? o(v) : p[v] + o(v)];
            } else if (b.R !== undefined) {
                const dx = q[u] - p[u], dy = q[v] - p[v], L = Math.hypot(dx, dy);
                if (L < 1e-12) return;
                const h = Math.sqrt(Math.max(0, (b.R * unit) ** 2 - (L / 2) ** 2)), sg = (motion === 3 ? 1 : -1) * (b.R > 0 ? 1 : -1);
                c = [p[u] + dx / 2 + sg * (-dy / L) * h, p[v] + dy / 2 + sg * (dx / L) * h];
            } else return;
            const r = Math.hypot(p[u] - c[0], p[v] - c[1]), same = q[u] === p[u] && q[v] === p[v];
            const a0 = Math.atan2(p[v] - c[1], p[u] - c[0]), a1 = Math.atan2(q[v] - c[1], q[u] - c[0]);
            let d = ((a1 - a0) % GC_TAU + GC_TAU) % GC_TAU; if (motion === 2) d -= GC_TAU;
            if (same && b.R === undefined) d = motion === 3 ? GC_TAU : -GC_TAU;
            const n = Math.min(512, Math.max(1, Math.ceil(Math.abs(d) * r / 0.5)));
            let prev = p.slice();
            for (let k = 1; k <= n; k++) {
                const t = a0 + d * k / n, nx = k === n ? q.slice() : [0, 0, 0];
                if (k < n) { nx[u] = c[0] + r * Math.cos(t); nx[v] = c[1] + r * Math.sin(t); nx[w] = p[w] + (q[w] - p[w]) * k / n; }
                await seg(prev, nx); prev = nx;
            }
            p = q; return;
        }
        if (motion >= 81 && motion <= 89) {
            if (b.Z !== undefined) cz = val(2, b.Z);
            if (b.R !== undefined) cr = b.R * unit;
            if (!any) return;
            const top = [q[0], q[1], cr], bot = [q[0], q[1], cz];
            await seg(p, top); if (cz !== cr) await seg(top, bot);
            p = top;
        }
    }
    async function word(c, v) {
        if (c === 'G') {
            const g = Math.round(v * 10);
            if (home || setPos || Object.keys(B).length) await commit();
            pm = false;
            if (g === 0 || g === 10 || g === 20 || g === 30) motion = g / 10;
            else if (g === 170) pl = [0, 1, 2]; else if (g === 180) pl = [0, 2, 1]; else if (g === 190) pl = [1, 2, 0];
            else if (g === 200) unit = 25.4; else if (g === 210) unit = 1;
            else if (g === 280) home = true;
            else if (g === 800) motion = -1;
            else if (g >= 810 && g <= 890) motion = Math.round(g / 10);
            else if (g === 900) abs = true; else if (g === 910) abs = false;
            else if (g === 901) arcAbs = true; else if (g === 911) arcAbs = false;
            else if (g === 920) setPos = true;
        } else if (c === 'M' || c === 'T') {
            pm = true;   // M-code parameters (M201 X500 Y500 ...) are not motion
        } else if (!pm && 'XYZIJKR'.includes(c)) {
            if (B[c] !== undefined) await commit();
            B[c] = v;
        }
    }
    for await (const rec of gcodeRecords(src.stream(), enc)) {
        if (stop()) return 0;
        if (!open) { open = true; skip = false; ident = false; pm = false; cs = { p: 0, semi: false }; first = true; }
        if (first) { first = false; if (/^\s*[%$?!~*]/.test(rec.t)) skip = true; }
        if (!skip) {
            const u = gcStrip(rec.t, cs).toUpperCase();
            if (/[A-Z]{2,}/.test(u)) ident = true;   // Klipper/extended commands (EXCLUDE_OBJECT_START, macros, text)
            for (const m of u.replace(/\s+/g, '').matchAll(/([A-Z])([+-]?(?:\d+\.?\d*|\.\d+))/g)) await word(m[1], Number(m[2]));
        }
        if (rec.end) {
            if (!skip && !ident) await commit(); else { B = {}; home = setPos = false; }
            open = false;
        }
    }
    return 0;
}
// Byte-level G-code reader (UTF-8 / ASCII sources): same words, comments, arcs and canned cycles as parseGcode above, but scans the bytes
// of each chunk directly (no per-line string, no regular expressions, numbers parsed from bytes). emit6(ax,ay,az,bx,by,bz) is synchronous.
// Parser state lives across chunks, so there is no carry buffer and no line-length limit.
const GCB_P10 = Array.from({ length: 23 }, (_, i) => 10 ** i);
// Looks at the first 512 KB of a G-code source: does it look like 3D-printer G-code (G0-G3 moves carrying an E word)? Lets the reader tell travel
// from extrusion even before the first E move. Also returns the first 8 KB as text (slicer header comments) and whether slicer layer markers appear.
export async function gcodeSniff(src) {
    const r = src.stream().getReader(); let seen = 0, tail = '', printer = false, markers = false, head = '';
    const dec = new TextDecoder('latin1');
    try {
        for (; seen < 524288;) {
            const { value, done } = await r.read(); if (done) break; seen += value.length;
            const piece = dec.decode(value), t = tail + piece; tail = t.slice(-200);
            if (head.length < 8192) head += piece.slice(0, 8192 - head.length);
            if (!printer && /^[ \t]*G0?[0-3][ \t][^;\r\n]*[ \t]E-?[\d.]/m.test(t)) printer = true;
            if (!markers && /^[ \t]*;[ \t]*(?:LAYER_CHANGE|CHANGE_LAYER|LAYER:|layer \d+, Z\s*=)/im.test(t)) markers = true;
            if (printer && markers && head.length >= 8192) break;
        }
    } finally { await r.cancel().catch(() => {}); }
    return { printer, markers, head };
}
export async function gcodeHasE(src) { return (await gcodeSniff(src)).printer; }
export async function parseGcodeBytes(src, emit6, stop = () => false, opts = {}) {
    let p = [0, 0, 0], abs = true, arcAbs = false, unit = 1, motion = -1, pl = [0, 1, 2], cz = 0, cr = 0;
    let relE = false, eAbs = 0, seenE = !!opts.printer, B = {}, nB = 0, home = false, setPos = false, pm = false, skip = false, ident = false, first = true, inParen = false, semi = false, prevL = false;
    // kind: 1 = the tool works (extrusion; any G1/arc in a file with no E words, e.g. CNC), 0 = travel / rapid move.
    let kind = 1;
    // opts.meta (opt-in side channel, see gcode-processor.mjs): {comment(text, line), code(st), eonly(st), line(n, byteOffset)}. emit6 then gets a reused state object
    // as 8th argument ('ms'): {line, f (feed mm/min), de (E delta of the whole command, NaN = no E word), k/n (segment k of n for arcs and canned cycles), motion, sLine}.
    const mt = opts.meta || null, ms = mt ? { line: 1, f: 0, de: NaN, k: 0, n: 1, motion: -1, sLine: NaN, m: -1, t: NaN, g: 0, s: NaN, p: NaN, r: NaN } : null;
    let fv = 0, ln = 1, mv = -1, tv = NaN, sL = NaN, pL = NaN, rL = NaN, gf = 0, deC = NaN, cn = 0, pos = 0;
    const cb = mt ? new Uint8Array(2048) : null, cdec = mt ? new TextDecoder() : null;
    const fill = () => { ms.line = ln; ms.f = fv; ms.de = deC; ms.motion = motion; ms.sLine = sL; };
    const eonly = () => { if (mt && deC === deC && deC !== 0) { fill(); ms.k = 0; ms.n = 1; mt.eonly(ms); } };
    const seg = (a, b) => {
        if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) { if (mt) eonly(); return; }
        if (mt) { fill(); emit6(a[0], a[1], a[2], b[0], b[1], b[2], kind, ms); } else emit6(a[0], a[1], a[2], b[0], b[1], b[2], kind);
    };
    const val = (i, v) => abs ? v * unit : p[i] + v * unit;
    function commit() {
        const b = B; B = {}; nB = 0; deC = NaN;
        if (home) { home = false; let any = false; for (let i = 0; i < 3; i++) if (b[GC_AX[i]] !== undefined) { p[i] = 0; any = true; } if (!any) p = [0, 0, 0]; return; }
        if (setPos) { setPos = false; for (let i = 0; i < 3; i++) if (b[GC_AX[i]] !== undefined) p[i] = b[GC_AX[i]] * unit; if (b.E !== undefined) eAbs = b.E; return; }
        const q = p.slice(); let any = false;
        for (let i = 0; i < 3; i++) if (b[GC_AX[i]] !== undefined) { q[i] = val(i, b[GC_AX[i]]); any = true; }
        if (b.E !== undefined) { seenE = true; const d = relE ? b.E : b.E - eAbs; if (!relE) eAbs = b.E; kind = d > 1e-9 ? 1 : 0; deC = d; } else kind = seenE ? 0 : 1;
        if (motion === 0) kind = 0;
        if (mt) { ms.k = 0; ms.n = 1; }
        if (motion === 0 || motion === 1) { if (any) { seg(p, q); p = q; } else eonly(); return; }
        if (motion === 2 || motion === 3) {
            if (!any && b.I === undefined && b.J === undefined && b.K === undefined && b.R === undefined) return;
            const [u, v, w] = pl; let c;
            if (b[GC_IJK[u]] !== undefined || b[GC_IJK[v]] !== undefined) {
                const o = i => b[GC_IJK[i]] === undefined ? 0 : b[GC_IJK[i]] * unit;
                c = [arcAbs ? o(u) : p[u] + o(u), arcAbs ? o(v) : p[v] + o(v)];
            } else if (b.R !== undefined) {
                const dx = q[u] - p[u], dy = q[v] - p[v], L = Math.hypot(dx, dy);
                if (L < 1e-12) return;
                const h = Math.sqrt(Math.max(0, (b.R * unit) ** 2 - (L / 2) ** 2)), sg = (motion === 3 ? 1 : -1) * (b.R > 0 ? 1 : -1);
                c = [p[u] + dx / 2 + sg * (-dy / L) * h, p[v] + dy / 2 + sg * (dx / L) * h];
            } else return;
            const r = Math.hypot(p[u] - c[0], p[v] - c[1]), same = q[u] === p[u] && q[v] === p[v];
            const a0 = Math.atan2(p[v] - c[1], p[u] - c[0]), a1 = Math.atan2(q[v] - c[1], q[u] - c[0]);
            let d = ((a1 - a0) % GC_TAU + GC_TAU) % GC_TAU; if (motion === 2) d -= GC_TAU;
            if (same && b.R === undefined) d = motion === 3 ? GC_TAU : -GC_TAU;
            const n = Math.min(512, Math.max(1, Math.ceil(Math.abs(d) * r / 0.5)));
            let prev = p.slice();
            if (mt) ms.n = n;
            for (let k = 1; k <= n; k++) {
                const t = a0 + d * k / n, nx = k === n ? q.slice() : [0, 0, 0];
                if (k < n) { nx[u] = c[0] + r * Math.cos(t); nx[v] = c[1] + r * Math.sin(t); nx[w] = p[w] + (q[w] - p[w]) * k / n; }
                if (mt) ms.k = k - 1;
                seg(prev, nx); prev = nx;
            }
            p = q; return;
        }
        if (motion >= 81 && motion <= 89) {
            if (b.Z !== undefined) cz = val(2, b.Z);
            if (b.R !== undefined) cr = b.R * unit;
            if (!any) return;
            kind = 1;
            const top = [q[0], q[1], cr], bot = [q[0], q[1], cz];
            if (mt) { ms.k = 0; ms.n = cz !== cr ? 2 : 1; }
            seg(p, top); if (cz !== cr) { if (mt) ms.k = 1; seg(top, bot); }
            p = top;
        }
    }
    function word(c, v) {
        if (mt) {
            if (c === 77) { if (mv < 0) mv = v; } else if (c === 84) tv = v; else if (c === 83) sL = v; else if (c === 80) pL = v; else if (c === 82) rL = v;
            else if (c === 70) { if (!pm) fv = v * unit; }
            else if (c === 71) { const g = Math.round(v * 10); if (g === 100 || g === 110 || g === 40 || g === 920 || g === 280) gf = g; }
        }
        if (c === 71) {
            const g = Math.round(v * 10);
            if (home || setPos || nB) commit();
            pm = false;
            if (g === 0 || g === 10 || g === 20 || g === 30) motion = g / 10;
            else if (g === 170) pl = [0, 1, 2]; else if (g === 180) pl = [0, 2, 1]; else if (g === 190) pl = [1, 2, 0];
            else if (g === 200) unit = 25.4; else if (g === 210) unit = 1;
            else if (g === 280) home = true;
            else if (g === 800) motion = -1;
            else if (g >= 810 && g <= 890) motion = Math.round(g / 10);
            else if (g === 900) abs = true; else if (g === 910) abs = false;
            else if (g === 901) arcAbs = true; else if (g === 911) arcAbs = false;
            else if (g === 920) setPos = true;
        } else if (c === 77 || c === 84) {
            if (c === 77 && !pm) { if (v === 83) relE = true; else if (v === 82) relE = false; }
            pm = true;
        } else if (!pm && (c === 88 || c === 89 || c === 90 || c === 73 || c === 74 || c === 75 || c === 82 || c === 69)) {
            const k = String.fromCharCode(c);
            if (B[k] !== undefined) commit();
            B[k] = v; nB++;
        }
    }
    // number automaton over the comment- and whitespace-free byte stream: letter [+-] digits [. digits] | letter [+-] . digits
    let st = 0, L = 0, neg = false, mant = 0, sig = 0, frac = 0, slow = '', nb = new Uint8Array(64), nl = 0;
    const push = c => { if (nl < 64) nb[nl++] = c; else { slow += String.fromCharCode(c); } };
    function fin() {
        let v;
        if (sig <= 15 && frac <= 22 && !slow) { v = mant / GCB_P10[frac]; if (neg) v = -v; }
        else { let t = ''; for (let i = 0; i < nl; i++) t += String.fromCharCode(nb[i]); v = Number(t + slow); }
        st = 0; word(L, v);
    }
    function feed(c) {
        for (;;) {
            const dg = c >= 48 && c <= 57;
            switch (st) {
                case 0: if (c >= 65 && c <= 90) { L = c; st = 1; } return;
                case 1:
                    if (c === 43 || c === 45) { neg = c === 45; mant = 0; sig = 0; frac = 0; slow = ''; nl = 0; push(c); st = 2; return; }
                    if (dg) { neg = false; mant = 0; sig = 0; frac = 0; slow = ''; nl = 0; st = 3; break; }
                    if (c === 46) { neg = false; mant = 0; sig = 0; frac = 0; slow = ''; nl = 0; push(c); st = 5; return; }
                    st = 0; if (c >= 65 && c <= 90) { L = c; st = 1; } return;
                case 2:
                    if (dg) { st = 3; break; }
                    if (c === 46) { push(c); st = 5; return; }
                    st = 0; if (c >= 65 && c <= 90) { L = c; st = 1; } return;
                case 3:
                    if (dg) { push(c); if (mant !== 0 || c !== 48) { mant = mant * 10 + (c - 48); sig++; } return; }
                    if (c === 46) { push(c); st = 4; return; }
                    fin(); continue;
                case 4:
                    if (dg) { push(c); frac++; if (mant !== 0 || c !== 48) { mant = mant * 10 + (c - 48); sig++; } return; }
                    fin(); continue;
                case 5:
                    if (dg) { push(c); frac++; if (mant !== 0 || c !== 48) { mant = mant * 10 + (c - 48); sig++; } st = 6; return; }
                    st = 0; if (c >= 65 && c <= 90) { L = c; st = 1; } return;
                case 6:
                    if (dg) { push(c); frac++; if (mant !== 0 || c !== 48) { mant = mant * 10 + (c - 48); sig++; } return; }
                    fin(); continue;
            }
            // st 1/2 -> 3 fall-through: accumulate this first digit
            push(c); if (mant !== 0 || c !== 48) { mant = mant * 10 + (c - 48); sig++; } return;
        }
    }
    const eol = () => {
        if (st === 3 || st === 4 || st === 6) fin();
        st = 0;
        if (!skip && !ident) commit(); else { B = {}; nB = 0; home = setPos = false; }
        if (mt) {
            if (!skip && !ident && (mv >= 0 || tv === tv || gf || sL === sL || pL === pL)) { fill(); ms.m = mv; ms.t = tv; ms.g = gf; ms.s = sL; ms.p = pL; ms.r = rL; mt.code(ms); }
            if (cn) { mt.comment(cdec.decode(cb.subarray(0, cn)), ln); cn = 0; }
            mv = -1; tv = NaN; sL = NaN; pL = NaN; rL = NaN; gf = 0;
            if ((ln & 4095) === 1) mt.line(ln, pos);
            ln++;
        }
        skip = false; ident = false; pm = false; first = true; inParen = false; semi = false; prevL = false;
    };
    const reader = src.stream().getReader();
    let prevCR = false, lines = 0, head = 1, dirty = false, base = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (stop()) return 0;
            const b = value, n = b.length;
            let i = 0;
            if (mt) pos = base;
            if (head) { head = 0; if (n >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3; }   // UTF-8 byte order mark
            for (; i < n; i++) {
                let c = b[i];
                if (c === 10 || c === 13) {
                    if (c === 10 && prevCR) { prevCR = false; continue; }
                    prevCR = c === 13; if (mt) pos = base + i; eol(); dirty = false;
                    if ((++lines & 8191) === 0 && stop()) return 0;
                    continue;
                }
                prevCR = false; dirty = true;
                const ws = c === 32 || c === 9 || c === 11 || c === 12;
                if (first && !ws) { first = false; if (c === 37 || c === 36 || c === 63 || c === 33 || c === 126 || c === 42) skip = true; }
                if (semi) { if (mt && cn < 2048) cb[cn++] = c; continue; }
                if (skip) continue;
                if (inParen) { if (c === 41) inParen = false; else if (mt && cn < 2048) cb[cn++] = c; continue; }
                if (c === 40) { inParen = true; if (mt && cn && cn < 2048) cb[cn++] = 32; continue; }
                if (c === 59) { semi = true; continue; }
                if (ws) { prevL = false; continue; }
                if (c >= 97 && c <= 122) c -= 32;
                if (c >= 65 && c <= 90) { if (prevL) ident = true; prevL = true; } else prevL = false;
                feed(c);
            }
            base += n;
        }
        if (dirty) { if (mt) pos = base; eol(); }
    } finally { await reader.cancel().catch(() => {}); try { reader.releaseLock(); } catch {} }
    return 0;
}
// ASCII PLY 1.0, property-order independent. Unknown elements are skipped by count.
export async function parsePly(file,dir,emit,stop=()=>false){const v=new Vertices(dir),elements=[];let header=true,first=true,ascii=false,element=null,ei=0,row=0,unsupported=0;for await(const raw of lines(file)){if(stop())return unsupported;const a=raw.trim().split(/\s+/);if(!raw.trim())continue;if(first){first=false;if(a[0]!=='ply')throw Error('Invalid PLY signature');continue;}if(header){if(a[0]==='format'){if(a[1]!=='ascii'||a[2]!=='1.0')throw Error('Only ASCII PLY 1.0 is implemented');ascii=true;}else if(a[0]==='element'){const count=Number(a[2]);if(!Number.isSafeInteger(count)||count<0||elements.length>=128)throw Error('Invalid PLY element count');elements.push(element={name:a[1],count,props:[]});}else if(a[0]==='property'){if(!element||element.props.length>=256)throw Error('Invalid PLY properties');element.props.push({list:a[1]==='list',name:a.at(-1)});}else if(a[0]==='end_header'){if(!ascii)throw Error('Missing PLY format');header=false;}else if(!['comment','obj_info'].includes(a[0]))throw Error('Unknown PLY header record');continue;}while(ei<elements.length&&row>=elements[ei].count){ei++;row=0;}const e=elements[ei];if(!e)throw Error('Extra PLY records');let k=0,x={};for(const prop of e.props){if(prop.list){const n=Number(a[k++]);if(!Number.isSafeInteger(n)||n<0||n>4096||k+n>a.length)throw Error('Invalid PLY list');x[prop.name]=a.slice(k,k+n).map(Number);k+=n;}else{x[prop.name]=Number(a[k++]);if(!Number.isFinite(x[prop.name]))throw Error('Invalid PLY scalar');}}if(k!==a.length)throw Error('PLY field count mismatch');if(e.name==='vertex'){await v.add(point([x.x,x.y,x.z]));}else if(e.name==='face'){const ids=x.vertex_indices??x.vertex_index;if(!Array.isArray(ids)||ids.length<3||ids.length>256)throw Error('Invalid PLY face');const p=[];for(const i of ids)p.push(v.at(i)??await v.get(i));for(const t of triangulate(p))await emit(t);}else unsupported++;row++;}while(ei<elements.length&&row>=elements[ei].count){ei++;row=0;}if(header||ei!==elements.length)throw Error('Truncated PLY');return unsupported;}

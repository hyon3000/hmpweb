/* HMP app module "./view.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./view.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.View = void 0;
const hmp_rules_js_1 = require("./hmp-rules.js");
const extras_js_1 = require("./extras.js");
class View {
    constructor(canvas) { this.canvas = canvas; const gl = this.gl = canvas.getContext('webgl', { alpha: true }); if (!gl)
        throw Error('WebGL unavailable'); let program = gl.createProgram(); for (const [type, code] of [[gl.VERTEX_SHADER, 'attribute vec3 p;attribute vec4 c;varying vec4 color;uniform vec3 rot;uniform vec3 stretch;uniform vec2 scale;uniform vec2 shift;void main(){vec3 q=vec3(p.x*stretch.x,(p.y+1.)*stretch.y-1.,p.z*stretch.z);float a=rot.x,b=rot.y; q=vec3(q.x*cos(rot.z)-q.y*sin(rot.z),q.x*sin(rot.z)+q.y*cos(rot.z),q.z);q=vec3(q.x*cos(b)+q.z*sin(b),q.y,-q.x*sin(b)+q.z*cos(b));q=vec3(q.x,q.y*cos(a)-q.z*sin(a),q.y*sin(a)+q.z*cos(a));gl_Position=vec4(q.xy*scale+shift,-(q.z-3.)*scale.x/32.,1.);color=c;}'], [gl.FRAGMENT_SHADER, 'precision mediump float;varying vec4 color;void main(){gl_FragColor=color;}']]) {
        let s = gl.createShader(type);
        gl.shaderSource(s, code);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
            throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(program, s);
    } gl.linkProgram(program); if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(program)); gl.useProgram(program); this.program = program; this.buffer = gl.createBuffer(); this.geometry = new Float32Array(65536); this.alpha = Array(16).fill(1); this.pitch = .55; this.roll = 0; this.stretch = [1, 2, 1]; this.mirror = false; this.upper = 1; this.lower = 1; this.yaw = 0; this.zoom = 1; this.x = 0; this.y = -.35; this.span = 15; this.extended = false; this.colors = Array.from({ length: 16 }, (_, i) => [.55 + .4 * Math.cos(i * 2.4), .55 + .4 * Math.cos(i * 2.4 - 2.1), .55 + .4 * Math.cos(i * 2.4 + 2.1)]); canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); this.drag = e.button; }; canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = () => this.drag = null; canvas.onpointermove = e => { if (this.drag == null)
        return; if (this.drag === 2) {
        this.x += e.movementX / canvas.clientWidth * 20 / this.zoom;
        this.y -= e.movementY / canvas.clientHeight * 20 / this.zoom;
    }
    else {
        this.yaw += e.movementX * .008;
        this.pitch += e.movementY * .008;
    } }; canvas.oncontextmenu = e => e.preventDefault(); canvas.onwheel = e => { e.preventDefault(); this.zoom = Math.max(.2, Math.min(5, this.zoom * Math.exp(-e.deltaY * .001))); }; globalThis.HMPPinchWheel?.attach(canvas,.001); }
    draw(song, time, pitch = 0) {
        let gl = this.gl, c = this.canvas, w = Math.round(c.clientWidth * devicePixelRatio), h = Math.round(c.clientHeight * devicePixelRatio);
        if (!w || !h)
            return;
        if (c.width !== w || c.height !== h) {
            c.width = w;
            c.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        let count = 0, data = this.geometry;
        const vertex = (p, r, g, b, a = 1) => { if (count + 7 > data.length) {
            const next = new Float32Array(data.length * 2);
            next.set(data);
            this.geometry = data = next;
        } data[count++] = p[0]; data[count++] = p[1]; data[count++] = p[2]; data[count++] = r; data[count++] = g; data[count++] = b; data[count++] = a; };
        const box = (x, y, z, dx, dy, dz, col) => { let pts = [[x, y, z], [x + dx, y, z], [x + dx, y + dy, z], [x, y + dy, z], [x, y, z + dz], [x + dx, y, z + dz], [x + dx, y + dy, z + dz], [x, y + dy, z + dz]]; for (const [j, face] of [[0, [0, 1, 2, 3]], [1, [4, 5, 6, 7]], [2, [0, 4, 7, 3]], [3, [1, 5, 6, 2]], [4, [0, 1, 5, 4]], [5, [3, 2, 6, 7]]])
            for (const k of [0, 1, 2, 0, 2, 3]) {
                const shade = [.75, .9, .55, .7, .8, 1][j];
                vertex(pts[face[k]], col[0] * shade, col[1] * shade, col[2] * shade);
            } };
        const quad = (x0, y0, z0, x1, y1, z1, col) => { for (const p of [[x0, y0, z0], [x1, y0, z0], [x1, y1, z1], [x0, y0, z0], [x1, y1, z1], [x0, y1, z1]])
            vertex(p, ...col); };
        // Source DrawScene: 268 semitone slots, 16 channel planes, 500 frames at 100 Hz.
        const low = -60, high = 207, active = new Map(), endChannels = new Map();
        if (song !== this.lastSong || this.mirror !== this.lastMirror) {
            this.lastSong = song;
            this.lastMirror = this.mirror;
            this.lookup = song?.streaming ? null : (0, extras_js_1.noteIndex)(song ? (0, hmp_rules_js_1.frameRuns)(song, this.mirror, true) : []);
        }
        const span = Math.min(15, this.span);
        const reverse=!!song?.reverse, from=reverse?Math.max(0,time-span):time,to=reverse?time+.011:time+span;
        const notes = song?.streaming ? (song.visualTimeline?.visibleRuns(from,to) || song.visualRuns || []) : this.lookup?.(from,to) || [];
        for (const n of notes) {
            let k = n.key + pitch + (this.channelPitch?.[n.ch] || 0);
            if (k < low || k > high)
                continue;
            const contact = reverse?(0,hmp_rules_js_1.noteContact)({...n,start:time-n.end,end:time-n.start},0,span):(0,hmp_rules_js_1.noteContact)(n, time, span);
            if (!contact)
                continue;
            let color = (0, hmp_rules_js_1.trackColor)(this.colors[n.ch], n.track), x = -3.365 + .025 * (k + 61);
            if (contact.active) {
                active.set(k * 16 + n.ch, color);
                const ends = endChannels.get(k);
                if (ends) {
                    ends.lowest = Math.min(ends.lowest, n.ch);
                    ends.highest = Math.max(ends.highest, n.ch);
                } else {
                    endChannels.set(k, { lowest: n.ch, highest: n.ch });
                }
            }
            const y = (0, hmp_rules_js_1.keyGeometry)(k).black ? .001 : 0;
            quad(x, -1 + (contact.y0 + 1) / 1.5 + y, contact.z, x + .025, -1 + (contact.y1 + 1) / 1.5 + y, contact.z, [...color, this.alpha[n.ch] ?? 1]);
        }
        for (let k = low; k <= high; k++) {
            const { black } = (0, hmp_rules_js_1.keyGeometry)(k), normal = k >= 0 && k < 128, base = black ? [0, 0, 0, 1] : [1, 1, 1, normal ? 1 : .1];
            const ends = endChannels.get(k);
            for (let ch = 0; ch < 16; ch++) {
                const c = active.get(k * 16 + ch);
                if (!normal && !this.extended && !c)
                    continue;
                const { faces } = (0, hmp_rules_js_1.keySliceGeometry)(k, ch, this.upper, this.lower);
                for (const name of Object.keys(faces)) {
                    // Interior channel boundaries need no duplicate coplanar faces.
                    if (name === 'front' && ch !== 15 && (normal || this.extended || active.has(k * 16 + ch + 1)))
                        continue;
                    if (name === 'back' && ch !== 0 && (normal || this.extended || active.has(k * 16 + ch - 1)))
                        continue;
                    let faceColor = c;
                    if (ends && (normal || this.extended)) {
                        // The default camera faces the positive-Z 'back' geometry at channel 0.
                        if (name === 'back')
                            faceColor = active.get(k * 16 + ends.lowest);
                        else if (name === 'front')
                            faceColor = active.get(k * 16 + ends.highest);
                    }
                    const col = faceColor ?? base;
                    const shade = name === 'top' ? 1 : name === 'bottom' ? .75 : .88;
                    for (const q of (0, hmp_rules_js_1.keyFaceQuads)(k, ch, this.upper, this.lower, name))
                        for (const i of [0, 1, 2, 0, 2, 3])
                            vertex(q[i], col[0] * shade, col[1] * shade, col[2] * shade, col[3] ?? 1);
                }
            }
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count), gl.DYNAMIC_DRAW);
        for (const [name, offset] of [['p', 0], ['c', 12]]) {
            let loc = gl.getAttribLocation(this.program, name);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, name === 'c' ? 4 : 3, gl.FLOAT, false, 28, offset);
        }
        gl.uniform3f(gl.getUniformLocation(this.program, 'rot'), this.pitch, this.yaw, this.roll);
        gl.uniform3f(gl.getUniformLocation(this.program, 'stretch'), ...this.stretch);
        gl.uniform2f(gl.getUniformLocation(this.program, 'scale'), this.zoom * .5, this.zoom * .5);
        gl.uniform2f(gl.getUniformLocation(this.program, 'shift'), this.x * this.zoom / 10, this.y * this.zoom / 10);
        gl.drawArrays(gl.TRIANGLES, 0, count / 7);
    }
}
exports.View = View;

};

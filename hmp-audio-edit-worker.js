/* Audio editor worker: runs HmpAudioDsp effects off the main thread. Cancel = the page terminates this worker. */
importScripts('hmp-v120-stretch.js', 'hmp-audio-dsp.js');
const D = self.HmpAudioDsp;
let lastProgress = 0;
const mkCtx = (profile, post) => ({ profile, markers: null, tick: async f => { const now = Date.now(); if (now - lastProgress > 80) { lastProgress = now; post({ type: 'progress', f }); await new Promise(r => setTimeout(r, 0)); } } });
self.onmessage = async e => {
  const m = e.data, post = (o, t) => self.postMessage(o, t || []);
  try {
    if (m.type === 'run') {
      const fx = D.EFFECTS[m.effect]; if (!fx) throw new Error('Unknown effect.');
      const ctx = mkCtx(m.profile, post), chs = m.chs, sr = m.sr, p = Object.assign(D.defaultsOf(m.effect), m.params);
      let result = chs, length = chs[0].length;
      if (m.effect === 'resample') {
        const to = +p.rate; result = []; for (const x of chs) { result.push(D.resampleChannel(x, sr, to, p.quality)); await ctx.tick(result.length / chs.length); }
        post({ type: 'done', chs: result, length: result[0].length, whole: true, sr: to }, result.map(x => x.buffer)); return;
      }
      if (m.effect === 'toMono') { const n = chs[0].length, o = new Float32Array(n); if (p.mode === 'left') o.set(chs[0]); else if (p.mode === 'right') o.set(chs[chs.length - 1]); else for (let i = 0; i < n; i++) { let s = 0; for (const x of chs) s += x[i]; o[i] = s / chs.length; } post({ type: 'done', chs: [o], length: n, whole: true }, [o.buffer]); return; }
      if (m.effect === 'toStereo') { const o = chs.length >= 2 ? chs.slice(0, 2) : [chs[0], chs[0].slice()]; post({ type: 'done', chs: o, length: o[0].length, whole: true }, o.map(x => x.buffer)); return; }
      const r = await fx.run(chs, sr, p, ctx);
      if (r && r.data) { result = r.data; length = r.length; } else if (r) { result = r; length = r[0].length; }
      if (ctx.noChange) { post({ type: 'done', noChange: true, markers: ctx.markers || [], info: { regions: ctx.regions } }); return; }
      const info = { removed: ctx.removed, regions: ctx.regions, repaired: ctx.repaired };
      post({ type: 'done', chs: result, length, markers: ctx.markers, info }, [...new Set(result.map(x => x.buffer))]);
    } else if (m.type === 'learn') {
      const ctx = mkCtx(null, post); const prof = await D.learnNoise(m.chs, m.sr, ctx); post({ type: 'learned', profile: prof }, prof.mags.map(x => x.buffer));
    } else if (m.type === 'analyze') {
      const ctx = mkCtx(null, post), stats = m.chs.map(x => D.channelStats(x, m.sr)), l = await D.loudness(m.chs, m.sr, ctx), mix = new Float32Array(m.chs[0].length);
      for (const x of m.chs) for (let i = 0; i < mix.length; i++) mix[i] += x[i] / m.chs.length;
      const sp = D.spectrum(mix, m.sr, 8192);
      post({ type: 'analysis', stats, loud: l, spectrum: sp.db, binHz: sp.binHz }, [sp.db.buffer]);
    }
  } catch (err) { post({ type: 'error', message: String(err && err.message || err) }); }
};

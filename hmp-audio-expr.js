/* hmp-audio-expr.js - "Expression" panel (GoldWave-style expression evaluator) shared by the audio editor and the long audio editor,
 * plus the template library. The formulas themselves are compiled and run by hmp-equation.js inside the editors' workers.
 * SPDX-License-Identifier: MIT OR Beerware.  Public: HmpAudioExpr.TEMPLATES, HmpAudioExpr.mount(container, host). */
(() => {
  'use strict';
  const G = 'gen', F = 'fx';
  const T = (id, mode, group, name, desc, expr, extra) => Object.assign({ id, mode, group, name, desc, expr, dur: 2, gainDb: 0 }, extra);
  const TEMPLATES = [
    // ---------------- make new sound
    T('sine', G, 'Tones', 'Sine tone 440 Hz', 'A pure tone. Change f for the pitch (Hz) and a for the volume (0 to 1).', '# Sine tone\nf = 440;   # pitch in Hz\na = 0.8;   # volume 0..1\na * sin(2*pi*f*t)'),
    T('triangle', G, 'Tones', 'Triangle wave', 'A soft, hollow tone.', 'f = 440; a = 0.8;\na * tri(f*t)'),
    T('saw', G, 'Tones', 'Sawtooth wave', 'A bright, buzzy tone.', 'f = 220; a = 0.6;\na * saw(f*t)'),
    T('square', G, 'Tones', 'Square wave (with duty)', 'A hollow, retro tone. duty is how long the wave stays high (0.5 = half).', 'f = 220; duty = 0.5; a = 0.5;\na * sqr(f*t, duty)'),
    T('pulse', G, 'Tones', 'Pulse wave (25 %)', 'A thin, nasal pulse.', 'f = 220; duty = 0.25; a = 0.5;\na * sqr(f*t, duty)'),
    T('white', G, 'Noise', 'White noise (hiss)', 'Equal energy at all pitches, like a hiss.', 'a = 0.3;   # volume\na * noise()'),
    T('pink', G, 'Noise', 'Pink-ish noise', 'Softer than white noise, like rain or wind.', 'a = 0.5;\na * pink()'),
    T('brown', G, 'Noise', 'Brown noise', 'Deep rumble.', 'a = 0.5;\na * brown()'),
    T('dc', G, 'Basic', 'DC offset', 'A constant value (silent, but moves the wave up or down). Useful for testing.', 'level = 0.25;   # -1..1\nlevel'),
    T('silence', G, 'Basic', 'Silence', 'Nothing at all.', '0'),
    T('chirp-lin', G, 'Sweeps', 'Sweep up (linear)', 'A tone that glides from f0 to f1 at an even speed.', 'f0 = 200; f1 = 2000; a = 0.7;\na * sin(2*pi*(f0*t + (f1-f0)*t*t/(2*dur)))', { dur: 3 }),
    T('chirp-exp', G, 'Sweeps', 'Sweep up (exponential)', 'A tone that glides from f0 to f1 so every octave takes the same time.', 'f0 = 100; f1 = 4000; a = 0.7;\nk = f1/f0;\na * sin(2*pi*f0*dur*(k**(t/dur)-1)/ln(k))', { dur: 3 }),
    T('tremolo-tone', G, 'Tones', 'Tone with tremolo', 'A tone whose volume pulses.', 'f = 440; rate = 6; depth = 0.6; a = 0.8;\na * sin(2*pi*f*t) * (1 - depth*0.5*(1 - sin(2*pi*rate*t)))'),
    T('fm', G, 'Tones', 'FM synthesis', 'A bell-like tone made by wobbling the pitch of one wave with another.', 'fc = 440;   # carrier\nfm = 110;   # modulator\nidx = 3;    # how strong\na = 0.7;\na * sin(2*pi*fc*t + idx*sin(2*pi*fm*t))'),
    T('dtmf', G, 'Tones', 'Dual tone (phone key 5)', 'Two tones at once, like a phone key. 770 Hz + 1336 Hz is key 5.', 'low = 770; high = 1336; a = 0.4;\na * (sin(2*pi*low*t) + sin(2*pi*high*t))', { dur: 0.5 }),
    T('pluck', G, 'Tones', 'Sine with decay (pluck)', 'A tone that fades away quickly, like a plucked string.', 'f = 330; decay = 4; a = 0.8;\na * exp(-decay*t) * sin(2*pi*f*t)'),
    T('clicks', G, 'Rhythm', 'Click train / metronome 120 bpm', 'Short clicks at an even beat.', 'bpm = 120;\nbeat = 60/bpm;\nph = t % beat;\nph < 0.02 ? sin(2*pi*1000*ph) * exp(-ph*300) : 0', { dur: 4 }),
    T('bursts', G, 'Rhythm', 'White noise bursts', 'Short bursts of hiss with silence between them.', 'period = 0.5; on = 0.1; a = 0.5;\n(t % period) < on ? a*noise() : 0', { dur: 3 }),
    // ---------------- change existing sound
    T('hiss', F, 'Noise and hum', 'Add hiss', 'Mixes a little white noise into the sound. lvl is how loud the hiss is.', '# Add hiss\nlvl = 0.02;   # 0.02 is quiet, 0.2 is loud\nx + lvl * noise()'),
    T('hum50', F, 'Noise and hum', 'Add hum 50 Hz', 'Adds mains hum (50 Hz and its first overtone).', 'f = 50; lvl = 0.02;\nx + lvl * (sin(2*pi*f*t) + 0.5*sin(2*pi*2*f*t))'),
    T('hum60', F, 'Noise and hum', 'Add hum 60 Hz', 'Adds mains hum (60 Hz and its first overtone).', 'f = 60; lvl = 0.02;\nx + lvl * (sin(2*pi*f*t) + 0.5*sin(2*pi*2*f*t))'),
    T('tremolo', F, 'Modulation', 'Tremolo', 'Makes the volume pulse. rate is pulses per second, depth is 0 to 1.', 'rate = 5; depth = 0.6;\nx * (1 - depth*0.5*(1 - sin(2*pi*rate*t)))'),
    T('ring', F, 'Modulation', 'Ring modulation', 'Multiplies the sound by a tone, for robot and metal sounds.', 'f = 300;\nx * sin(2*pi*f*t)'),
    T('am', F, 'Modulation', 'Amplitude modulation by an LFO', 'The volume follows a slow wave. f is its speed in Hz, m how strong it is (0 to 1).', 'f = 30; m = 0.8;\nx * (1 + m*sin(2*pi*f*t)) / (1 + m)'),
    T('wobble', F, 'Modulation', 'Wobble', 'A low-pass filter that opens and closes slowly.', 'rate = 2;\nfc = 400 + 350*sin(2*pi*rate*t);   # cut-off in Hz\na = 1 - exp(-2*pi*fc/sr);\ny = y1 + a*(x - y1)'),
    T('bitcrush', F, 'Distortion', 'Bit crusher', 'Fewer bits means a rougher, more digital sound.', 'bits = 6;\nq = 2**(bits-1);\nround(x*q) / q'),
    T('samplehold', F, 'Distortion', 'Sample-rate reducer (sample and hold)', 'Keeps only every k-th sample. Bigger k is lo-fi.', 'k = 8;\nh = (n % k == 0) ? x : h'),
    T('softclip', F, 'Distortion', 'Soft clip / distortion (tanh)', 'Rounds off the peaks for a warm distortion. drive is how hard.', 'drive = 4;\ntanh(drive*x) / tanh(drive)'),
    T('hardclip', F, 'Distortion', 'Hard clip', 'Cuts everything louder than lim.', 'lim = 0.5;\nclamp(x, -lim, lim)'),
    T('fadein', F, 'Levels', 'Fade in', 'Rises from silence to full volume over the selection.', 'x * clamp(p, 0, 1)   # p goes from 0 to 1 over the selection'),
    T('fadeout', F, 'Levels', 'Fade out', 'Falls to silence over the selection.', 'x * (1 - p)'),
    T('ramp', F, 'Levels', 'Linear gain ramp', 'Moves the gain smoothly from g0 to g1 over the selection.', 'g0 = 0.2; g1 = 1;\nx * (g0 + (g1 - g0)*p)'),
    T('invert', F, 'Levels', 'Invert', 'Flips the wave upside down.', '-x'),
    T('gain', F, 'Levels', 'Gain in dB', 'Makes the sound louder or quieter. db is the change in decibels.', 'db = -6;\nx * db2lin(db)'),
    T('rectify', F, 'Distortion', 'Full-wave rectifier', 'Turns the negative half of the wave positive (adds an octave of buzz).', 'abs(x)'),
    T('chop', F, 'Rhythm', 'Stutter / chop', 'Switches the sound on and off. rate is switches per second.', 'rate = 8;\nsqr(rate*t, 0.5) > 0 ? x : 0'),
    T('echo', F, 'Delay', 'Echo', 'Adds one echo. delay is in seconds, up to 1.', 'delay = 0.25;\nx + 0.5 * hist(sr*delay)   # hist(k) is the input k samples ago'),
    T('comb', F, 'Delay', 'Comb filter (feedback)', 'Feeds the output back into itself for a metallic ringing.', 'delay = 0.01; g = 0.7;\nx + g * yh(round(sr*delay))   # yh(k) is the output k samples ago'),
    T('flanger', F, 'Delay', 'Flanger', 'A short delay that sweeps back and forth.', 'depth = 0.002; rate = 0.3;\nd = (0.003 + depth*sin(2*pi*rate*t)) * sr;\nx + 0.7 * hist(d)'),
    T('lowpass', F, 'Filters', 'One-pole low-pass', 'Softens the sound by removing highs above fc.', 'fc = 1000;\na = 1 - exp(-2*pi*fc/sr);\ny = y1 + a*(x - y1)   # y1 is the previous output'),
    T('highpass', F, 'Filters', 'One-pole high-pass', 'Removes lows below fc.', 'fc = 300;\na = 1 - exp(-2*pi*fc/sr);\nlp = lp + a*(x - lp);\nx - lp'),
    T('gate', F, 'Filters', 'Noise gate', 'Silences everything quieter than thr.', 'thr = 0.02;\nabs(x) < thr ? 0 : x'),
    T('telephone', F, 'Filters', 'Telephone effect', 'Keeps only about 300 Hz to 3.4 kHz, with a little grit.', 'a = 1 - exp(-2*pi*300/sr);\nb = 1 - exp(-2*pi*3400/sr);\nl1 = l1 + a*(x - l1);\nh = x - l1;\nl2 = l2 + b*(h - l2);\nl3 = l3 + b*(l2 - l3);\ntanh(1.5*l3)'),
    T('swap', F, 'Stereo', 'Stereo swap (left and right)', 'Swaps the two channels (stereo sounds).', 'ch == 0 ? R : L'),
    T('mono', F, 'Stereo', 'Mono mix', 'Mixes left and right into the same sound on both sides.', '(L + R) / 2'),
    T('pan', F, 'Stereo', 'Panning (per-channel gain)', 'pan from -1 (left) to 1 (right).', 'pan = -0.5;\nch == 0 ? x * (1 - max(pan, 0)) : x * (1 + min(pan, 0))'),
  ];
  const HELP = 'Variables: t (seconds), n (sample number), sr (sample rate), x (input sample), L and R (left/right input), ch (channel number), nch, p (position 0 to 1 over the selection), dur and len (length), y1 y2 (previous output), x1 x2 (previous input). ' +
    'Your own variables start at 0 and keep their value from sample to sample. Use ; between steps. Operators and functions: + - * / % ** ?: == < > && || and sin cos tan exp ln log sqrt abs floor round min max atan2 tanh pow ... plus sgn tri saw sqr(p,duty) noise() pink() brown() rand() lerp clamp fract sinc db2lin lin2db mod hist(k) yh(k) mtof. ' +
    'Both sides of ?: are always calculated. Text after # is a comment. The result of the last step is the sound (or the variable y if it ends with ;).';
  const pauseMain = () => { try { const b = document.getElementById('play'); if (b && /^\s*pause/i.test(b.textContent)) b.click(); } catch { } };
  const api = { TEMPLATES, HELP, pauseMain };
  const css = '.hx{border:1px solid #445;border-radius:4px;padding:6px 8px;margin:4px 0;background:#1e222a}.hx *{box-sizing:border-box}.hx .hx-row{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin:4px 0}.hx textarea{width:100%;font:13px/1.4 ui-monospace,Consolas,monospace;background:#12151a;color:#eee;border:1px solid #556;border-radius:3px;padding:6px;resize:vertical;min-height:110px}' +
    '.hx .hx-err{color:#ffb4a8;margin:2px 0;min-height:1.2em}.hx .hx-dim{color:#9aa;font-size:12px}.hx button{padding:3px 9px;background:#3a4150;color:#fff;border:1px solid #556;border-radius:3px;cursor:pointer;font:inherit}.hx button:disabled{opacity:.45;cursor:default}.hx button.hx-go{background:#2f5fa8}' +
    '.hx select,.hx input[type=number],.hx input[type=text]{background:#2b303a;color:#eee;border:1px solid #556;border-radius:3px;font:inherit}.hx input[type=number]{width:80px}.hx [hidden]{display:none!important}.hx progress{width:140px}';
  api.mount = (container, host) => {
    if (!document.getElementById('hx-css')) { const s = document.createElement('style'); s.id = 'hx-css'; s.textContent = css; document.head.appendChild(s); }
    const E = globalThis.HmpEquation, id = host.id || 'ex', root = document.createElement('details'); root.className = 'hx'; root.id = id + '-expr';
    root.innerHTML = '<summary style="cursor:pointer;font-weight:600">Expression (make or change sound with a formula)</summary>' +
      '<div class="hx-row"><label>What to do <select id="' + id + '-xmode"><option value="fx">Change the selected sound (effect)</option><option value="gen">Make a new sound (generate)</option></select></label>' +
      '<label>Template <select id="' + id + '-xtpl"></select></label></div><p class="hx-dim" id="' + id + '-xdesc"></p>' +
      '<textarea id="' + id + '-xtext" rows="7" spellcheck="false" autocomplete="off" aria-label="Formula"></textarea><div class="hx-err" id="' + id + '-xerr" role="alert"></div>' +
      '<div class="hx-row" id="' + id + '-xgen"><label>Length (s) <input id="' + id + '-xdur" type="number" min="0.01" max="3600" step="0.1" value="2"></label>' +
      '<label id="' + id + '-xsrw">Sample rate <select id="' + id + '-xsr"><option>44100</option><option>48000</option><option>22050</option><option>96000</option></select></label>' +
      '<label id="' + id + '-xchw">Channels <select id="' + id + '-xch"><option value="1">Mono</option><option value="2">Stereo</option></select></label>' +
      '<label>Put it <select id="' + id + '-xplace"><option value="insert">Insert at the cursor</option><option value="replace">Replace the selection</option><option value="mix">Mix with the sound (add)</option></select></label></div>' +
      '<div class="hx-row"><label>Volume (dB) <input id="' + id + '-xgain" type="number" min="-60" max="24" step="0.5" value="0"></label><label>Noise seed (optional) <input id="' + id + '-xseed" type="text" size="8" placeholder="random"></label><label><input id="' + id + '-xclamp" type="checkbox"> Keep the result between -1 and 1</label></div>' +
      '<p class="hx-dim">' + HELP.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</p>' +
      '<div class="hx-row"><button id="' + id + '-xprev">Preview (first 2 s)</button><button id="' + id + '-xstop" disabled>Stop</button><button id="' + id + '-xapply" class="hx-go">Apply</button><button id="' + id + '-xcancel" hidden>Cancel</button><progress id="' + id + '-xprog" max="1" value="0" hidden></progress><span class="hx-dim" id="' + id + '-xnote"></span></div>';
    container.appendChild(root);
    const $ = s => root.querySelector('#' + id + '-' + s); let busy = false, play = null, tplId = '';
    const fillTpl = () => { const mode = $('xmode').value, sel = $('xtpl'); sel.textContent = ''; sel.append(new Option('Custom (my own formula)', '')); const groups = {}; for (const t of TEMPLATES) if (t.mode === mode) (groups[t.group] ||= []).push(t); for (const [g, l] of Object.entries(groups)) { const og = document.createElement('optgroup'); og.label = g; for (const t of l) og.append(new Option(t.name, t.id)); sel.append(og); } sel.value = tplId && TEMPLATES.find(t => t.id === tplId && t.mode === mode) ? tplId : ''; };
    const showMode = () => { const gen = $('xmode').value === 'gen', noDoc = !host.hasDoc(); $('xgen').hidden = !gen; $('xsrw').hidden = !(gen && noDoc); $('xchw').hidden = !(gen && noDoc); $('xplace').parentElement.hidden = !(gen && !noDoc); };
    const validate = () => { const r = E ? E.check($('xtext').value) : { ok: true }; $('xerr').textContent = r.ok ? '' : r.message; $('xerr').dataset.pos = r.ok ? '' : r.pos; return r; };
    const stopPlay = () => { if (play) { try { play.src.stop(); } catch { } try { play.ctx.close(); } catch { } play = null; } $('xstop').disabled = true; };
    const sync = () => { const gen = $('xmode').value === 'gen', ok = gen || host.hasDoc(), hb = busy || !!(host.busy && host.busy()); $('xapply').disabled = hb || !ok; $('xprev').disabled = hb || !ok; $('xcancel').hidden = !hb; $('xprog').hidden = !hb; showMode(); };
    const loadTpl = t => { tplId = t ? t.id : ''; if (t) { $('xtext').value = t.expr; $('xdesc').textContent = t.desc; if (t.mode === 'gen') $('xdur').value = t.dur; $('xgain').value = t.gainDb; } else $('xdesc').textContent = 'Write your own formula, or pick a template to start from.'; validate(); };
    $('xmode').onchange = () => { tplId = ''; fillTpl(); const first = TEMPLATES.find(t => t.mode === $('xmode').value); loadTpl(first); $('xtpl').value = first.id; sync(); };
    $('xtpl').onchange = () => loadTpl(TEMPLATES.find(t => t.id === $('xtpl').value));
    let vt = 0; $('xtext').oninput = () => { clearTimeout(vt); vt = setTimeout(validate, 250); };
    const job = () => ({ mode: $('xmode').value, expr: $('xtext').value, gainDb: Math.max(-60, Math.min(24, +$('xgain').value || 0)), seed: $('xseed').value.trim(), clamp: $('xclamp').checked, place: $('xplace').value, dur: Math.max(0.01, Math.min(3600, +$('xdur').value || 2)), sr: +$('xsr').value || 44100, nch: +$('xch').value || 1 });
    const fail = (r, msg) => { $('xerr').textContent = msg || r.message; const ta = $('xtext'); if (r && r.pos >= 0) { ta.focus(); ta.setSelectionRange(r.pos, Math.min(ta.value.length, r.pos + 1)); } };
    const guard = () => { if (!E) { host.say('The formula engine could not be loaded.'); return null; } const r = validate(); if (!r.ok) { fail(r); host.say('Please fix the formula first: ' + r.message); return null; } return job(); };
    const playChs = async (chs, sr) => { stopPlay(); let ctx; try { ctx = new AudioContext({ sampleRate: sr }); } catch { host.say('Sound playback is not available in this browser.'); return; } pauseMain(); const ab = ctx.createBuffer(chs.length, chs[0].length, sr); chs.forEach((x, c) => ab.copyToChannel(x, c)); const src = ctx.createBufferSource(); src.buffer = ab; src.connect(ctx.destination); const rec = { ctx, src }; play = rec; src.onended = () => { if (play === rec) stopPlay(); }; try { await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]); } catch { } src.start(); $('xstop').disabled = false; };
    $('xstop').onclick = stopPlay;
    $('xprev').onclick = async () => { const j = guard(); if (!j) return; stopPlay(); busy = true; sync(); $('xnote').textContent = ''; try { const r = await host.preview(j, f => { $('xprog').value = f; }); if (r && r.chs) { host.say('Playing a preview of the first ' + (r.chs[0].length / r.sr).toFixed(1) + ' seconds.'); await playChs(r.chs, r.sr); } } catch (e) { fail(null, e.cancelled ? 'Preview cancelled.' : (e.hmpFriendly || /^[A-Z]/.test(e.message) && e.message.length < 140 ? e.message : 'The preview could not be made.')); host.say($('xerr').textContent); } finally { busy = false; sync(); } };
    $('xapply').onclick = async () => { const j = guard(); if (!j) return; stopPlay(); busy = true; sync(); $('xnote').textContent = ''; try { const r = await host.run(j, f => { $('xprog').value = f; }); if (r && r.bad) $('xnote').textContent = r.bad + ' value(s) were not valid numbers and were replaced by silence.'; } catch (e) { const m = e.cancelled ? 'Cancelled. Nothing was changed.' : (e.message && e.message.length < 140 ? e.message : 'The formula could not be applied.'); $('xerr').textContent = e.cancelled ? '' : m; host.say(m); } finally { busy = false; sync(); } };
    $('xcancel').onclick = () => host.cancel();
    $('xmode').value = 'fx'; fillTpl(); loadTpl(TEMPLATES.find(t => t.id === 'hiss')); $('xtpl').value = 'hiss'; sync();
    return {
      root, sync, stop: stopPlay, setBusy(b) { busy = b; sync(); },
      focus(mode) { root.open = true; if (mode && $('xmode').value !== mode) { $('xmode').value = mode; $('xmode').onchange(); } sync(); root.scrollIntoView?.({ block: 'nearest' }); $('xtext').focus(); },
      get text() { return $('xtext').value; }, set text(v) { $('xtext').value = v; validate(); },
    };
  };
  globalThis.HmpAudioExpr = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

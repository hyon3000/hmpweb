/* Title / subtitle rendering and SRT / VTT handling for the media editor. */
(() => {
  'use strict';
  const FONTS = [['Sans-serif', 'sans-serif'], ['Arial', 'Arial, Helvetica, sans-serif'], ['Verdana', 'Verdana, Geneva, sans-serif'],
    ['Trebuchet', '"Trebuchet MS", sans-serif'], ['Georgia', 'Georgia, serif'], ['Times New Roman', '"Times New Roman", Times, serif'],
    ['Courier New', '"Courier New", Courier, monospace'], ['Impact', 'Impact, Haettenschweiler, sans-serif']];
  const ANIMS = [['none', 'No animation'], ['fade', 'Fade in and out'], ['slideup', 'Slide up'], ['slidedown', 'Slide down']];
  const fontOf = text => FONTS.some(f => f[1] === text.font) ? text.font : 'sans-serif';
  const lineHeight = text => text.size * 1.18;
  const hex = (color, alpha) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(color || '');
    const n = m ? parseInt(m[1], 16) : 0;
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
  };
  function setup(g, text) {
    g.font = `${text.bold === false ? 400 : 600} ${text.size}px ${fontOf(text)}`;
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
  }
  const outlineOf = text => text.outlineW ?? Math.max(2, text.size / 11);
  function measure(text) {
    const g = (measure.canvas ||= document.createElement('canvas')).getContext('2d');
    setup(g, text);
    const lines = String(text.value).split('\n');
    const width = Math.max(1, ...lines.map(line => g.measureText(line).width));
    const pad = Math.round(text.size * 0.35 + outlineOf(text));
    return { lines, width: Math.ceil(width + pad * 2), height: Math.ceil(lines.length * lineHeight(text) + pad * 2), pad };
  }
  function decorate(g, text, x, y, line, align) {
    g.textAlign = align;
    if (text.shadow) {
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.75)'; g.shadowBlur = text.size / 8; g.shadowOffsetX = g.shadowOffsetY = text.size / 16;
      g.fillStyle = text.color; g.fillText(line, x, y);
      g.restore();
    }
    const ow = outlineOf(text);
    if (ow > 0) { g.lineWidth = ow; g.strokeStyle = text.outline || '#000000'; g.strokeText(line, x, y); }
    g.fillStyle = text.color;
    g.fillText(line, x, y);
  }
  // Compact layout (text.fit): the bitmap is only as large as the text block; the clip geometry places it.
  function drawFit(canvas, text) {
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    setup(g, text);
    const { lines, pad } = measure(text);
    if (text.boxAlpha > 0) {
      g.fillStyle = hex(text.box, text.boxAlpha);
      g.fillRect(0, 0, canvas.width, canvas.height);
    }
    const align = text.align || 'center';
    const x = align === 'left' ? pad : align === 'right' ? canvas.width - pad : canvas.width / 2;
    lines.forEach((line, i) => decorate(g, text, x, pad + lineHeight(text) * (i + 0.5), line, align));
  }
  // Legacy layout (full canvas): used by projects made before fonts and boxes existed.
  function drawFull(media, text) {
    const g = media.getContext('2d');
    g.clearRect(0, 0, media.width, media.height);
    setup(g, text);
    const lines = text.value.split('\n'), height = lineHeight(text);
    const top = text.subtitle ? media.height * 0.9 - (lines.length - 1) * height : (media.height - (lines.length - 1) * height) / 2;
    const align = text.align || 'center';
    const x = align === 'left' ? media.width * 0.03 : align === 'right' ? media.width * 0.97 : media.width / 2;
    if (text.boxAlpha > 0) {
      g.fillStyle = hex(text.box, text.boxAlpha);
      const w = Math.min(media.width * 0.94, Math.max(...lines.map(l => g.measureText(l).width)));
      const bx = align === 'left' ? x - 8 : align === 'right' ? x - w - 8 : x - w / 2 - 8;
      g.fillRect(bx, top - height / 2 - 4, w + 16, lines.length * height + 8);
    }
    lines.forEach((line, i) => {
      const y = top + i * height;
      g.textAlign = align;
      if (text.shadow) {
        g.save(); g.shadowColor = 'rgba(0,0,0,0.75)'; g.shadowBlur = text.size / 8; g.shadowOffsetX = g.shadowOffsetY = text.size / 16;
        g.fillStyle = text.color; g.fillText(line, x, y, media.width * 0.94); g.restore();
      }
      const ow = outlineOf(text);
      if (ow > 0) { g.lineWidth = ow; g.strokeStyle = text.outline || '#000000'; g.strokeText(line, x, y, media.width * 0.94); }
      g.fillStyle = text.color;
      g.fillText(line, x, y, media.width * 0.94);
    });
  }
  const draw = (media, text) => text.fit ? drawFit(media, text) : drawFull(media, text);

  // ---- SRT / VTT ----
  const clock = value => {
    const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(value.trim());
    if (!m) return null;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] || '0').padEnd(3, '0')) / 1000;
  };
  function parseSubtitles(source) {
    const cues = [];
    const blocks = String(source).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split('\n').filter((l, i, a) => !(l === '' && i === a.length - 1));
      const at = lines.findIndex(l => l.includes('-->'));
      if (at < 0 || /^(NOTE|STYLE|REGION)/.test(lines[0])) continue;
      const [a, rest] = lines[at].split('-->');
      const start = clock(a), end = clock((rest || '').trim().split(/\s+/)[0] || '');
      const text = lines.slice(at + 1).join('\n').replace(/<[^>]*>/g, '').trim();
      if (start === null || end === null || !text || end <= start) continue;
      cues.push({ start, end, text });
    }
    return cues;
  }
  const pad = (n, w) => String(n).padStart(w, '0');
  function stamp(seconds, comma) {
    const ms = Math.round(seconds * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${comma ? ',' : '.'}${pad(ms % 1000, 3)}`;
  }
  // A blank line ends a cue in SRT / VTT, so blank lines inside a text are dropped.
  const cueText = text => String(text).trim().replace(/\n(?:[ \t]*\n)+/g, '\n');
  const formatSrt = cues => cues.map((c, i) => `${i + 1}\n${stamp(c.start, true)} --> ${stamp(c.end, true)}\n${cueText(c.text)}\n`).join('\n');
  const formatVtt = cues => 'WEBVTT\n\n' + cues.map(c => `${stamp(c.start, false)} --> ${stamp(c.end, false)}\n${cueText(c.text)}\n`).join('\n');
  globalThis.HMPEditorText = { FONTS, ANIMS, measure, draw, parseSubtitles, formatSrt, formatVtt, fontOf };
})();

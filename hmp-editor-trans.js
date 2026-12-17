/* Transitions between clips for the media editor. A clip with clip.trans = { type, dur, ease } reveals itself over the first
 * `dur` seconds on top of whatever is below it. The editor hands compose() two pictures of the same size:
 *   a = the frame before the clip was drawn, b = the frame with the clip drawn over it.
 * compose() leaves the finished frame on ctx. Only 2-D canvas drawing is used, so preview and export are identical. */
(() => {
  'use strict';
  const TYPES = [
    ['dipblack', 'Fade through black'], ['dipwhite', 'Fade through white'],
    ['wiperight', 'Wipe left to right'], ['wipeleft', 'Wipe right to left'], ['wipedown', 'Wipe top to bottom'], ['wipeup', 'Wipe bottom to top'],
    ['wipediag', 'Wipe diagonal'],
    ['slideleft', 'Slide in from the right'], ['slideright', 'Slide in from the left'], ['slideup', 'Slide in from the bottom'], ['slidedown', 'Slide in from the top'],
    ['pushleft', 'Push left'], ['pushright', 'Push right'], ['pushup', 'Push up'], ['pushdown', 'Push down'],
    ['zoom', 'Zoom in'], ['iris', 'Iris (circle)'],
    ['blindsh', 'Blinds (horizontal)'], ['blindsv', 'Blinds (vertical)'], ['dissolve', 'Dissolve (blocks)'],
  ];
  const EASES = [['linear', 'Even speed'], ['in', 'Start slowly'], ['out', 'End slowly'], ['inout', 'Smooth start and end']];
  const BLINDS = 8;
  const ease = (name, t) => {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return name === 'in' ? t * t : name === 'out' ? 1 - (1 - t) * (1 - t) : name === 'inout' ? t * t * (3 - 2 * t) : t;
  };
  // Progress 0..1 (eased) for the time since the clip start, or null when the transition is over.
  const progress = (trans, since) => !trans || !(trans.dur > 0) || since >= trans.dur ? null : ease(trans.ease, Math.max(0, since) / trans.dur);
  const blockSize = W => Math.max(8, Math.round(W / 40));
  const revealHash = (bx, by) => ((Math.imul(bx, 73856093) ^ Math.imul(by, 19349663)) >>> 0) % 1000 / 1000;
  // Draw `a` only where the clip is NOT revealed yet: `build` adds the unrevealed rectangles (or a hole) to a path.
  function keepOld(ctx, a, W, H, build, evenodd) {
    ctx.save();
    ctx.beginPath();
    build(ctx);
    ctx.clip(evenodd ? 'evenodd' : 'nonzero');
    ctx.drawImage(a, 0, 0);
    ctx.restore();
  }
  function compose(ctx, W, H, a, b, type, p) {
    ctx.save();
    ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
    const R = Math.round;
    switch (type) {
      case 'dipblack': case 'dipwhite': {
        const color = type === 'dipblack' ? '#000' : '#fff';
        ctx.fillStyle = color;
        if (p < 0.5) { ctx.drawImage(a, 0, 0); ctx.globalAlpha = p * 2; ctx.fillRect(0, 0, W, H); }
        else { ctx.fillRect(0, 0, W, H); ctx.globalAlpha = (p - 0.5) * 2; ctx.drawImage(b, 0, 0); }
        break;
      }
      case 'wiperight': keepOld(ctx, a, W, H, c => c.rect(R(p * W), 0, W, H)); break;
      case 'wipeleft': keepOld(ctx, a, W, H, c => c.rect(0, 0, W - R(p * W), H)); break;
      case 'wipedown': keepOld(ctx, a, W, H, c => c.rect(0, R(p * H), W, H)); break;
      case 'wipeup': keepOld(ctx, a, W, H, c => c.rect(0, 0, W, H - R(p * H))); break;
      case 'wipediag': {
        // Revealed where x/W + y/H <= 2p (a diagonal edge moving from the top-left corner to the bottom-right corner).
        const s = 2 * p;
        keepOld(ctx, a, W, H, c => { c.rect(0, 0, W, H); c.moveTo(0, 0); c.lineTo(Math.min(1, s) * W, 0); c.lineTo(Math.min(1, s) * W, Math.max(0, s - 1) * H); c.lineTo(Math.max(0, s - 1) * W, Math.min(1, s) * H); c.lineTo(0, Math.min(1, s) * H); c.closePath(); }, true);
        break;
      }
      case 'slideleft': ctx.drawImage(a, 0, 0); ctx.drawImage(b, W - R(p * W), 0); break;
      case 'slideright': ctx.drawImage(a, 0, 0); ctx.drawImage(b, -(W - R(p * W)), 0); break;
      case 'slideup': ctx.drawImage(a, 0, 0); ctx.drawImage(b, 0, H - R(p * H)); break;
      case 'slidedown': ctx.drawImage(a, 0, 0); ctx.drawImage(b, 0, -(H - R(p * H))); break;
      case 'pushleft': { const o = R(p * W); ctx.drawImage(a, -o, 0); ctx.drawImage(b, W - o, 0); break; }
      case 'pushright': { const o = R(p * W); ctx.drawImage(a, o, 0); ctx.drawImage(b, o - W, 0); break; }
      case 'pushup': { const o = R(p * H); ctx.drawImage(a, 0, -o); ctx.drawImage(b, 0, H - o); break; }
      case 'pushdown': { const o = R(p * H); ctx.drawImage(a, 0, o); ctx.drawImage(b, 0, o - H); break; }
      case 'zoom': {
        const w = R(W * p), h = R(H * p);
        ctx.drawImage(a, 0, 0);
        if (w > 0 && h > 0) ctx.drawImage(b, R((W - w) / 2), R((H - h) / 2), w, h);
        break;
      }
      case 'iris': keepOld(ctx, a, W, H, c => { c.rect(0, 0, W, H); c.moveTo(W / 2 + p * Math.hypot(W, H) / 2, H / 2); c.arc(W / 2, H / 2, p * Math.hypot(W, H) / 2, 0, Math.PI * 2); }, true); break;
      case 'blindsh': {
        const sh = Math.ceil(H / BLINDS), keep = sh - R(p * sh);
        keepOld(ctx, a, W, H, c => { for (let i = 0; i < BLINDS; i++) c.rect(0, i * sh + sh - keep, W, keep); });
        break;
      }
      case 'blindsv': {
        const sw = Math.ceil(W / BLINDS), keep = sw - R(p * sw);
        keepOld(ctx, a, W, H, c => { for (let i = 0; i < BLINDS; i++) c.rect(i * sw + sw - keep, 0, keep, H); });
        break;
      }
      case 'dissolve': {
        const size = blockSize(W);
        keepOld(ctx, a, W, H, c => {
          for (let by = 0, row = 0; by < H; by += size, row++) for (let bx = 0, col = 0; bx < W; bx += size, col++) if (revealHash(col, row) >= p) c.rect(bx, by, size, size);
        });
        break;
      }
      default: break;
    }
    ctx.restore();
  }
  globalThis.HMPEditorTrans = { TYPES, EASES, ease, progress, compose, blockSize, revealHash, BLINDS };
})();

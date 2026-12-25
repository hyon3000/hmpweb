// Save As > TXT (text only) for RTF. Streams the file part by part, so memory stays flat for huge files.
// Formatting, pictures and table borders are not kept; table cells are separated by tabs. Own MIT code.
import {RtfParser, blockText} from './rtf-parser.mjs?v=0e5c560c';
import {newTables} from './rtf-tables.mjs';

const READ = 327680;

export async function writeRtfText(file, write, signal) {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  let i = 0;
  while (i < head.length && head[i] <= 32) i++;
  if (file.size === 0 || String.fromCharCode(...head.subarray(i, i + 5)) !== '{\\rtf') {
    // Not an RTF document: write its text as it is.
    const reader = file.stream().pipeThrough(new TextDecoderStream('utf-8')).getReader();
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      if (value) await write(value);
    }
    return;
  }
  const T = newTables();
  let out = '';
  const sink = b => {
    if (b.t === 'pb') out += '\f\n';
    else if (b.t === 'row') out += b.cells.map(c => c.bl.map(blockText).join(' ')).join('\t') + '\n';
    else out += (b.lb ? b.lb + ' ' : '') + blockText(b) + '\n';
  };
  let snap = null, pos = 0;
  for (;;) {
    if (signal?.aborted) throw signal.reason ?? Error('aborted');
    const p = RtfParser.restore(snap, pos, {T, collect: true, plain: true, sink});
    let q = pos, r = 0;
    while (q < file.size) {
      const n = Math.min(READ, file.size - q);
      const u8 = new Uint8Array(await file.slice(q, q + n).arrayBuffer());
      r = p.feed(u8, 0, u8.length, q);
      if (r) break;
      q += u8.length;
    }
    if (r === 1) {
      p.finishWindow(p.boundaryAbs);
      snap = p.snapshot();
      pos = p.boundaryAbs;
    } else {
      p.finish();
      break;
    }
    if (out.length > 65536) { await write(out); out = ''; }
  }
  if (out) await write(out);
}

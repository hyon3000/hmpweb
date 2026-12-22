/* Compute per-clip audio edits without blocking the editor. */
'use strict';
importScripts('./hmp-v120-stretch.js', './hmp-editor-curves.js?v=2b9f1bd5');

self.onmessage = ({ data }) => {
  try {
    const { planes, sampleRate, stretch, pitch, frames, curves } = data;
    const envelope = curves?.speed?.length || curves?.pitch?.length;
    const integral = HMPEditCurves.integral(curves?.speed);
    const timing = envelope ? {
      frames,
      position: frame => planes[0].length * integral.at(frame / frames) / integral.mean,
      pitch: frame => 2 ** (HMPEditCurves.value(curves.pitch, frame / frames, pitch) / 12),
    } : undefined;
    const processor = new HMPMediaStretch(planes, sampleRate, 0, 1 / stretch, pitch, timing);
    const output = planes.map(() => new Float32Array(frames));
    for (let offset = 0; offset < frames; offset += 16384) {
      const block = processor.read(Math.min(16384, frames - offset));
      for (let ch = 0; ch < output.length; ch++) output[ch].set(block[ch], offset);
    }
    postMessage({ output }, output.map(channel => channel.buffer));
  } catch (error) {
    postMessage({ error: error.message });
  }
};

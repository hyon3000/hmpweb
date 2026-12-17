/* Encode each project frame on the timeline clock and stream one WebM cluster at a time. */
(() => {
  'use strict';
  const RATE = 48000;
  const AUDIO_PACKET = RATE / 50;
  const text = new TextEncoder();
  const hex = id => Uint8Array.from(id.match(/../g), byte => parseInt(byte, 16));

  function number(value, width = Math.max(1, Math.ceil(Math.log2(value + 1) / 8))) {
    const bytes = new Uint8Array(width);
    for (let i = width - 1; i >= 0; i--) {
      bytes[i] = value & 255;
      value = Math.floor(value / 256);
    }
    return bytes;
  }

  function size(value) {
    let width = 1;
    while (value >= 2 ** (7 * width) - 1) width++;
    const bytes = number(value, width);
    bytes[0] |= 1 << (8 - width);
    return bytes;
  }

  function ebml(id, ...values) {
    const length = values.reduce((sum, value) => sum + value.byteLength, 0);
    return new Blob([hex(id), size(length), ...values]);
  }

  function real(value) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, value);
    return bytes;
  }

  function uint(id, value) { return ebml(id, number(value)); }
  function string(id, value) { return ebml(id, text.encode(value)); }
  function container(id, ...items) {
    const length = items.reduce((sum, item) => sum + item.size, 0);
    return new Blob([hex(id), size(length), ...items]);
  }

  function opusHead() {
    const bytes = new Uint8Array(19);
    bytes.set(text.encode('OpusHead'));
    const view = new DataView(bytes.buffer);
    view.setUint8(8, 1);
    view.setUint8(9, 2);
    view.setUint16(10, 312, true);
    view.setUint32(12, RATE, true);
    return bytes;
  }

  function opusPrivate(description) {
    if (!description || description.byteLength < 19) return opusHead();
    return ArrayBuffer.isView(description)
      ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description);
  }

  function preSkip(privateData) {
    return new DataView(privateData.buffer, privateData.byteOffset).getUint16(10, true);
  }

  function header(config, audio, duration, description) {
    const tracks = [container('ae', uint('d7', 1), uint('73c5', 1), uint('83', 1), uint('9c', 0),
      string('86', config.codec === 'vp8' ? 'V_VP8' : 'V_VP9'),
      container('e0', uint('b0', config.width), uint('ba', config.height)))];
    if (audio) {
      const privateData = opusPrivate(description);
      tracks.push(container('ae', uint('d7', 2), uint('73c5', 2), uint('83', 2), uint('9c', 0), string('86', 'A_OPUS'),
        ebml('63a2', privateData), uint('56aa', Math.round(preSkip(privateData) * 1e9 / RATE)), uint('56bb', 80000000),
        container('e1', ebml('b5', real(RATE)), uint('9f', 2))));
    }
    return new Blob([
      container('1a45dfa3', uint('4286', 1), uint('42f7', 1), uint('42f2', 4), uint('42f3', 8),
        string('4282', 'webm'), uint('4287', 4), uint('4285', 2)),
      hex('1853806701ffffffffffffff'),
      container('1549a966', uint('2ad7b1', 1000000), ebml('4489', real(duration * 1000)), string('4d80', 'HMP'), string('5741', 'HMP')),
      container('1654ae6b', ...tracks),
    ]);
  }

  function packet(chunk, track) {
    const bytes = new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    return { bytes, time: Math.max(0, Math.round(chunk.timestamp / 1000)), track, key: chunk.type === 'key' };
  }

  function cluster(packets) {
    packets.sort((a, b) => a.time - b.time || a.track - b.track);
    const start = packets[0].time;
    const blocks = packets.map(p => {
      const time = p.time - start;
      if (p.padding) {
        return container('a0', ebml('a1', Uint8Array.of(0x80 | p.track, time >> 8, time & 255, 0), p.bytes),
          ebml('75a2', number(p.padding, 4)));
      }
      return ebml('a3', Uint8Array.of(0x80 | p.track, time >> 8, time & 255, p.key ? 0x80 : 0), p.bytes);
    });
    return container('1f43b675', uint('e7', start), ...blocks);
  }

  async function configs(canvas, fps, audio, bitrate) {
    if (!globalThis.VideoEncoder || !globalThis.VideoFrame || (audio && (!globalThis.AudioEncoder || !globalThis.AudioData))) {
      throw new Error('Frame-accurate WebM export requires a browser with WebCodecs video and Opus encoding.');
    }
    const base = { width: canvas.width, height: canvas.height, framerate: fps, bitrate: bitrate || 6000000, latencyMode: 'realtime' };
    for (const codec of ['vp8', 'vp09.00.10.08']) {
      const video = { ...base, codec };
      if (!(await VideoEncoder.isConfigSupported(video)).supported) continue;
      const sound = audio ? { codec: 'opus', sampleRate: RATE, numberOfChannels: 2, bitrate: 160000 } : null;
      if (sound && !(await AudioEncoder.isConfigSupported(sound)).supported) throw new Error('Opus encoding is unavailable in this browser.');
      return { video, sound };
    }
    throw new Error('This browser cannot encode a WebM video of this size.');
  }

  async function encode({ sink, canvas, fps, duration, draw, renderAudio, signal, progress, bitrate }) {
    const configuration = await configs(canvas, fps, !!renderAudio, bitrate);
    signal.throwIfAborted();
    const totalFrames = Math.max(1, Math.ceil(duration * fps - 1e-8));
    const totalSamples = Math.max(1, Math.ceil(duration * RATE - 1e-7));
    let videoPackets = [], soundPackets = [], fault, description, sound, wake;
    let audioOffset = 0, received = 0;
    const error = reason => { fault = reason; wake?.(); };
    const video = new VideoEncoder({ output: chunk => videoPackets.push(packet(chunk, 1)), error });
    video.ondequeue = () => wake?.();
    const close = encoder => { if (encoder && encoder.state !== 'closed') encoder.close(); };
    const abort = () => { close(video); close(sound); wake?.(); };
    signal.addEventListener('abort', abort, { once: true });
    async function until(ready) {
      while (!ready()) {
        signal.throwIfAborted();
        if (fault) throw fault;
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('The encoder stopped delivering media.')), 15000);
          wake = () => { clearTimeout(timeout); resolve(); };
        }).finally(() => { wake = null; });
      }
    }
    try {
      video.configure(configuration.video);
      if (configuration.sound) {
        sound = new AudioEncoder({ output(chunk, metadata) {
          description ??= metadata?.decoderConfig?.description;
          soundPackets.push(packet(chunk, 2));
          received++;
          wake?.();
        }, error });
        sound.configure(configuration.sound);
      }
      progress(0);
      for (let start = 0; start < totalFrames; start += fps) {
        const finish = Math.min(start + fps, totalFrames);
        for (let index = start; index < finish; index++) {
          await until(() => video.encodeQueueSize < 4);
          signal.throwIfAborted();
          if (fault) throw fault;
          const t = index / fps;
          await draw(t);
          signal.throwIfAborted();
          const timestamp = Math.round(t * 1e6);
          const durationUs = Math.round(Math.min(duration, (index + 1) / fps) * 1e6) - timestamp;
          const frame = new VideoFrame(canvas, { timestamp, duration: Math.max(1, durationUs) });
          try { video.encode(frame, { keyFrame: index === start }); }
          finally { frame.close(); }
        }
        const last = finish === totalFrames;
        const end = last ? totalSamples : Math.round(finish / fps * RATE);
        if (sound && audioOffset < totalSamples) {
          // Keep a packet of lookahead. Flushing Opus at every cluster writes extra packets
          // with duplicate timestamps and resets the codec delay at the boundary.
          const next = Math.min(totalSamples, end + AUDIO_PACKET);
          const length = next - audioOffset;
          const buffer = await renderAudio(audioOffset, length);
          signal.throwIfAborted();
          if (fault) throw fault;
          for (let i = 0; i < length; i += AUDIO_PACKET) {
            const count = Math.min(AUDIO_PACKET, length - i);
            const data = new Float32Array(count * 2);
            data.set(buffer[0].subarray(i, i + count));
            data.set(buffer[1].subarray(i, i + count), count);
            const frame = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: count,
              numberOfChannels: 2, timestamp: Math.round((audioOffset + i) * 1e6 / RATE), data });
            try { sound.encode(frame); }
            finally { frame.close(); }
          }
          audioOffset = next;
        }
        await Promise.all([video.flush(), last ? sound?.flush() : undefined]);
        signal.throwIfAborted();
        if (fault) throw fault;
        if (videoPackets.length !== finish - start ||
            videoPackets.some((p, i) => p.time !== Math.round((start + i) * 1000 / fps))) {
          throw new Error('The video encoder did not return every timeline frame in order.');
        }
        const packets = videoPackets;
        if (sound) {
          if (!last) await until(() => received >= end / AUDIO_PACKET);
          const count = last ? soundPackets.length : RATE / AUDIO_PACKET;
          if (last && count) {
            const padding = received * AUDIO_PACKET - preSkip(opusPrivate(description)) - totalSamples;
            soundPackets[count - 1].padding = Math.round(Math.max(0, padding) * 1e9 / RATE);
          }
          packets.push(...soundPackets.splice(0, count));
        }
        if (start === 0) await sink.write(header(configuration.video, !!sound, duration, description));
        await sink.write(cluster(packets));
        videoPackets = [];
        progress(finish / totalFrames);
      }
    } catch (reason) {
      signal.throwIfAborted();
      throw fault || reason;
    } finally {
      signal.removeEventListener('abort', abort);
      abort();
    }
  }

  globalThis.HMPEditorWebM = { encode };
})();

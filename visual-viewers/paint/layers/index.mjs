// Paint layer library: separate a picture into layers, combine photos, turn animation frames into layers and back, export layers.
// Pure functions on pictures { width, height, data: Uint8ClampedArray RGBA, straight alpha }; layers are Paint's plain layer objects
// { name, x, y, width, height, data, opacity, visible, blend }. Every function takes an options object that may carry { signal, onProgress }.
export { separateColors, separateTones, separateObjects, separateTiles } from './separate.mjs?v=2d346bb5';
export { decompose, compose, channelNames, MODES as CHANNEL_MODES } from './channels.mjs?v=6690c8be';
export { extractSubject, decontaminate } from './subject.mjs?v=f9f85c89';
export { colorRange, RANGES as COLOR_RANGES } from './select.mjs?v=cd80cfc7';
export { align, applyAlign } from './align.mjs?v=28f2121c';
export { focusStack, exposureFusion, stackMedian, stackMean } from './stack.mjs?v=f57cb220';
export { framesToLayers, layersToAnimation } from './frames.mjs?v=dbdcecd3';
export { exportLayers, safeName } from './export.mjs?v=2fe88959';

// What Paint can show in its menus (Layer > Separate / Combine). `needs` says what the user must give; `out` what comes back.
export const OPERATIONS = Object.freeze([
  { id: 'separateColors', group: 'Separate', name: 'Separate by color…', needs: 'picture', out: 'layers', params: [['count', 'int', 6, 2, 64], ['method', 'choice', 'median-cut', ['median-cut', 'k-means']], ['smoothEdges', 'bool', true], ['minArea', 'int', 0, 0, 100000]] },
  { id: 'separateTones', group: 'Separate', name: 'Separate shadows, midtones and highlights', needs: 'picture', out: 'layers', params: [['bands', 'int', 3, 2, 9]] },
  { id: 'separateObjects', group: 'Separate', name: 'Separate objects…', needs: 'picture', out: 'layers', params: [['alphaThreshold', 'int', 8, 0, 254], ['background', 'choice', 'auto', ['auto']], ['tolerance', 'int', 32, 0, 255], ['minArea', 'int', 16, 1, 100000]] },
  { id: 'separateTiles', group: 'Separate', name: 'Cut into tiles…', needs: 'picture', out: 'layers', params: [['rows', 'int', 2, 1, 64], ['cols', 'int', 2, 1, 64], ['overlap', 'int', 0, 0, 500]] },
  { id: 'decompose', group: 'Separate', name: 'Split channels…', needs: 'picture', out: 'layers', params: [['mode', 'choice', 'rgb', ['rgb', 'rgba', 'hsv', 'hsl', 'lab', 'cmyk', 'ycbcr', 'alpha']]] },
  { id: 'compose', group: 'Combine', name: 'Join channels…', needs: 'layers', out: 'picture', params: [['mode', 'choice', 'rgb', ['rgb', 'rgba', 'hsv', 'hsl', 'lab', 'cmyk', 'ycbcr', 'alpha']]] },
  { id: 'extractSubject', group: 'Select', name: 'Select subject', needs: 'picture (+ optional box / marks)', out: 'mask', params: [['iterations', 'int', 4, 1, 12], ['edgeRefine', 'bool', true]] },
  { id: 'decontaminate', group: 'Select', name: 'Clean edge colors', needs: 'picture + mask', out: 'picture', params: [['amount', 'number', 1, 0, 1]] },
  { id: 'colorRange', group: 'Select', name: 'Select color range…', needs: 'picture', out: 'mask', params: [['fuzziness', 'int', 40, 0, 200], ['range', 'choice', 'none', ['none', 'shadows', 'midtones', 'highlights', 'skin']]] },
  { id: 'align', group: 'Combine', name: 'Auto-align layers…', needs: 'layers', out: 'transforms', params: [['allow', 'choice', 'move+rotate', ['move', 'move+rotate', 'move+rotate+scale']]] },
  { id: 'focusStack', group: 'Combine', name: 'Focus stack (sharpest parts)', needs: 'layers', out: 'picture', params: [['radius', 'number', 4, 1, 30], ['smoothness', 'number', 3, 0, 20]] },
  { id: 'exposureFusion', group: 'Combine', name: 'Merge exposures (HDR look)', needs: 'layers', out: 'picture', params: [['contrast', 'number', 1, 0, 3], ['saturation', 'number', 1, 0, 3], ['exposure', 'number', 1, 0, 3]] },
  { id: 'stackMedian', group: 'Combine', name: 'Remove moving things (median stack)', needs: 'layers', out: 'picture', params: [] },
  { id: 'stackMean', group: 'Combine', name: 'Reduce noise (average stack)', needs: 'layers', out: 'picture', params: [] },
  { id: 'framesToLayers', group: 'Animation', name: 'Open animation frames as layers', needs: 'file', out: 'layers', params: [] },
  { id: 'layersToAnimation', group: 'Animation', name: 'Save layers as animation…', needs: 'layers', out: 'file', params: [['format', 'choice', 'gif', ['gif', 'apng']], ['loop', 'int', 0, 0, 1000]] },
  { id: 'exportLayers', group: 'Animation', name: 'Export layers as PNG files (zip)', needs: 'layers', out: 'file', params: [['trim', 'bool', false]] },
]);

/* Shared keyframe and frequency-response control for the media editor. */
(() => {
  'use strict';
  const { clamp, value } = globalThis.HMPEditCurves;
  const ns = 'http://www.w3.org/2000/svg';
  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const svgNode = (name, attrs) => {
    const node = document.createElementNS(ns, name);
    for (const [key, v] of Object.entries(attrs)) node.setAttribute(key, v);
    return node;
  };

  function graph(host, options) {
    const svg = svgNode('svg', { viewBox: '0 0 320 118', 'aria-hidden': 'true' });
    const coordinate = make('input', { type: 'number' });
    const amount = make('input', { type: 'number' });
    const coordinateLabel = make('label'), amountLabel = make('label');
    const point = make('select', { ariaLabel: 'Keyframe' });
    const set = make('button', { type: 'button', textContent: 'Set point' });
    const drop = make('button', { type: 'button', textContent: 'Delete point' });
    const clear = make('button', { type: 'button', textContent: 'Clear graph' });
    const form = make('div', { className: 'ed-fields' });
    form.append(coordinateLabel, amountLabel);
    const actions = make('div', { className: 'ed-actions' });
    actions.append(point, set, drop, clear);
    for (const node of [coordinate, amount, point, set, drop, clear]) node.dataset.edMutate = '';
    host.classList.add('ed-graph');
    host.append(svg, form, actions);
    let spec, points = [], chosen = -1, dragging = false;
    const px = x => 9 + 302 * x;
    const py = y => 109 - 100 * clamp((y - spec.min) / (spec.max - spec.min), 0, 1);
    const tidy = num => +num.toFixed(4);

    function render() {
      if (!spec) return;
      const line = [{ x: 0, y: value(points, 0, spec.base) }, ...points,
        { x: 1, y: value(points, 1, spec.base) }];
      svg.replaceChildren(...[0, .25, .5, .75, 1].flatMap(x => [
        svgNode('line', { x1: px(x), y1: 9, x2: px(x), y2: 109, class: 'ed-gridline' }),
        svgNode('line', { x1: 9, y1: 9 + x * 100, x2: 311, y2: 9 + x * 100, class: 'ed-gridline' }),
      ]), svgNode('polyline', { points: line.map(({ x, y }) => `${px(x)},${py(y)}`).join(' ') }));
      points.forEach(({ x, y }, index) => svg.append(svgNode('circle', {
        cx: px(x), cy: py(y), r: index === chosen ? 5 : 4, 'data-index': index,
        class: index === chosen ? 'ed-chosen' : '',
      })));
      point.replaceChildren(make('option', { value: '-1', textContent: 'New point' }), ...points.map((p, index) =>
        make('option', { value: String(index), textContent: String(tidy(spec.toDisplay(p.x))) })));
      point.value = String(chosen);
      drop.disabled = options.busy() || chosen < 0;
      clear.disabled = options.busy() || !points.length;
    }

    function showPoint(fraction = spec.position ?? 0) {
      coordinate.value = tidy(spec.toDisplay(points[chosen]?.x ?? fraction));
      amount.value = tidy(points[chosen]?.y ?? value(points, fraction, spec.base));
    }

    function apply(x, y, index) {
      const next = points.slice();
      if (index < 0) index = next.findIndex(p => Math.abs(p.x - x) < 0.0001);
      if (index >= 0) next.splice(index, 1);
      const same = next.findIndex(p => Math.abs(p.x - x) < 0.0001);
      if (same >= 0) next.splice(same, 1);
      const entry = { x, y };
      next.push(entry);
      next.sort((a, b) => a.x - b.x);
      changed(next, next.indexOf(entry));
    }

    function changed(next, index) {
      points = next;
      chosen = index;
      options.change(next, dragging);
      render();
      showPoint();
    }

    function fromPointer(event, index) {
      const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
      const x = clamp((local.x - 9) / 302, 0, 1);
      const y = spec.min + (spec.max - spec.min) * clamp((109 - local.y) / 100, 0, 1);
      apply(x, tidy(y), index);
    }

    svg.onpointerdown = event => {
      if (!spec || options.busy() || event.button !== 0) return;
      const index = Number(event.target.dataset.index ?? -1);
      dragging = true;
      svg.setPointerCapture(event.pointerId);
      if (index < 0) fromPointer(event, index);
      else { chosen = index; render(); showPoint(); }
    };
    svg.onpointermove = event => { if (dragging && svg.hasPointerCapture(event.pointerId)) fromPointer(event, chosen); };
    svg.onlostpointercapture = () => {
      if (!dragging) return;
      dragging = false;
      options.change(points, false);
    };
    point.onchange = () => { chosen = Number(point.value); render(); showPoint(); };
    set.onclick = () => {
      if (options.busy() || !Number.isFinite(coordinate.valueAsNumber) || !Number.isFinite(amount.valueAsNumber)) return;
      apply(clamp(spec.fromDisplay(coordinate.valueAsNumber), 0, 1), clamp(amount.valueAsNumber, spec.min, spec.max), chosen);
    };
    drop.onclick = () => { if (!options.busy() && chosen >= 0) changed(points.filter((_, index) => index !== chosen), -1); };
    clear.onclick = () => { if (!options.busy()) changed([], -1); };

    return { show(nextSpec, nextPoints, reset) {
      if (dragging) return;
      spec = nextSpec;
      points = nextPoints || [];
      if (reset || chosen >= points.length) chosen = -1;
      coordinateLabel.replaceChildren(spec.xlabel, coordinate);
      amountLabel.replaceChildren(spec.ylabel, amount);
      Object.assign(coordinate, { min: spec.toDisplay(0), max: spec.toDisplay(1), step: 'any' });
      Object.assign(amount, { min: spec.min, max: spec.max, step: 'any' });
      render();
      showPoint();
    } };
  }
  globalThis.HMPEditorGraph = graph;
})();

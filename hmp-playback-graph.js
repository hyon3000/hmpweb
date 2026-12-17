/* Time curves for the main player's settings dialogs. */
(() => {
    'use strict';
    const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

    // Step and smooth curves (points with m='s'/'c') are turned into dense linear points by HMPVideoFx.norm,
    // the same code the export uses, so preview and Save As evaluate the identical curve.
    const flatCache = new WeakMap();
    function flat(points) {
        if (!points?.length) return points;
        let f = flatCache.get(points);
        if (!f) {
            f = points.some(p => p.m === 's' || p.m === 'c') && globalThis.HMPVideoFx?.norm ? globalThis.HMPVideoFx.norm(points) : points;
            flatCache.set(points, f);
        }
        return f;
    }
    function value(points, x, base) {
        points = flat(points);
        if (!points?.length) return base;
        const first = points[0], last = points.at(-1);
        if (x <= first.x) return first.y;
        if (x >= last.x) return last.y;
        let low = 0, high = points.length - 1;
        while (high - low > 1) {
            const mid = (low + high) >> 1;
            if (points[mid].x <= x) low = mid;
            else high = mid;
        }
        const a = points[low], b = points[high];
        return a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
    }

    function create(host, { change, busy }) {
        host.innerHTML = '<svg viewBox="0 0 320 120" role="img" aria-label="Time curve"><path class="ed-gridline" d="M10 10H310V110H10ZM85 10V110M160 10V110M235 10V110M10 60H310"></path><polyline></polyline><g></g></svg><div class="ed-fields"><label><span></span> <input type="number" step="any"></label><label><span></span> <input type="number" step="any"></label></div><div class="ed-actions"><button type="button">Set point</button><button type="button">Delete point</button><button type="button">Clear graph</button></div>';
        const svg = host.querySelector('svg'), line = svg.querySelector('polyline'), dots = svg.querySelector('g');
        const [time, amount] = host.querySelectorAll('input'), [set, drop, clear] = host.querySelectorAll('button');
        let spec, points = [], selected, pointer, press, lastClick, modified, shape = '';
        const shapeBox = document.createElement('label'), shapeSel = document.createElement('select'), shapeName = document.createElement('span');
        shapeName.textContent = 'Shape';
        for (const [v, t] of [['', 'Linear'], ['s', 'Step (hold)'], ['c', 'Smooth']]) shapeSel.add(new Option(t, v));
        shapeBox.append(shapeName, ' ', shapeSel);
        host.querySelector('.ed-fields').append(shapeBox);
        shapeSel.onchange = () => {
            if (busy()) { shapeSel.value = shape; return; }
            shape = shapeSel.value;
            const was = selected;
            points = points.map(p => shape ? { x: p.x, y: p.y, m: shape } : { x: p.x, y: p.y });
            selected = was && points.find(p => p.x === was.x);
            change(points, false);
            draw();
        };
        function draw() {
            const pixel = p => [10 + 300 * p.x, 110 - 100 * (p.y - spec.min) / (spec.max - spec.min)];
            line.setAttribute('points', [{ x: 0, y: value(points, 0, spec.base) }, ...flat(points), { x: 1, y: value(points, 1, spec.base) }].map(pixel).join(' '));
            dots.replaceChildren(...points.map(p => {
                const dot = document.createElementNS(svg.namespaceURI, 'circle'), [x, y] = pixel(p);
                dot.setAttribute('cx', x); dot.setAttribute('cy', y); dot.setAttribute('r', 5);
                dot.dataset.x = p.x;
                if (p === selected) dot.classList.add('ed-chosen');
                return dot;
            }));
            const x = selected?.x ?? spec.position ?? 0;
            time.value = +spec.toDisplay(x).toFixed(4);
            amount.value = +(selected?.y ?? value(points, x, spec.base)).toFixed(4);
            drop.disabled = !selected;
            clear.disabled = !points.length;
        }
        function place(x, y) {
            if (busy()) return;
            const next = points.filter(p => p !== selected && Math.abs(p.x - x) > .0001);
            if (next.length >= 512) return;
            selected = shape ? { x, y, m: shape } : { x, y };
            points = [...next, selected].sort((a, b) => a.x - b.x);
            change(points, pointer !== undefined);
            draw();
        }
        function move(event) {
            const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
            place(clamp((p.x - 10) / 300, 0, 1), spec.min + (spec.max - spec.min) * clamp((110 - p.y) / 100, 0, 1));
        }
        svg.onpointerdown = event => {
            if (busy() || pointer !== undefined || event.button !== 0) return;
            const hit = points.find(p => p.x === Number(event.target.dataset.x));
            const now = performance.now();
            if (event.pointerType === 'mouse' && hit && lastClick?.point === hit &&
                now - lastClick.time < 500 && Math.hypot(event.clientX - lastClick.x, event.clientY - lastClick.y) < 6) {
                lastClick = undefined;
                selected = hit;
                remove(false);
                return;
            }
            lastClick = undefined;
            pointer = event.pointerId;
            press = { x: event.clientX, y: event.clientY, hit, type: event.pointerType };
            modified = false;
            svg.setPointerCapture(pointer);
            selected = hit;
            if (selected) draw();
            else { move(event); modified = true; }
        };
        svg.onpointermove = event => {
            if (pointer !== event.pointerId) return;
            if (!modified && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 3) return;
            modified = true;
            move(event);
        };
        svg.onlostpointercapture = event => {
            if (pointer !== event.pointerId) return;
            if (!modified && press.hit && press.type === 'mouse')
                lastClick = { point: press.hit, time: performance.now(), x: press.x, y: press.y };
            pointer = undefined;
            if (modified && !busy()) change(points, false);
        };
        set.onclick = () => {
            if (!Number.isFinite(time.valueAsNumber) || !Number.isFinite(amount.valueAsNumber)) return;
            selected = undefined;
            place(clamp(spec.fromDisplay(time.valueAsNumber), 0, 1), clamp(amount.valueAsNumber, spec.min, spec.max));
        };
        const remove = all => {
            if (busy()) return;
            points = all ? [] : points.filter(p => p !== selected);
            selected = undefined;
            change(points);
            draw();
        };
        drop.onclick = () => remove(false);
        clear.onclick = () => remove(true);
        return { show(options, initial) {
            spec = options;
            points = initial || [];
            shape = points[0]?.m || spec.shape || '';
            shapeSel.value = shape;
            selected = undefined;
            time.previousElementSibling.textContent = spec.xlabel;
            amount.previousElementSibling.textContent = spec.ylabel;
            draw();
        } };
    }
    // Integrate inverse speed on the source timeline, then invert the clock
    // when scheduling samples. Linear ramps in source time remain linear.
    function audioClock(duration, curves, speed, pitch) {
        const speedPoints = flat(curves.speed) || [];
        const knots = [...new Set([0, ...speedPoints.map(p => p.x), 1])];
        const segments = [];
        let elapsed = 0;
        for (let i = 1; i < knots.length; i++) {
            const start = knots[i - 1] * duration, end = knots[i] * duration;
            if (!(end > start)) continue;
            const initial = Math.max(.1, value(speedPoints, knots[i - 1], speed * 100) / 100);
            const final = Math.max(.1, value(speedPoints, knots[i], speed * 100) / 100);
            const slope = (final - initial) / (end - start);
            const length = Math.abs(final - initial) < 1e-8 ? (end - start) / initial : Math.log1p((final - initial) / initial) / slope;
            segments.push({ start, end, initial, slope, flat: Math.abs(final - initial) < 1e-8, at: elapsed, until: elapsed + length });
            elapsed += length;
        }
        function locate(t, edge) {
            let lo = 0, hi = segments.length - 1;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (segments[mid][edge] < t) lo = mid + 1;
                else hi = mid;
            }
            return segments[lo];
        }
        return {
            output(source) {
                const t = clamp(source, 0, duration), s = locate(t, 'end'), d = t - s.start;
                return s.at + (s.flat ? d / s.initial : Math.log1p(d * s.slope / s.initial) / s.slope);
            },
            source(output) {
                const t = clamp(output, 0, elapsed), s = locate(t, 'until'), d = t - s.at;
                return clamp(s.start + (s.flat ? d * s.initial : s.initial * Math.expm1(d * s.slope) / s.slope), s.start, s.end);
            },
            pitch(source) { return 2 ** (value(curves.pitch, clamp(source / duration, 0, 1), pitch) / 12); },
        };
    }

    globalThis.HMPPlaybackGraph = { create, value, audioClock };
})();

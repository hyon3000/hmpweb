/* Time curves for the main player's settings dialogs. */
(() => {
    'use strict';
    const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

    function value(points, x, base) {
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
        let spec, points = [], selected, pointer;
        function draw() {
            const pixel = p => [10 + 300 * p.x, 110 - 100 * (p.y - spec.min) / (spec.max - spec.min)];
            line.setAttribute('points', [{ x: 0, y: value(points, 0, spec.base) }, ...points, { x: 1, y: value(points, 1, spec.base) }].map(pixel).join(' '));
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
            selected = { x, y };
            points = [...next, selected].sort((a, b) => a.x - b.x);
            change(points);
            draw();
        }
        function move(event) {
            const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
            place(clamp((p.x - 10) / 300, 0, 1), spec.min + (spec.max - spec.min) * clamp((110 - p.y) / 100, 0, 1));
        }
        svg.onpointerdown = event => {
            if (busy() || pointer !== undefined || event.button !== 0) return;
            pointer = event.pointerId;
            svg.setPointerCapture(pointer);
            selected = points.find(p => p.x === Number(event.target.dataset.x));
            if (selected) draw();
            else move(event);
        };
        svg.onpointermove = event => { if (pointer === event.pointerId) move(event); };
        svg.onlostpointercapture = event => { if (pointer === event.pointerId) pointer = undefined; };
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
            selected = undefined;
            time.previousElementSibling.textContent = spec.xlabel;
            amount.previousElementSibling.textContent = spec.ylabel;
            draw();
        } };
    }
    globalThis.HMPPlaybackGraph = { create, value };
})();

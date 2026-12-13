import { pageSvgSize } from './mount-hwp-reader.mjs';
import { svgPagesToPdf } from './hwp-raster-pdf.mjs';
import { FULL_PDF_PAGE_SVG_LIMIT } from '../document-pdf-budget.mjs';

// Use a separate session so exporting does not change the reader's page or mode.
export async function exportHwpPdf(file, signal, progress = () => {}, write) {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./rhwp-body-worker.mjs', import.meta.url), { type: 'module' });
    let sequence = 0;
    function request(type, args) {
        signal.throwIfAborted();
        const id = ++sequence;
        return new Promise((resolve, reject) => {
            function finish(error, result) {
                clearTimeout(timer);
                signal.removeEventListener('abort', abort);
                worker.onmessage = worker.onerror = worker.onmessageerror = null;
                if (error) reject(error);
                else resolve(result);
            }
            const abort = () => finish(signal.reason);
            const opening = type === 'open-full-pdf';
            const operation = opening ? 'load the full document' : 'render a page';
            const timer = setTimeout(() => finish(Error('rHWP took too long to ' + operation + '.')), opening ? 90000 : 30000);
            signal.addEventListener('abort', abort, { once: true });
            worker.onmessage = ({ data }) => {
                if (data.id === id) finish(data.error ? Error(data.error) : null, data);
            };
            worker.onerror = e => finish(Error(e.message || 'rHWP worker failed.'));
            worker.onmessageerror = () => finish(Error('Could not read rHWP output.'));
            try { worker.postMessage({ id, type, ...args }); }
            catch (e) { finish(e); }
        });
    }
    try {
        const { pages } = await request('open-full-pdf', { file, staged: !!write });
        if (!Number.isSafeInteger(pages) || pages < 1) throw Error('rHWP returned an invalid page count.');
        async function* originalPages() {
            for (let n = 1; n <= pages; n++) {
                progress(n, pages);
                const { svg } = await request('page', { page: n });
                const limit = file.size > 8 * 1024 ** 2 ? FULL_PDF_PAGE_SVG_LIMIT : undefined;
                yield { svg, ...pageSvgSize(svg, limit) };
            }
        }
        return await svgPagesToPdf(originalPages(), signal, write);
    } finally {
        worker.terminate();
    }
}

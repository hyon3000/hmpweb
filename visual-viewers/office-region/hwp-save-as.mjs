import { pageSvgSize } from './page-svg-size.mjs?v=64fc4681';
import { workerRpc } from './worker-rpc.mjs?v=96ad73ac';
import { svgPagesToPdf } from './hwp-raster-pdf.mjs';
import { FULL_PDF_PAGE_SVG_LIMIT } from '../document-pdf-budget.mjs';

// Use a separate session so exporting does not change the reader's page or mode.
export async function exportHwpPdf(file, signal, progress = () => {}, write) {
    signal.throwIfAborted();
    // One worker request helper (worker-rpc.mjs); aborting rejects with signal.reason and stops the worker.
    const rpc = workerRpc(() => new Worker(new URL('./rhwp-body-worker.mjs?v=37c090f1', import.meta.url), { type: 'module' }), { name: 'rHWP' });
    const request = (type, args) => type === 'open-full-pdf'
        ? rpc.request(type, args, { signal, timeout: 90000, timeoutMessage: 'rHWP took too long to load the full document.' })
        : rpc.request(type, args, { signal, timeout: 30000, timeoutMessage: 'rHWP took too long to render a page.' });
    try {
        const { pages } = await request('open-full-pdf', { file });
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
        rpc.close();
    }
}

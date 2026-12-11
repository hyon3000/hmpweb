import { getDocument, GlobalWorkerOptions, PasswordResponses } from './vendor/pdfjs/build/pdf.mjs';

const assetUrl = path => new URL(`./vendor/pdfjs/${path}`, import.meta.url).href;
const workerUrl = assetUrl('build/pdf.worker.mjs');

function openError(error) {
    if (error?.name === 'PasswordException') {
        return error.code === PasswordResponses.NEED_PASSWORD
            ? 'This PDF is password protected.'
            : 'The PDF password is incorrect.';
    }
    if (error?.name === 'InvalidPDFException') return 'The file is not a valid PDF or is damaged.';
    return `Could not open the PDF${error?.message ? `: ${error.message}` : '.'}`;
}

export async function mountPdfFile(file, container) {
    if (!file?.arrayBuffer) throw new Error('Choose a local PDF file.');
    if (!file.size) throw new Error('The PDF file is empty.');

    let bytes;
    try {
        bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
        throw new Error('Could not read the local PDF file.', { cause: error });
    }

    const document = container.ownerDocument;
    const root = document.createElement('section');
    const controls = document.createElement('div');
    const previous = document.createElement('button');
    const next = document.createElement('button');
    const pageCount = document.createElement('span');
    const status = document.createElement('div');
    const viewport = document.createElement('div');

    root.setAttribute('aria-label', file.name || 'PDF viewer');
    root.style.cssText = 'display:flex;flex-direction:column;gap:.5rem;inline-size:100%;block-size:100%;min-block-size:0';
    controls.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:.5rem';
    viewport.style.cssText = 'flex:1 1 auto;overflow:auto;min-block-size:0';
    previous.type = next.type = 'button';
    previous.textContent = 'Previous page';
    next.textContent = 'Next page';
    status.setAttribute('role', 'status');
    status.style.textAlign = 'center';
    controls.append(previous, pageCount, next);
    root.append(controls, status, viewport);

    let loadingTask;
    let pdf;
    let renderTask;
    let canvas;
    let currentPage = 0;
    let busy = false;
    let disposed = false;
    let disposal;

    function cleanup() {
        if (disposed) return disposal;
        disposed = true;
        renderTask?.cancel();
        previous.onclick = next.onclick = null;
        root.remove();
        if (canvas) canvas.width = canvas.height = 0;
        canvas = undefined;
        pdf = undefined;
        disposal = loadingTask?.destroy().catch(error => console.error('PDF cleanup failed.', error));
        return disposal;
    }

    function updateControls() {
        previous.disabled = busy || currentPage <= 1;
        next.disabled = busy || currentPage >= pdf.numPages;
        pageCount.textContent = `${currentPage || 1} / ${pdf.numPages}`;
    }

    async function showPage(pageNumber) {
        if (disposed || busy || pageNumber < 1 || pageNumber > pdf.numPages) return;
        busy = true;
        updateControls();
        status.textContent = `Loading page ${pageNumber}…`;
        let page;
        let pendingCanvas;
        try {
            page = await pdf.getPage(pageNumber);
            if (disposed) return;

            const display = page.getViewport({ scale: 96 / 72 });
            // Bound the backing canvas while allowing any document page count.
            const scale = Math.min(document.defaultView?.devicePixelRatio || 1, 2,
                8192 / Math.max(display.width, display.height),
                Math.sqrt(16_777_216 / (display.width * display.height)));
            const renderViewport = page.getViewport({ scale: (96 / 72) * scale });
            pendingCanvas = document.createElement('canvas');
            pendingCanvas.width = Math.max(1, Math.floor(renderViewport.width));
            pendingCanvas.height = Math.max(1, Math.floor(renderViewport.height));
            pendingCanvas.style.cssText = `display:block;margin-inline:auto;width:${display.width}px;max-width:100%;height:auto;background:white`;
            pendingCanvas.setAttribute('role', 'img');
            pendingCanvas.setAttribute('aria-label', `PDF page ${pageNumber} of ${pdf.numPages}`);
            const canvasContext = pendingCanvas.getContext('2d', { alpha: false });
            if (!canvasContext) throw new Error('Could not create a PDF canvas.');

            renderTask = page.render({ canvasContext, viewport: renderViewport });
            await renderTask.promise;
            if (disposed) return;

            viewport.replaceChildren(pendingCanvas);
            if (canvas) canvas.width = canvas.height = 0;
            canvas = pendingCanvas;
            pendingCanvas = undefined;
            viewport.scrollTop = 0;
            currentPage = pageNumber;
            status.textContent = '';
        } catch (error) {
            if (!disposed) {
                status.textContent = `Could not display page ${pageNumber}${error?.message ? `: ${error.message}` : '.'}`;
            }
        } finally {
            renderTask = undefined;
            if (pendingCanvas) pendingCanvas.width = pendingCanvas.height = 0;
            if (!disposed) {
                page?.cleanup();
                busy = false;
                updateControls();
            }
        }
    }

    try {
        GlobalWorkerOptions.workerSrc = workerUrl;
        loadingTask = getDocument({
            data: bytes,
            cMapUrl: assetUrl('cmaps/'),
            cMapPacked: true,
            standardFontDataUrl: assetUrl('standard_fonts/'),
            wasmUrl: assetUrl('wasm/'),
            iccUrl: assetUrl('iccs/'),
            disableWorkerRendering: true,
            ownerDocument: document,
        });
        pdf = await loadingTask.promise;
    } catch (error) {
        await cleanup();
        throw new Error(openError(error), { cause: error });
    }

    previous.onclick = () => showPage(currentPage - 1);
    next.onclick = () => showPage(currentPage + 1);
    container.append(root);
    void showPage(1);
    return cleanup;
}

(globalThis.hmpVisualViewers ??= new Map()).set('pdf', mountPdfFile);

// Inspect a disk-backed PDF using PDF.js range reads. Keep the OPFS File
// intact until the download machinery has taken ownership of its snapshot.
export async function inspectStagedPdf(blob, signal, pdf, chunkSize) {
    signal.throwIfAborted();
    let closed = false, timer, requested = 0;
    const failure = Promise.withResolvers();
    const abort = () => failure.reject(signal.reason);
    const transport = new pdf.PDFDataRangeTransport(blob.size, new Uint8Array(), false);
    transport.requestDataRange = (start, end) => {
        if (closed) return;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 ||
            end > blob.size || end <= start) {
            failure.reject(Error('PDF validator requested an invalid file range.'));
            return;
        }
        // A damaged or unusual PDF can make PDF.js request the whole file
        // during xref recovery. Keep validation itself bounded.
        requested += end - start;
        if (end - start > 8 * 1024 ** 2 || requested > 32 * 1024 ** 2) {
            failure.reject(Error('PDF validation exceeded its metadata read budget.'));
            return;
        }
        blob.slice(start, end).arrayBuffer().then(bytes => {
            if (closed) return;
            if (bytes.byteLength !== end - start) throw Error('Could not read the staged PDF range.');
            transport.onDataRange(start, new Uint8Array(bytes));
        }).catch(failure.reject);
    };
    transport.abort = () => { closed = true; };
    const task = pdf.getDocument({
        range: transport, rangeChunkSize: chunkSize, disableStream: true,
        disableAutoFetch: true, isEvalSupported: false,
    });
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => failure.reject(Error('Staged PDF validation timed out.')), 30000);
    try {
        const doc = await Promise.race([task.promise, failure.promise]);
        if (!Number.isSafeInteger(doc.numPages) || doc.numPages < 1)
            throw Error('LibreOffice produced a PDF without pages.');
    } finally {
        closed = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        await task.destroy();
    }
}

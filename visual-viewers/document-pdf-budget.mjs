// This threshold selects disk-backed PDF output. It is not an input admission limit.
export const FULL_PDF_BUFFER_LIMIT = 32 * 1024 ** 2;
export const FULL_PDF_BLOCK_SIZE = 512 * 1024;
export const FULL_PDF_PAGE_SVG_LIMIT = 24 * 1024 ** 2;

export function validateFullPdfInput(file, signal) {
    signal?.throwIfAborted();
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1)
        throw Error('The document is empty or has an invalid size.');
}

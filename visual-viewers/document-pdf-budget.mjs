// Preview keeps its existing small budget. Full conversion still needs
// contiguous input/importer state, so allow only a bounded compatibility range.
export const FULL_PDF_BUFFER_LIMIT = 32 * 1024 ** 2;
export const FULL_PDF_INPUT_LIMIT = 64 * 1024 ** 2;
export const FULL_PDF_RESULT_LIMIT = 256 * 1024 ** 2;
export const FULL_PDF_BLOCK_SIZE = 512 * 1024;
export const FULL_PDF_PAGE_SVG_LIMIT = 24 * 1024 ** 2;
const EXPANDED_ZIP_BUDGET = 128 * 1024 ** 2;

export async function validateFullPdfInput(file, signal, previewLimit, staged = false) {
    signal?.throwIfAborted();
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1)
        throw Error('The document is empty.');
    if (file.size > FULL_PDF_INPUT_LIMIT)
        throw Error('Full PDF export supports inputs up to 64 MiB. This document can still be saved in its original format.');
    if (file.size > FULL_PDF_BUFFER_LIMIT && !staged)
        throw Error('Full PDF export above 32 MiB requires a disk-backed output destination.');
    if (file.size <= previewLimit) return;
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    signal?.throwIfAborted();
    const zip = signature[0] === 0x50 && signature[1] === 0x4B && signature[2] === 0x03 && signature[3] === 0x04;
    if (zip) {
        const { openZip } = await import('./office-region/xlsx-region.mjs');
        const directory = await openZip(file, signal);
        await directory.assertExpandedBudget(file.size > FULL_PDF_BUFFER_LIMIT ? 2 * EXPANDED_ZIP_BUDGET : EXPANDED_ZIP_BUDGET);
    }
}

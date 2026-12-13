// The cooperative Office iframe can only address its output in MEMFS. Pull
// one block at a time so neither the message queue nor the caller keeps a copy
// of the complete output.
export function receiveOfficePdf(write, send, finish, signal, chunkSize, maxBytes) {
    let length = 0, offset = 0, pending = 0, writing = false;
    function pull() {
        pending = Math.min(chunkSize, length - offset);
        send({ type: 'lo-pdf-read', offset, length: pending });
    }
    return message => {
        if (message.type === 'lo-pdf-start') {
            if (length || !Number.isSafeInteger(message.size) || message.size < 1 || message.size > maxBytes) {
                finish(Error('LibreOffice PDF output is empty or exceeds the 256 MiB staging budget.'));
            } else {
                length = message.size;
                pull();
            }
            return true;
        }
        if (message.type === 'lo-pdf-error') {
            finish(Error(message.error || 'Could not read the LibreOffice PDF in blocks.'));
            return true;
        }
        if (message.type !== 'lo-pdf-data') return false;
        const { bytes } = message;
        if (!length || !pending || writing || message.offset !== offset ||
            !(bytes instanceof ArrayBuffer) || bytes.byteLength !== pending) {
            finish(Error('LibreOffice returned an incomplete or misordered PDF block.'));
            return true;
        }
        writing = true;
        Promise.resolve().then(() => {
            signal.throwIfAborted();
            return write(new Uint8Array(bytes));
        }).then(() => {
            signal.throwIfAborted();
            offset += pending;
            pending = 0;
            writing = false;
            if (offset === length) finish(null, length);
            else pull();
        }).catch(finish);
        return true;
    };
}

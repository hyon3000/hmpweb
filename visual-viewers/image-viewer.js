(() => {
    'use strict';

    const mimeByExtension = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
        webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
    };
    const imageMimes = new Map(Object.values(mimeByExtension).map(mime => [mime, mime]));
    imageMimes.set('image/x-ms-bmp', 'image/bmp');
    imageMimes.set('image/x-bmp', 'image/bmp');
    imageMimes.set('image/x-tiff', 'image/tiff');

    function imageMime(file) {
        if (!file) return undefined;
        const extension = /\.([a-z]+)$/i.exec(file.name || '')?.[1].toLowerCase();
        return (Object.hasOwn(mimeByExtension, extension) && mimeByExtension[extension]) ||
            imageMimes.get((file.type || '').toLowerCase());
    }

    function isImageFile(file) {
        return Boolean(imageMime(file));
    }

    // Serialized into a Blob worker so TIFF also opens from a direct file:// page.
    function runTiffDecoder() {
        let buffer, pages;
        const supportedCompression = new Set([1, 3, 4, 5, 6, 7, 8, 32773, 32809, 32946]);
        const supportedColor = new Set([0, 1, 2, 3, 5]);

        self.onmessage = async ({ data: { file, page } }) => {
            try {
                if (file) {
                    buffer = await file.arrayBuffer();
                    const header = new DataView(buffer);
                    if (header.byteLength < 8) throw new Error('Incomplete TIFF header.');
                    const order = header.getUint16(0);
                    if ((order !== 0x4949 && order !== 0x4d4d) || header.getUint16(2, order === 0x4949) !== 42) {
                        throw new Error('Only classic TIFF files are supported.');
                    }
                    pages = self.UTIF.decode(buffer).filter(ifd => ifd.t256 && ifd.t257 &&
                        (ifd.t273 || ifd.t324) && !((ifd.t254?.[0] ?? 0) & 5) && ifd.t255?.[0] !== 2);
                    if (!pages.length) throw new Error('No displayable TIFF pages were found.');
                }
                const ifd = pages[page];
                const width = ifd.t256[0], height = ifd.t257[0];
                if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
                    width > 16384 || height > 16384 || width * height > 32000000) {
                    throw new Error('TIFF page exceeds the supported dimensions (16,384 pixels per side, 32 megapixels).');
                }
                const compression = ifd.t259?.[0] ?? 1;
                if (!supportedCompression.has(compression) || ifd.t284?.[0] === 2) {
                    throw new Error('This TIFF page uses an unsupported compression or planar layout.');
                }
                const offsets = ifd.t273 || ifd.t324;
                const lengths = ifd.t279 || ifd.t325;
                if (!lengths || !offsets.length || offsets.length !== lengths.length ||
                    offsets.some((offset, i) => offset < 8 || lengths[i] < 1 || offset + lengths[i] > buffer.byteLength)) {
                    throw new Error('TIFF page has invalid strip or tile data.');
                }
                const image = { ...ifd };
                if (compression === 32946) image.t259 = [8];
                self.UTIF.decodeImage(buffer, image, pages);
                if (!image.data?.length) throw new Error('TIFF page contains no pixel data.');
                if (!supportedColor.has(image.t262?.[0] ?? 2)) {
                    throw new Error('This TIFF page uses an unsupported color interpretation.');
                }
                const rgba = self.UTIF.toRGBA8(image);
                self.postMessage({ page, count: pages.length, width, height, pixels: rgba.buffer }, [rgba.buffer]);
            } catch (error) {
                self.postMessage({ error: error.message || 'Could not decode TIFF page.' });
            }
        };
    }

    function createTiffWorker() {
        const libraries = globalThis.hmpTiffLibraries;
        if (typeof libraries !== 'function') throw new Error('The local TIFF decoder could not be loaded.');
        const source = `(${libraries.toString()}).call(self);(\n${runTiffDecoder.toString()}\n)();`;
        const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        try {
            return new Worker(url);
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    async function mountImageFile(file, container) {
        const mime = imageMime(file);
        if (!mime) throw new TypeError('Unsupported image file.');
        const root = document.createElement('div');
        const viewport = document.createElement('div');
        Object.assign(root.style, {
            display: 'flex', flexDirection: 'column', width: '100%', height: '100%', color: 'inherit',
        });
        Object.assign(viewport.style, {
            flex: '1 1 0', minHeight: '0', minWidth: '0', display: 'grid', placeItems: 'center',
            gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)',
        });
        const tiff = mime === 'image/tiff';
        const surface = document.createElement(tiff ? 'canvas' : 'img');
        Object.assign(surface.style, {
            display: 'block', maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
        });
        if (tiff) {
            surface.setAttribute('role', 'img');
            surface.setAttribute('aria-label', file.name || 'TIFF image');
            surface.width = surface.height = 0;
        } else {
            surface.alt = file.name || 'Image';
        }
        viewport.append(surface);
        root.append(viewport);
        container.append(root);

        const controller = new AbortController();
        const { signal } = controller;
        let imageUrl, worker, pending, timeout;

        function closeWorker() {
            clearTimeout(timeout);
            worker?.terminate();
            worker = undefined;
        }

        function unmount() {
            if (signal.aborted) return;
            controller.abort();
            closeWorker();
            pending?.reject(signal.reason);
            pending = undefined;
            if (imageUrl) {
                surface.removeAttribute('src');
                URL.revokeObjectURL(imageUrl);
                imageUrl = undefined;
            }
            if (tiff) surface.width = surface.height = 0;
            root.remove();
        }

        function requestPage(page, sourceFile) {
            return new Promise((resolve, reject) => {
                pending = { resolve, reject };
                timeout = setTimeout(() => {
                    closeWorker();
                    pending = undefined;
                    reject(new Error('TIFF decoding timed out.'));
                }, 15000);
                try {
                    worker.postMessage({ page, file: sourceFile });
                } catch (error) {
                    clearTimeout(timeout);
                    pending = undefined;
                    reject(error);
                }
            });
        }

        async function openTiff() {
            worker = createTiffWorker();
            worker.onmessage = ({ data }) => {
                clearTimeout(timeout);
                const request = pending;
                pending = undefined;
                if (data.error) request?.reject(new Error(data.error));
                else request?.resolve(data);
            };
            worker.onerror = () => {
                closeWorker();
                pending?.reject(new Error('The TIFF decoder failed.'));
                pending = undefined;
            };
            const first = await requestPage(0, file);
            signal.throwIfAborted();
            const context = surface.getContext('2d');
            if (!context) throw new Error('Could not create a TIFF canvas.');
            function draw({ page, count, width, height, pixels }) {
                surface.width = width;
                surface.height = height;
                context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
                surface.setAttribute('aria-label', `${file.name || 'TIFF image'}, page ${page + 1} of ${count}`);
            }
            draw(first);
            const { count } = first;
            if (count === 1) {
                closeWorker();
                return;
            }

            let current = 0;
            const controls = document.createElement('div');
            const previous = document.createElement('button');
            const next = document.createElement('button');
            const status = document.createElement('span');
            previous.type = next.type = 'button';
            previous.textContent = 'Previous page';
            next.textContent = 'Next page';
            status.setAttribute('role', 'status');
            Object.assign(controls.style, {
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5em',
            });
            controls.append(previous, status, next);
            root.append(controls);

            function updateControls(error) {
                previous.disabled = !worker || current === 0;
                next.disabled = !worker || current === count - 1;
                status.textContent = `${current + 1} / ${count}${error ? ' · ' + error : ''}`;
            }
            async function navigate(direction) {
                if (pending || !worker || signal.aborted) return;
                const page = current + direction;
                if (page < 0 || page >= count) return;
                previous.disabled = next.disabled = true;
                status.textContent = `Loading page ${page + 1}…`;
                try {
                    const result = await requestPage(page);
                    if (signal.aborted) return;
                    draw(result);
                    current = page;
                    updateControls();
                } catch (error) {
                    if (!signal.aborted) updateControls(error.message);
                }
            }
            previous.onclick = () => navigate(-1);
            next.onclick = () => navigate(1);
            updateControls();
        }

        async function openNative() {
            // Keep original encoded bytes so animated GIF stays a native animation.
            imageUrl = URL.createObjectURL(file.type === mime ? file : file.slice(0, file.size, mime));
            surface.src = imageUrl;
            try {
                await surface.decode();
            } catch {
                signal.throwIfAborted();
                throw new Error('Could not decode the image.');
            }
            signal.throwIfAborted();
        }

        try {
            await (tiff ? openTiff() : openNative());
            return unmount;
        } catch (error) {
            unmount();
            throw error;
        }
    }

    const viewers = globalThis.hmpVisualViewers ??= new Map();
    for (const extension of Object.keys(mimeByExtension)) viewers.set(extension, mountImageFile);
    Object.assign(globalThis, { isImageFile, mountImageFile });
})();

/* On-demand unmodified occt-import-js 0.0.23 (LGPL-2.1).
 * Source and license: https://github.com/kovacsv/occt-import-js/tree/0.0.23
 */
'use strict';
const runtime = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/';
const methods = { step: 'ReadStepFile', stp: 'ReadStepFile', iges: 'ReadIgesFile', igs: 'ReadIgesFile', brep: 'ReadBrepFile' };
const maxTriangles = 1_000_000;

self.onmessage = async ({ data: { file, extension } }) => {
    try {
        if (!Object.hasOwn(methods, extension)) throw Error('Unknown CAD exchange format.');
        if (file.size > 32 * 1024 * 1024) throw Error('CAD exchange import currently supports files up to 32 MiB.');
        importScripts(runtime + 'occt-import-js.js');
        const occt = await occtimportjs({ locateFile: name => runtime + name });
        const result = occt[methods[extension]](new Uint8Array(await file.arrayBuffer()), null);
        if (!result.success) throw Error('Open CASCADE could not parse this drawing.');
        const count = result.meshes.reduce((n, mesh) => n + mesh.index.array.length / 3, 0);
        if (!Number.isInteger(count) || count < 1)
            throw Error('This drawing contains no tessellated surfaces to display.');
        if (count > maxTriangles) throw Error('The drawing exceeds the 1,000,000 triangle preview limit.');
        // Feed the existing paged mesh viewer. STL requires 50 bytes per facet.
        const bytes = new ArrayBuffer(84 + count * 50), view = new DataView(bytes);
        view.setUint32(80, count, true);
        let offset = 84;
        for (const mesh of result.meshes) {
            const positions = mesh.attributes.position.array, indices = mesh.index.array;
            for (let i = 0; i < indices.length; i += 3, offset += 50) {
                for (let vertex = 0; vertex < 3; vertex++) {
                    const index = indices[i + vertex] * 3;
                    for (let axis = 0; axis < 3; axis++) {
                        const coordinate = positions[index + axis];
                        if (!Number.isFinite(coordinate) || Math.abs(coordinate) > 3.4e38)
                            throw Error('The drawing contains invalid coordinates.');
                        view.setFloat32(offset + 12 + 12 * vertex + 4 * axis, coordinate, true);
                    }
                }
            }
        }
        self.postMessage({ bytes }, [bytes]);
    } catch (error) {
        self.postMessage({ error: error.message || String(error) });
    }
};

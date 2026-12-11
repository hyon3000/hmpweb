# Sources and licenses for the development viewers

- TIFF decoding uses [UTIF.js](https://github.com/photopea/UTIF.js) and [pako](https://github.com/nodeca/pako). Their notices are in `vendor/`.
- DXF rendering uses [CADView 0.5.0](https://github.com/wiscaksono/cadview). Its MIT license and the notices for rbush and quickselect are in `cad-assets/cadview/`.
- DWG conversion uses `@mlightcad/libredwg-web` 0.9.11 under GPL-3.0. The license is in `cad-assets/libredwg/COPYING`. The [source for the bundled version](https://github.com/mlightcad/libredwg-web/tree/857217daa0341a87c3462b2c7fe44738fcabb469) includes the build instructions and references the corresponding GNU LibreDWG source. Clone that version with its submodules to obtain the full source used for the WebAssembly build. The HMP worker adapter is `cad-assets/dwg-to-dxf.js`.
- PDF rendering uses [Mozilla PDF.js 6.5.438](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438). Its Apache-2.0 license and the notices for bundled rendering assets are in `vendor/pdfjs/`.

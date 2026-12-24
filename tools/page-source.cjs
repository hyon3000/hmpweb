// The page as one text: index_dev.html (or index.html) with the code and CSS files that were moved out of it put back inline,
// in the same place. For tests and tools that look at page source with string matching. Not used at run time.
// Expands: <script src="./hmp-page-main.js|hmp-psd-viewer.js|hmp-menus.js|modules/*.js?v=..."></script>
// and <link rel="stylesheet" href="./hmp-main.css|hmp-page.css?v=...">.
const fs = require('fs'), path = require('path');
const SCRIPTS = /<script src="\.\/((?:modules\/[\w.-]+|hmp-page-main|hmp-psd-viewer|hmp-menus)\.js)(?:\?v=[\w]*)?"><\/script>/g;
const STYLES = /<link rel="stylesheet" href="\.\/((?:hmp-main|hmp-page)\.css)(?:\?v=[\w]*)?">/g;
function pageSource(file) {
  file = file || path.join(__dirname, '..', 'index_dev.html');
  const root = path.dirname(path.resolve(file)), read = f => fs.readFileSync(path.join(root, f), 'utf8');
  return fs.readFileSync(file, 'utf8').replace(SCRIPTS, (m, f) => '<script>' + read(f) + '</script>').replace(STYLES, (m, f) => '<style>' + read(f) + '</style>');
}
// every file the page loads from its own folder as code or CSS that was moved out of the page: [{file, kind}]
function splitFiles(file) {
  file = file || path.join(__dirname, '..', 'index_dev.html');
  const html = fs.readFileSync(file, 'utf8'), out = [];
  for (const m of html.matchAll(SCRIPTS)) out.push({ file: m[1], kind: 'script', tag: m[0] });
  for (const m of html.matchAll(STYLES)) out.push({ file: m[1], kind: 'style', tag: m[0] });
  return out;
}
module.exports = { pageSource, splitFiles };

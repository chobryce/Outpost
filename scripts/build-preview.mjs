// Build a static, serverless copy of the client into dist/preview: practice board, theme editor,
// profile look. Libraries and the font load from public CDNs so the folder holds only our own code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist/preview');
const pkg = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
const THREE = pkg('three');
const CHESS = pkg('chess.js');

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true, filter: (src) => !src.includes(`${path.sep}fonts`) });

const importMap = JSON.stringify({
  imports: {
    three: `https://cdn.jsdelivr.net/npm/three@${THREE}/build/three.module.js`,
    'three/addons/': `https://cdn.jsdelivr.net/npm/three@${THREE}/examples/jsm/`,
    'chess.js': `https://cdn.jsdelivr.net/npm/chess.js@${CHESS}/dist/esm/chess.js`,
  },
});
let html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/, `<script type="importmap">${importMap}</script>`);
html = html.replace('<link rel="stylesheet" href="css/app.css">',
  '<link rel="preconnect" href="https://fonts.googleapis.com">\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&display=swap">\n  <link rel="stylesheet" href="css/app.css">');
fs.writeFileSync(path.join(OUT, 'index.html'), html);

let css = fs.readFileSync(path.join(OUT, 'css/app.css'), 'utf8');
css = css.replace(/@font-face \{[\s\S]*?\}\n/g, '');
fs.writeFileSync(path.join(OUT, 'css/app.css'), css);

const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else files.push(path.relative(OUT, p)); } })(OUT);
console.log(`dist/preview: ${files.length} files (three ${THREE}, chess.js ${CHESS} from jsDelivr)`);

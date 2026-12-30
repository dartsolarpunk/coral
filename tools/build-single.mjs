// Packs the whole game into one HTML file , libraries included. node tools/build-single.mjs -> dist/coral.html
import { build } from 'esbuild'; import fs from 'fs';
const r = await build({ entryPoints: ['src/main.js'], bundle: true, format: 'esm', write: false, alias: { 'three/addons': './vendor/addons', three: './vendor/three.module.min.js', 'cannon-es': './vendor/cannon-es.js' }, target: 'es2022', charset: 'utf8', logLevel: 'warning', supported: { 'top-level-await': true } });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'); const b64 = (f) => fs.readFileSync('assets/' + f).toString('base64');
let h = fs.readFileSync('index.html', 'utf8');
h = h.replace(/<link rel="(icon|manifest|apple-touch-icon)"[^>]*>\n?/g, '').replace(/<meta property="og:image"[^>]*>\n?/, '').replace('<title>Coral</title>', '<title>Coral</title>\n<meta name="claude:search" content="A 3D browser game. You are a blue panther exploring a tropical island: run, jump, climb trees and boulders, swim, and find 12 glass sun-shards. Touch thumbsticks, changing weather, birds and butterflies. A third-person open-world nature adventure made with Three.js.">')
  .replace(/<script type="importmap">[\s\S]*?<\/script>/, '')
  .replace(/<script type="module"[^>]*><\/script>/, () => ['panther.bin', 'coral-coat-2048.webp', 'coral-hair-1024.webp', 'coral-relief-1024.jpg', 'coral-relief-2048.jpg', 'wild-boar.bin', 'wild-dragon.bin', 'wild-eagle.bin', 'wild-falcon.bin', 'trees.bin', 'trees-bark.webp'].map((f) => `<script type="text/plain" id="asset:${f}">${b64(f)}</script>`).join('\n') + `\n<script type="module">\n${js}\n</script>`);
fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/coral.html', h); console.log((h.length / 1e6).toFixed(2), 'MB');

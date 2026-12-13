import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

fs.mkdirSync(path.resolve('api'), { recursive: true });

const firebaseCfgPath = path.resolve('firebase-applet-config.json');
const define = fs.existsSync(firebaseCfgPath)
  ? { 'process.env.BUNDLED_FIREBASE_CONFIG': JSON.stringify(fs.readFileSync(firebaseCfgPath, 'utf8')) }
  : {};

await esbuild.build({
  entryPoints: ['server.ts'],
  bundle: true,
  minify: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'api/index.cjs',
  external: ['sharp', 'pdfjs-dist'],
  define,
  footer: {
    js: 'if (module.exports && module.exports.default) { module.exports = module.exports.default; }',
  },
});

console.log('Built api/index.cjs for Vercel');

import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

fs.mkdirSync(path.resolve('api'), { recursive: true });

await esbuild.build({
  entryPoints: ['server.ts'],
  bundle: true,
  minify: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'api/index.cjs',
  external: ['sharp', 'pdfjs-dist', 'vite'],
  footer: {
    js: 'if (module.exports && module.exports.default) { module.exports = module.exports.default; }',
  },
});

console.log('Built api/index.cjs for Vercel');

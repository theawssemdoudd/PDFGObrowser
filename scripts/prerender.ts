import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  listIndexablePaths,
  renderSeoHtml,
  resolveSeoBaseUrl,
} from '../src/seo-render.js';

const WEB_DIST = path.resolve('web', 'dist');

async function writeRouteHtml(routePath: string, html: string) {
  const rel = routePath === '/' ? '' : routePath.replace(/^\/+/, '');
  const outFile = rel ? path.join(WEB_DIST, rel, 'index.html') : path.join(WEB_DIST, 'index.html');
  await fs.mkdir(path.dirname(outFile), { recursive: true });
  await fs.writeFile(outFile, html, 'utf-8');
}

async function main() {
  const templatePath = path.join(WEB_DIST, 'index.html');
  const templateHtml = await fs.readFile(templatePath, 'utf-8');
  const baseUrl = resolveSeoBaseUrl();

  const indexable = listIndexablePaths();
  let count = 0;

  for (const item of indexable) {
    const { html } = renderSeoHtml(templateHtml, { pathname: item.path, baseUrl });
    await writeRouteHtml(item.path, html);
    count++;
  }

  for (const noindexRoute of ['/files', '/ar/files', '/settings', '/ar/settings']) {
    const { html } = renderSeoHtml(templateHtml, { pathname: noindexRoute, baseUrl });
    await writeRouteHtml(noindexRoute, html);
  }

  const notFound = renderSeoHtml(templateHtml, { pathname: '/__404__', baseUrl });
  await fs.writeFile(path.join(WEB_DIST, '404.html'), notFound.html, 'utf-8');

  await fs.writeFile(path.join(WEB_DIST, 'sitemap.xml'), buildSitemapXml(baseUrl), 'utf-8');
  await fs.writeFile(path.join(WEB_DIST, 'robots.txt'), buildRobotsTxt(baseUrl), 'utf-8');
  await fs.writeFile(path.join(WEB_DIST, 'llms.txt'), buildLlmsTxt(baseUrl), 'utf-8');

  console.log(`Prerendered ${count} indexable pages + noindex utility pages + 404.html + sitemap.xml + robots.txt + llms.txt (base: ${baseUrl})`);
}

void main();

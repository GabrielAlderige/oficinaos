// Junta as fotos de uma pasta numa folha só (para conferir a página inteira de uma vez).
// Uso: node scripts/folha.mjs <pasta> <prefixo> [colunas]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const [pasta, prefixo, colunas = '6'] = process.argv.slice(2);
const dir = path.resolve(pasta);
const fotos = fs.readdirSync(dir).filter((f) => f.startsWith(prefixo) && f.endsWith('.png') && f !== 'folha.png').sort();
const html = `<body style="margin:0;background:#333;display:grid;grid-template-columns:repeat(${colunas},1fr);gap:6px">${fotos
  .map((f) => `<img style="width:100%" src="${pathToFileURL(path.join(dir, f)).href}">`).join('')}</body>`;
const arq = path.join(dir, 'folha.html');
fs.writeFileSync(arq, html);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1800, height: 1200 } });
await p.goto(pathToFileURL(arq).href);
await p.waitForTimeout(800);
await p.screenshot({ path: path.join(dir, 'folha.png'), fullPage: true });
await b.close();
console.log(`${fotos.length} fotos -> ${path.join(dir, 'folha.png')}`);

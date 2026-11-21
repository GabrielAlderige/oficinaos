// Fotografa a landing seção por seção (cada tela), em várias larguras, e lista os erros do console.
// Uso: node scripts/fotos-pagina.mjs [url] [pasta]   (padrão: http://localhost:4330/ e ../../.taste-skill/fotos)
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const URL_ = process.argv[2] || 'http://localhost:4330/';
const PASTA = process.argv[3] || '.taste-skill/fotos';
const tamanhos = (process.env.TAMANHOS || '1440x900,390x844').split(',').map((t) => t.split('x').map(Number));
fs.mkdirSync(PASTA, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const [w, h] of tamanhos) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const erros = [];
  page.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  await page.goto(URL_, { waitUntil: 'load' });
  await page.addStyleTag({ content: 'astro-dev-toolbar{display:none!important}' });
  await page.waitForTimeout(3500);
  page.setDefaultTimeout(120000);
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  const telas = Math.ceil(total / h);
  for (let i = 0; i < telas; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), i * h);
    await page.waitForTimeout(i === 0 ? 300 : 700);
    await page.screenshot({ path: `${PASTA}/${w}-${String(i).padStart(2, '0')}.png` });
  }
  console.log(`${w}x${h}: ${telas} telas, altura ${total}; erros: ${erros.length ? '\n  ' + erros.join('\n  ') : 'nenhum'}`);
  await page.close();
}
await browser.close();

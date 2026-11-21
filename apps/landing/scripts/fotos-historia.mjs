// Fotografa a história em cada capítulo (com o 3D forçado: ?3d=1) e o resto da página.
// Uso: node scripts/fotos-historia.mjs [url] [pasta]   (o servidor do Astro rodando)
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const URL_ = process.argv[2] || 'http://localhost:4321/?3d=1';
const PASTA = process.argv[3] || '.taste-skill/historia';
fs.mkdirSync(PASTA, { recursive: true });
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const [w, h] of (process.env.TAMANHOS || '1440x900,390x844').split(',').map((t) => t.split('x').map(Number))) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.setDefaultTimeout(120000);
  const erros = [];
  p.on('pageerror', (e) => erros.push(e.message));
  p.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  await p.goto(URL_);
  await p.addStyleTag({ content: 'astro-dev-toolbar{display:none!important}' });
  await p.waitForFunction(() => document.documentElement.classList.contains('historia-viva'), null, { timeout: 120000 }).catch(() => erros.push('historia-viva nunca ligou'));
  await p.waitForTimeout(2500);
  const altura = await p.evaluate(() => { const s = document.getElementById('historia'); return { top: s.offsetTop, h: s.offsetHeight }; });
  for (let c = 0; c <= 5; c++) {
    const y = altura.top + (c / 6) * (altura.h - h); // a história tem 7 telas: 6 de rolagem, o capítulo c em c/6
    await p.evaluate((y) => window.scrollTo(0, y), y);
    await p.waitForTimeout(2200);
    await p.screenshot({ path: `${PASTA}/${w}-cap${c}.png` });
  }
  console.log(`${w}: ${erros.length ? erros.join(' | ') : 'sem erros'}`);
  await p.close();
}
await b.close();

// Gera os posters da oficina 3D (as imagens do celular, de "menos movimento" e de antes do 3D carregar).
// Uso: copie scripts/render-oficina.astro.modelo para src/pages/render-oficina.astro (temporária: não pode ir para o build),
// rode `astro dev --port 4330` e então:
//   node scripts/posters.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://localhost:4321/render-oficina';
const SAIDA = new URL('../public/oficina/', import.meta.url);
fs.mkdirSync(SAIDA, { recursive: true });

// uma imagem por capítulo da história (a mesma tomada e o mesmo ponto do roteiro do 3D) e o cartão de compartilhamento
const P = [0, 0.235, 0.47, 0.69, 0.8, 0.97];
const pedidos = [
  ...P.map((p, i) => ({ nome: `cap-${i}`, modo: 'cena', tomada: i, p, w: 1600, h: 900, dpr: 1 })),
  { nome: 'share', modo: 'cena', tomada: 0, p: 0, w: 1200, h: 630, fundo: true, dpr: 1 },
];

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const r of pedidos) {
  const page = await browser.newPage({ viewport: { width: r.w, height: r.h }, deviceScaleFactor: r.dpr ?? 2 });
  const q = new URLSearchParams({ modo: r.modo, p: String(r.p), w: String(r.w), h: String(r.h), zoom: String(r.zoom ?? 1), giro: String(r.giro ?? 0), sobe: String(r.sobe ?? 0), tomada: String(r.tomada ?? 0) });
  await page.goto(`${BASE}?${q}`);
  await page.waitForFunction(() => window.__pronto === true, null, { timeout: 60000 });
  if (r.fundo) {
    // o cartão de compartilhamento: a oficina sobre o chão da página, em JPG
    const jpg = await page.evaluate(() => window.__jpg);
    fs.writeFileSync(new URL('../public/share.jpg', import.meta.url), Buffer.from(jpg.split(',')[1], 'base64'));
  } else {
    const dados = await page.evaluate(() => window.__webp);
    fs.writeFileSync(new URL(`${r.nome}.webp`, SAIDA), Buffer.from(dados.split(',')[1], 'base64'));
  }
  console.log('ok', r.nome);
  await page.close();
}
await browser.close();

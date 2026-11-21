/**
 * A oficina em 3D: o diorama isométrico low-poly dos reels do @oficinaosbr, desenhado por código.
 *
 * Um só "roteiro" (`pose(p)`, p de 0 a 1) move tudo: o carro entra, a foto do check-in, o orçamento
 * montado no monitor, a aprovação no celular, o elevador, o Pix e a saída. O herói toca só o trecho
 * da aprovação em loop; a seção "Como funciona" é o roteiro inteiro, preso à rolagem pelo GSAP.
 *
 * Nada aqui é dado de cliente: a placa, o carro e os valores são os mesmos do exemplo da página.
 */
import * as THREE from 'three';

export type Modo = 'heroi' | 'cena';

/**
 * As tomadas da câmera de cinema, uma por capítulo da história (0 a 5): de onde ela olha e para onde.
 * Entre duas tomadas a câmera voa suavemente; o capítulo pode ser fracionado (2,4 = 40% do voo da 2 para a 3).
 */
export const TOMADAS: { pos: [number, number, number]; alvo: [number, number, number] }[] = [
  { pos: [19, 12.5, 19], alvo: [1.8, 0.8, 0.2] }, // 0 a oficina inteira, vista de fora
  { pos: [14.5, 3.6, 9.8], alvo: [3.2, 1.0, 0] }, // 1 rente ao chão, o carro chegando pela rua
  { pos: [-0.9, 3.3, 7.6], alvo: [-5.3, 1.8, 3.0] }, // 2 o monitor do balcão montando o orçamento
  { pos: [15.2, 7.6, 7.8], alvo: [6.4, 3.4, -2.6] }, // 3 o celular do cliente, de perto
  { pos: [8.4, 4.2, 9.6], alvo: [-1, 1.9, 0] }, // 4 o elevador subindo, o mecânico ao lado
  { pos: [20, 11, 17], alvo: [3.2, 0.6, 0.5] }, // 5 a câmera recua: o carro vai embora
];
/** o ponto do roteiro (p) em que cada capítulo para */
export const P_DO_CAPITULO = [0, 0.235, 0.47, 0.69, 0.8, 0.97];

const COR = {
  laje: 0x2a2624,
  piso: 0x4a4440,
  parede: 0x645c56,
  paredeEscura: 0x544d48,
  laranja: 0xff8244,
  laranjaEscuro: 0xc95f2c,
  carro: 0xe8e3db,
  vidro: 0x1a2430,
  pneu: 0x18161a,
  roda: 0xb9b4ad,
  metal: 0x8b8690,
  macacao: 0x35507e,
  pele: 0xc58d68,
  verde: 0x3fd17a,
  ambar: 0xffb020,
};

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const easeIO = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** progresso local de p dentro de [a, b] */
const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a));

function mat(cor: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color: cor, roughness: 0.78, metalness: 0.05, flatShading: true, ...extra });
}

function caixa(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  g.position.set(x, y, z);
  g.castShadow = true;
  g.receiveShadow = true;
  return g;
}

/* ------------------------------------------------------------------ texturas desenhadas em canvas */

const FONTE = '"Reddit Sans", system-ui, sans-serif';

function canvasTex(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return { c, ctx: c.getContext('2d')!, t };
}

function retangulo(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** a placa Mercosul do carro de exemplo */
function placaTex() {
  const { ctx, t } = canvasTex(256, 84);
  ctx.fillStyle = '#f5f5f2';
  ctx.fillRect(0, 0, 256, 84);
  ctx.fillStyle = '#1f4fa8';
  ctx.fillRect(0, 0, 256, 20);
  ctx.fillStyle = '#111';
  ctx.font = `600 46px ${FONTE}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ABC1D23', 128, 54);
  return t;
}

/** o letreiro da parede */
function letreiroTex() {
  const { ctx, t } = canvasTex(512, 128);
  ctx.clearRect(0, 0, 512, 128);
  ctx.font = `600 84px ${FONTE}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f4f1ee';
  const w1 = ctx.measureText('Oficina').width;
  const w2 = ctx.measureText('OS').width;
  const x0 = (512 - w1 - w2) / 2;
  ctx.fillText('Oficina', x0, 66);
  ctx.fillStyle = '#ff8244';
  ctx.fillText('OS', x0 + w1, 66);
  return t;
}

/* ---------- a tela do celular: a mesma conversa do herói, em quatro estados ---------- */

type EstadoTela = {
  etapa: 1 | 2 | 3 | 4;
  marcados: number; // 0..2 itens necessários marcados
  apertando: number; // 0..1 o dedo no botão
  aprovado: boolean;
  pago: boolean;
  assinado: boolean;
  fotos: number; // 0..4 fotos do check-in
  enviado: boolean;
};

function desenharCelular(ctx: CanvasRenderingContext2D, e: EstadoTela) {
  const W = 540, H = 1080;
  ctx.clearRect(0, 0, W, H);
  // fundo do app de conversa
  ctx.fillStyle = '#efeae2';
  ctx.fillRect(0, 0, W, H);
  // topo
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, 132);
  ctx.fillStyle = '#ff8244';
  ctx.beginPath();
  ctx.arc(70, 78, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1c1c1a';
  ctx.font = `500 30px ${FONTE}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('Auto Center', 118, 66);
  ctx.fillStyle = '#6b6768';
  ctx.font = `400 22px ${FONTE}`;
  ctx.fillText('online', 118, 98);

  const balao = (y: number, texto: string, meu = false, larg = 380) => {
    const x = meu ? W - 30 - larg : 30;
    ctx.fillStyle = meu ? '#d9fdd3' : '#ffffff';
    retangulo(ctx, x, y, larg, 74, 18);
    ctx.fill();
    ctx.fillStyle = '#1c1c1a';
    ctx.font = `400 25px ${FONTE}`;
    ctx.fillText(texto, x + 22, y + 38);
  };

  if (e.etapa === 1) {
    balao(170, 'Seu Corolla chegou à oficina.', false, 400);
    balao(262, 'Fotos do check-in:', false, 280);
    for (let i = 0; i < 4; i++) {
      const x = 30 + (i % 2) * 204, y = 360 + Math.floor(i / 2) * 170;
      ctx.fillStyle = i < e.fotos ? '#3c3a40' : '#d8d2c8';
      retangulo(ctx, x, y, 194, 160, 14);
      ctx.fill();
      if (i < e.fotos) {
        // um carrinho desenhado na foto
        ctx.fillStyle = '#e8e3db';
        retangulo(ctx, x + 36, y + 78, 122, 40, 12);
        ctx.fill();
        ctx.fillRect(x + 62, y + 58, 66, 26);
        ctx.fillStyle = '#18161a';
        ctx.beginPath();
        ctx.arc(x + 66, y + 120, 13, 0, 7);
        ctx.arc(x + 130, y + 120, 13, 0, 7);
        ctx.fill();
      }
    }
    return;
  }

  if (e.etapa === 2) {
    balao(170, 'Seu orçamento do Corolla', false, 380);
    balao(262, 'ABC1D23 está pronto.', false, 300);
    if (e.enviado) {
      ctx.fillStyle = '#ffffff';
      retangulo(ctx, 30, 360, 420, 120, 18);
      ctx.fill();
      ctx.fillStyle = '#1f7ad6';
      ctx.font = `400 24px ${FONTE}`;
      ctx.fillText('app.oficinaosbr.cloud/', 52, 400);
      ctx.fillText('orcamento/128', 52, 440);
    }
    return;
  }

  if (e.etapa === 3) {
    balao(160, 'Seu orçamento está pronto 👇', false, 400);
    // o cartão do orçamento
    const x = 30, y = 256, w = W - 60, h = 640;
    ctx.fillStyle = '#ffffff';
    retangulo(ctx, x, y, w, h, 22);
    ctx.fill();
    ctx.fillStyle = '#8a8586';
    ctx.font = `500 20px ${FONTE}`;
    ctx.fillText('Necessário', x + 28, y + 42);
    const itens: [string, string][] = [['Pastilha de freio', 'R$ 280'], ['Mão de obra 1,5 h', 'R$ 180']];
    itens.forEach(([nome, valor], i) => {
      const yy = y + 92 + i * 70;
      const ok = i < e.marcados;
      ctx.fillStyle = ok ? '#ff8244' : '#ffffff';
      ctx.strokeStyle = ok ? '#ff8244' : '#b9b3ac';
      ctx.lineWidth = 3;
      retangulo(ctx, x + 28, yy - 16, 32, 32, 8);
      ctx.fill();
      ctx.stroke();
      if (ok) {
        ctx.strokeStyle = '#2a1206';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x + 35, yy);
        ctx.lineTo(x + 42, yy + 8);
        ctx.lineTo(x + 54, yy - 8);
        ctx.stroke();
      }
      ctx.fillStyle = '#1c1c1a';
      ctx.font = `400 26px ${FONTE}`;
      ctx.fillText(nome, x + 76, yy);
      ctx.font = `600 26px ${FONTE}`;
      ctx.textAlign = 'right';
      ctx.fillText(valor, x + w - 28, yy);
      ctx.textAlign = 'left';
    });
    ctx.fillStyle = '#8a8586';
    ctx.font = `500 20px ${FONTE}`;
    ctx.fillText('Recomendado', x + 28, y + 262);
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = '#b9b3ac';
    ctx.lineWidth = 3;
    retangulo(ctx, x + 28, y + 296, 32, 32, 8);
    ctx.stroke();
    ctx.fillStyle = '#1c1c1a';
    ctx.font = `400 26px ${FONTE}`;
    ctx.fillText('Troca de óleo', x + 76, y + 312);
    ctx.textAlign = 'right';
    ctx.fillText('R$ 190', x + w - 28, y + 312);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
    // total
    ctx.fillStyle = '#e7e2db';
    ctx.fillRect(x + 28, y + 372, w - 56, 2);
    ctx.fillStyle = '#1c1c1a';
    ctx.font = `500 26px ${FONTE}`;
    ctx.fillText('Total aprovado', x + 28, y + 420);
    ctx.font = `600 34px ${FONTE}`;
    ctx.textAlign = 'right';
    const total = e.marcados === 0 ? 'R$ 0' : e.marcados === 1 ? 'R$ 280' : 'R$ 460';
    ctx.fillText(total, x + w - 28, y + 420);
    ctx.textAlign = 'left';
    // botão
    const s = 1 - e.apertando * 0.04;
    const bw = (w - 56) * s, bh = 86 * s;
    const bx = x + 28 + ((w - 56) - bw) / 2, by = y + 486 + (86 - bh) / 2;
    ctx.fillStyle = e.aprovado ? '#3fd17a' : '#ff8244';
    retangulo(ctx, bx, by, bw, bh, 43);
    ctx.fill();
    ctx.fillStyle = e.aprovado ? '#0b2a17' : '#2a1206';
    ctx.font = `600 30px ${FONTE}`;
    ctx.textAlign = 'center';
    ctx.fillText(e.aprovado ? 'Aprovado ✓' : 'Aprovar orçamento', x + w / 2, by + bh / 2 + 2);
    ctx.textAlign = 'left';
    if (e.aprovado) {
      ctx.fillStyle = '#d9fdd3';
      retangulo(ctx, W - 30 - 230, 920, 230, 74, 18);
      ctx.fill();
      ctx.fillStyle = '#1c1c1a';
      ctx.font = `400 25px ${FONTE}`;
      ctx.fillText('Aprovado ✓', W - 30 - 208, 958);
    }
    return;
  }

  // etapa 4: o Pix e a assinatura
  balao(160, 'Seu Corolla está pronto.', false, 360);
  ctx.fillStyle = '#ffffff';
  retangulo(ctx, 30, 256, W - 60, 470, 22);
  ctx.fill();
  ctx.fillStyle = '#1c1c1a';
  ctx.font = `500 26px ${FONTE}`;
  ctx.fillText('Pix · R$ 460,00', 58, 304);
  // um QR desenhado (padrão fixo, não lê nada)
  const q = 13, ox = 150, oy = 340, sz = 18;
  let semente = 7;
  for (let i = 0; i < q; i++)
    for (let j = 0; j < q; j++) {
      semente = (semente * 9301 + 49297) % 233280;
      const canto = (i < 4 && j < 4) || (i < 4 && j > q - 5) || (i > q - 5 && j < 4);
      if (canto ? (i % 3 === 0 || j % 3 === 0 || (i % 4 === 1 && j % 4 === 1)) : semente / 233280 > 0.5) {
        ctx.fillStyle = e.pago ? '#c9c4bd' : '#1c1c1a';
        ctx.fillRect(ox + j * sz, oy + i * sz, sz, sz);
      }
    }
  if (e.pago) {
    ctx.fillStyle = '#3fd17a';
    ctx.beginPath();
    ctx.arc(W / 2, oy + (q * sz) / 2, 70, 0, 7);
    ctx.fill();
    ctx.strokeStyle = '#0b2a17';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 30, oy + (q * sz) / 2);
    ctx.lineTo(W / 2 - 6, oy + (q * sz) / 2 + 24);
    ctx.lineTo(W / 2 + 34, oy + (q * sz) / 2 - 22);
    ctx.stroke();
    ctx.fillStyle = '#1c1c1a';
    ctx.font = `600 28px ${FONTE}`;
    ctx.textAlign = 'center';
    ctx.fillText('Pago', W / 2, 680);
    ctx.textAlign = 'left';
  }
  if (e.assinado) {
    ctx.fillStyle = '#ffffff';
    retangulo(ctx, 30, 760, W - 60, 200, 22);
    ctx.fill();
    ctx.fillStyle = '#8a8586';
    ctx.font = `500 20px ${FONTE}`;
    ctx.fillText('Assinatura na entrega', 58, 800);
    ctx.strokeStyle = '#1c1c1a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(80, 900);
    ctx.bezierCurveTo(130, 820, 170, 930, 220, 870);
    ctx.bezierCurveTo(260, 820, 290, 920, 340, 880);
    ctx.bezierCurveTo(380, 850, 410, 900, 450, 870);
    ctx.stroke();
  }
}

/* ---------- o monitor do balcão: a OS com o selo de status do sistema ---------- */

const STATUS: [number, string, string][] = [
  // p a partir do qual vale, rótulo (os mesmos do sistema), cor do selo
  [0, 'Aberta', '#a49da6'],
  [0.27, 'Em diagnóstico', '#7aa7ff'],
  [0.44, 'Aguardando aprovação', '#ffb020'],
  [0.68, 'Aprovada', '#3fd17a'],
  [0.78, 'Em execução', '#7aa7ff'],
  [0.86, 'Finalizada', '#3fd17a'],
  [0.95, 'Entregue', '#3fd17a'],
];

function statusEm(p: number) {
  let atual = STATUS[0];
  for (const s of STATUS) if (p >= s[0]) atual = s;
  return atual;
}

function desenharMonitor(ctx: CanvasRenderingContext2D, p: number, itens: number) {
  const W = 640, H = 400;
  ctx.fillStyle = '#17151a';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f4f1ee';
  ctx.font = `600 34px ${FONTE}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('OS 128 · ABC1D23', 32, 50);
  const [, rotulo, cor] = statusEm(p);
  ctx.font = `500 24px ${FONTE}`;
  const lw = ctx.measureText(rotulo).width + 36;
  ctx.fillStyle = cor + '33';
  retangulo(ctx, 32, 88, lw, 42, 21);
  ctx.fill();
  ctx.fillStyle = cor;
  ctx.fillText(rotulo, 50, 110);
  const linhas: [string, string][] = [['Pastilha de freio', 'R$ 280'], ['Mão de obra 1,5 h', 'R$ 180'], ['Troca de óleo', 'R$ 190']];
  linhas.forEach(([n, v], i) => {
    if (i >= itens) return;
    const y = 176 + i * 58;
    ctx.fillStyle = '#2a262e';
    ctx.fillRect(32, y + 26, W - 64, 2);
    ctx.fillStyle = '#d9d4d0';
    ctx.font = `400 26px ${FONTE}`;
    ctx.fillText(n, 32, y);
    ctx.textAlign = 'right';
    ctx.fillText(v, W - 32, y);
    ctx.textAlign = 'left';
  });
}

/* ------------------------------------------------------------------ os objetos */

function fazerCarro() {
  const g = new THREE.Group();
  const corpoM = mat(COR.carro, { roughness: 0.45, metalness: 0.15 });
  // perfil lateral do sedã, a frente em +x (girado depois)
  const perfil = new THREE.Shape([
    new THREE.Vector2(-2.2, 0.38), new THREE.Vector2(2.2, 0.38), new THREE.Vector2(2.25, 0.82),
    new THREE.Vector2(1.35, 1.0), new THREE.Vector2(0.62, 1.56), new THREE.Vector2(-0.95, 1.6),
    new THREE.Vector2(-1.75, 1.06), new THREE.Vector2(-2.25, 0.96),
  ]);
  const corpo = new THREE.Mesh(new THREE.ExtrudeGeometry(perfil, { depth: 1.7, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1 }), corpoM);
  corpo.position.z = -0.85;
  corpo.castShadow = true;
  corpo.receiveShadow = true;
  g.add(corpo);
  // vidros laterais
  const janela = new THREE.Shape([
    new THREE.Vector2(1.18, 1.06), new THREE.Vector2(0.58, 1.48), new THREE.Vector2(-0.9, 1.52), new THREE.Vector2(-1.58, 1.08),
  ]);
  const vidroM = mat(COR.vidro, { roughness: 0.2, metalness: 0.4 });
  const vidro = new THREE.Mesh(new THREE.ExtrudeGeometry(janela, { depth: 1.86, bevelEnabled: false }), vidroM);
  vidro.position.z = -0.93;
  g.add(vidro);
  // para-brisa e vidro traseiro: lâminas sobre as rampas
  const lamina = (x1: number, y1: number, x2: number, y2: number) => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len * 0.92, 0.04, 1.5), vidroM);
    m.position.set((x1 + x2) / 2, (y1 + y2) / 2 + 0.035, 0);
    m.rotation.z = Math.atan2(y2 - y1, x2 - x1);
    g.add(m);
  };
  lamina(1.35, 1.0, 0.62, 1.56);
  lamina(-1.75, 1.06, -0.95, 1.6);
  // faróis e lanternas
  const farolM = mat(0xfff4d6, { emissive: 0xfff1c9, emissiveIntensity: 1.2 });
  const lanternaM = mat(0xb3261e, { emissive: 0xff3b2f, emissiveIntensity: 0.6 });
  for (const z of [-0.58, 0.58]) {
    g.add(caixa(0.06, 0.16, 0.42, farolM, 2.29, 0.72, z));
    g.add(caixa(0.06, 0.16, 0.42, lanternaM, -2.31, 0.84, z));
  }
  // placa traseira
  const placa = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.2), new THREE.MeshBasicMaterial({ map: placaTex() }));
  placa.position.set(-2.33, 0.6, 0);
  placa.rotation.y = -Math.PI / 2;
  g.add(placa);
  // rodas
  const rodas: THREE.Object3D[] = [];
  const pneuG = new THREE.CylinderGeometry(0.43, 0.43, 0.32, 14);
  const cuboG = new THREE.CylinderGeometry(0.22, 0.22, 0.34, 8);
  for (const x of [-1.38, 1.38])
    for (const z of [-0.84, 0.84]) {
      const r = new THREE.Group();
      const pneu = new THREE.Mesh(pneuG, mat(COR.pneu, { roughness: 0.95 }));
      const cubo = new THREE.Mesh(cuboG, mat(COR.roda, { metalness: 0.5, roughness: 0.4 }));
      pneu.castShadow = true;
      r.add(pneu, cubo);
      r.rotation.x = Math.PI / 2;
      r.position.set(x, 0.43, z);
      g.add(r);
      rodas.push(r);
    }
  g.rotation.y = Math.PI; // a frente aponta para -x: entra de frente, sai de ré
  return { g, rodas };
}

function fazerMecanico() {
  const g = new THREE.Group();
  const roupa = mat(COR.macacao);
  const pele = mat(COR.pele);
  g.add(caixa(0.22, 0.85, 0.24, roupa, 0, 0.43, -0.15), caixa(0.22, 0.85, 0.24, roupa, 0, 0.43, 0.15));
  g.add(caixa(0.34, 0.78, 0.62, roupa, 0, 1.25, 0));
  g.add(caixa(0.36, 0.08, 0.64, mat(COR.laranja), 0, 1.38, 0));
  const bracoE = caixa(0.18, 0.7, 0.18, roupa, 0, 0, 0);
  bracoE.geometry.translate(0, -0.3, 0);
  bracoE.position.set(0.05, 1.58, -0.42);
  const bracoD = bracoE.clone();
  bracoD.position.z = 0.42;
  g.add(bracoE, bracoD);
  const cabeca = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 0), pele);
  cabeca.position.y = 1.92;
  cabeca.castShadow = true;
  g.add(cabeca);
  const bone = caixa(0.46, 0.12, 0.46, mat(COR.laranja), 0.03, 2.1, 0);
  const aba = caixa(0.24, 0.04, 0.34, mat(COR.laranjaEscuro), 0.3, 2.06, 0);
  g.add(bone, aba);
  // a prancheta na mão direita
  const prancheta = caixa(0.04, 0.46, 0.34, mat(0x202024), 0.32, 1.25, 0.5);
  prancheta.rotation.z = -0.5;
  g.add(prancheta);
  return { g, bracoD };
}

/* ------------------------------------------------------------------ a cena */

export class Oficina {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam: THREE.PerspectiveCamera;
  private alvo = new THREE.Vector3(1.8, 0.8, 0.2);
  /** o capítulo da história (0 a 5, fracionado) que a câmera está filmando */
  tomada = 0;
  /** onde o assunto fica na tela: fração da largura (x, para a direita) e da altura (y, para cima) */
  enquadre = { x: 0, y: 0 };
  private retrato = false;
  private carro: ReturnType<typeof fazerCarro>;
  private mecanico: ReturnType<typeof fazerMecanico>;
  private bracos: THREE.Object3D;
  private farolLuz: THREE.PointLight;
  private flash: THREE.PointLight;
  private sinal: THREE.Mesh;
  private sinalLuz: THREE.PointLight;
  private celular: THREE.Group;
  private telaCel = canvasTex(540, 1080);
  private telaMon = canvasTex(640, 400);
  private chaveCel = '';
  private chaveMon = '';
  private distRoda = 0;
  /** resolução adaptativa: se o quadro passa de ~22 ms, a nitidez cai um degrau (nunca abaixo de 0,75) */
  private dpr = 1;
  private tempos: number[] = [];
  readonly modo: Modo;
  /** campo livre que o GSAP anima (zoom da câmera e giro) */
  readonly camera = { zoom: 1, giro: 0, sobe: 0 };
  p = 0;

  constructor(canvas: HTMLCanvasElement, modo: Modo) {
    this.canvas = canvas;
    this.modo = modo;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.dpr = Math.min(window.devicePixelRatio, 1.5);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.cam = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 300);

    this.scene.fog = new THREE.Fog(0x0d0c0e, 40, 95);
    this.luzes();
    this.montarOficina();
    this.carro = fazerCarro();
    this.scene.add(this.carro.g);
    this.mecanico = fazerMecanico();
    this.mecanico.g.position.set(1.6, 0, 2.55);
    this.mecanico.g.rotation.y = -0.9;
    this.scene.add(this.mecanico.g);
    this.bracos = this.montarElevador();

    this.farolLuz = new THREE.PointLight(0xfff1c9, 0, 6, 2);
    this.scene.add(this.farolLuz);
    this.flash = new THREE.PointLight(0xffffff, 0, 14, 1.5);
    this.flash.position.set(3, 3.2, 3);
    this.scene.add(this.flash);

    // o sinal do elevador: âmbar esperando, verde aprovado
    this.sinal = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshStandardMaterial({ color: COR.ambar, emissive: COR.ambar, emissiveIntensity: 2 }));
    this.sinal.position.set(-1, 3.98, -1.55);
    this.scene.add(this.sinal);
    this.sinalLuz = new THREE.PointLight(COR.ambar, 3, 5, 2);
    this.sinalLuz.position.copy(this.sinal.position);
    this.scene.add(this.sinalLuz);

    this.celular = this.montarCelular();
    this.montarBalcao();
    this.redimensionar();
  }

  private luzes() {
    this.scene.add(new THREE.HemisphereLight(0xfff4ea, 0x2b2724, 1.5));
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const sol = new THREE.DirectionalLight(0xffe9d6, 2.7);
    sol.position.set(-7, 14, 9);
    sol.castShadow = true;
    sol.shadow.mapSize.set(1024, 1024);
    sol.shadow.camera.left = -12;
    sol.shadow.camera.right = 12;
    sol.shadow.camera.top = 12;
    sol.shadow.camera.bottom = -12;
    sol.shadow.bias = -0.0005;
    sol.shadow.normalBias = 0.03;
    this.scene.add(sol);
    const contra = new THREE.DirectionalLight(0xff9a62, 0.9);
    contra.position.set(10, 4, -6);
    this.scene.add(contra);
  }

  private montarOficina() {
    const s = this.scene;
    // laje e piso
    s.add(caixa(17, 0.7, 11.2, mat(COR.laje), 0, -0.36, 0));
    const piso = caixa(16.6, 0.04, 10.8, mat(COR.piso, { roughness: 0.9 }), 0, 0.0, 0);
    piso.castShadow = false;
    s.add(piso);
    // faixas da baia, em laranja
    const faixa = mat(COR.laranja, { roughness: 0.6 });
    s.add(caixa(6.2, 0.02, 0.1, faixa, -1, 0.03, -2.3), caixa(6.2, 0.02, 0.1, faixa, -1, 0.03, 2.3));
    s.add(caixa(0.1, 0.02, 4.7, faixa, -4.05, 0.03, 0));
    for (let i = 0; i < 6; i++) s.add(caixa(0.5, 0.02, 0.16, mat(0xf4f1ee, { roughness: 0.7 }), 3.4 + i * 0.95, 0.03, 0));
    // a entrada: um pedaço de rua do lado de fora, mais baixo, com a faixa tracejada seguindo
    s.add(caixa(5.2, 0.5, 7.2, mat(0x2e2a28, { roughness: 0.95 }), 11.1, -0.46, 0.4));
    s.add(caixa(0.3, 0.16, 7.2, mat(0x8a837c), 8.65, -0.14, 0.4));
    for (let i = 0; i < 4; i++) s.add(caixa(0.5, 0.02, 0.16, mat(0xf4f1ee, { roughness: 0.7 }), 9.4 + i * 1.05, -0.2, 0));
    // a calçada com um cone, para dizer "rua"
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.6, 8), mat(COR.laranja));
    cone.position.set(12.9, 0.09, 3.2);
    cone.castShadow = true;
    s.add(cone, caixa(0.5, 0.06, 0.5, mat(COR.laranja), 12.9, -0.19, 3.2));
    // paredes
    const parede = mat(COR.parede);
    s.add(caixa(16.6, 4.6, 0.3, parede, 0, 2.3, -5.25));
    s.add(caixa(0.3, 4.6, 10.8, mat(COR.paredeEscura), -8.15, 2.3, 0.15));
    // porta de enrolar na parede do fundo
    const porta = mat(0x55505b);
    for (let i = 0; i < 9; i++) s.add(caixa(3.2, 0.3, 0.06, porta, 5.4, 0.3 + i * 0.36, -5.07));
    s.add(caixa(3.5, 0.3, 0.16, mat(0x2a262e), 5.4, 3.55, -5.05));
    // letreiro
    const letreiro = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), new THREE.MeshBasicMaterial({ map: letreiroTex(), transparent: true }));
    letreiro.position.set(-1, 3.75, -5.08);
    s.add(letreiro);
    // luminárias
    const lampM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1df, emissiveIntensity: 1.6 });
    for (const x of [-5.2, -1, 3.2]) s.add(caixa(1.6, 0.08, 0.16, lampM, x, 4.45, -5.0));
    // armário de ferramentas na parede da esquerda
    const arm = mat(COR.laranjaEscuro, { roughness: 0.5, metalness: 0.2 });
    s.add(caixa(0.8, 1.5, 2.2, arm, -7.55, 0.75, -2.6));
    for (let i = 0; i < 4; i++) s.add(caixa(0.04, 0.05, 1.8, mat(0x2a1206), -7.13, 0.35 + i * 0.32, -2.6));
    s.add(caixa(0.6, 0.06, 2.4, mat(COR.metal, { metalness: 0.5 }), -7.6, 1.55, -2.6));
    // painel de ferramentas
    s.add(caixa(0.06, 1.4, 2.6, mat(0x45404b), -7.97, 2.6, -2.6));
    for (let i = 0; i < 5; i++) s.add(caixa(0.06, 0.5 + (i % 2) * 0.25, 0.08, mat(COR.metal, { metalness: 0.6 }), -7.9, 2.6, -3.6 + i * 0.5));
    // pilha de pneus
    const pneuG = new THREE.CylinderGeometry(0.5, 0.5, 0.32, 14);
    for (let i = 0; i < 4; i++) {
      const p = new THREE.Mesh(pneuG, mat(COR.pneu, { roughness: 0.95 }));
      p.position.set(-6.7, 0.17 + i * 0.33, -4.35);
      p.castShadow = true;
      s.add(p);
    }
    // tambores de óleo
    const tamborG = new THREE.CylinderGeometry(0.38, 0.38, 1.1, 12);
    [[-5.5, -4.5], [-4.7, -4.6]].forEach(([x, z]) => {
      const t = new THREE.Mesh(tamborG, mat(0x302c34, { metalness: 0.3, roughness: 0.6 }));
      t.position.set(x, 0.55, z);
      t.castShadow = true;
      s.add(t, caixa(0.8, 0.1, 0.8, mat(COR.laranja), x, 0.8, z));
    });
    // bancada no fundo
    s.add(caixa(2.6, 0.12, 0.9, mat(0x6b5a48), 1.8, 1.0, -4.6), caixa(0.1, 1.0, 0.8, mat(0x3a3540), 0.6, 0.5, -4.6), caixa(0.1, 1.0, 0.8, mat(0x3a3540), 3.0, 0.5, -4.6));
    s.add(caixa(0.5, 0.35, 0.4, mat(0xb9b4ad, { metalness: 0.4 }), 1.2, 1.24, -4.6));
  }

  private montarElevador() {
    const s = this.scene;
    const coluna = mat(COR.laranja, { roughness: 0.5, metalness: 0.15 });
    for (const z of [-1.55, 1.55]) {
      s.add(caixa(0.4, 3.8, 0.4, coluna, -1, 1.9, z));
      s.add(caixa(0.9, 0.08, 0.9, mat(0x45404b), -1, 0.04, z));
    }
    s.add(caixa(0.3, 0.3, 3.5, coluna, -1, 3.85, 0));
    // os braços sobem com o carro
    const bracos = new THREE.Group();
    const bm = mat(0x45404b, { metalness: 0.4, roughness: 0.5 });
    for (const z of [-1.2, 1.2]) for (const x of [-2.2, 0.2]) bracos.add(caixa(1.4, 0.1, 0.16, bm, x, 0, z * 0.9));
    s.add(bracos);
    return bracos;
  }

  private montarCelular() {
    const g = new THREE.Group();
    const corpo = new THREE.Mesh(new THREE.BoxGeometry(1.62, 3.24, 0.14), mat(0x121014, { roughness: 0.35, metalness: 0.4 }));
    corpo.castShadow = true;
    g.add(corpo);
    const tela = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.0), new THREE.MeshBasicMaterial({ map: this.telaCel.t, toneMapped: false }));
    tela.position.z = 0.072;
    g.add(tela);
    g.position.set(6.4, 3.5, -2.6);
    g.scale.setScalar(1.45);
    this.scene.add(g);
    return g;
  }

  private montarBalcao() {
    const s = this.scene;
    const g = new THREE.Group();
    g.add(caixa(2.4, 1.1, 0.9, mat(0x3a3540), 0, 0.55, 0), caixa(2.6, 0.08, 1.05, mat(0x6b5a48), 0, 1.14, 0));
    const monitor = new THREE.Group();
    monitor.add(caixa(1.62, 1.04, 0.08, mat(0x121014, { metalness: 0.4 }), 0, 0, 0));
    const tela = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.94), new THREE.MeshBasicMaterial({ map: this.telaMon.t, toneMapped: false }));
    tela.position.z = 0.042;
    monitor.add(tela);
    monitor.position.set(0, 1.85, -0.1);
    g.add(monitor, caixa(0.12, 0.5, 0.12, mat(0x121014), 0, 1.4, -0.15));
    g.position.set(-5.4, 0, 3.2);
    g.rotation.y = Math.PI / 4;
    s.add(g);
  }

  redimensionar() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, r.width), h = Math.max(1, r.height);
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.retrato = w / h < 1;
    // em pé (celular) o quadro é estreito: abre um pouco a lente e a câmera recua (ver filmar)
    this.cam.fov = this.retrato ? 40 : 30;
    // o assunto sai do meio da tela para o lado oposto ao texto
    this.cam.setViewOffset(w, h, -this.enquadre.x * w, this.enquadre.y * h, w, h);
    this.cam.updateProjectionMatrix();
  }

  /** o roteiro inteiro: tudo é função de p */
  pose(p: number, t = 0) {
    this.p = p;
    this.filmar(); // a câmera primeiro: o celular precisa saber para onde olhar
    const heroi = false;
    // o carro: entra (0 a 0.2), sobe no elevador (0.7 a 0.78), desce (0.82 a 0.88), sai de ré (0.88 a 1)
    let x: number, y: number;
    if (heroi) {
      x = -1;
      y = 1.25;
    } else {
      const entra = ease(seg(p, 0.02, 0.2));
      const sai = easeIO(seg(p, 0.88, 1));
      x = THREE.MathUtils.lerp(11.6, -1, entra) + sai * 12.6;
      y = 1.25 * easeIO(seg(p, 0.7, 0.78)) * (1 - easeIO(seg(p, 0.82, 0.88)));
    }
    const dx = x - this.carro.g.position.x;
    this.distRoda += dx;
    const rua = x > 8.7 ? -0.21 : x > 8.2 ? -0.21 * ((x - 8.2) / 0.5) : 0;
    this.carro.g.position.set(x, y + rua, 0);
    for (const r of this.carro.rodas) r.rotation.y = this.distRoda / 0.43;
    this.bracos.position.set(0, 0.36 + y, 0);
    this.bracos.visible = x < 1.5;
    // faróis acesos enquanto o carro anda
    const andando = heroi ? 0 : seg(p, 0.02, 0.06) * (1 - seg(p, 0.18, 0.22)) + seg(p, 0.88, 0.9);
    this.farolLuz.intensity = andando * 6;
    this.farolLuz.position.set(x - 2.6, 0.8, 0);
    // o flash das fotos do check-in
    const f = heroi ? 0 : [0.205, 0.215, 0.225, 0.235].reduce((m, c) => Math.max(m, 1 - Math.abs(p - c) / 0.004), 0);
    this.flash.intensity = clamp(f) * 40;
    // o mecânico mexe o braço
    this.mecanico.bracoD.rotation.z = -0.4 + Math.sin(t * 2.2) * 0.12;
    // o sinal do elevador
    const aprovado = p >= 0.68 && p < (heroi ? 2 : 0.95);
    const cor = aprovado ? COR.verde : COR.ambar;
    (this.sinal.material as THREE.MeshStandardMaterial).color.setHex(cor);
    (this.sinal.material as THREE.MeshStandardMaterial).emissive.setHex(cor);
    this.sinalLuz.color.setHex(cor);
    // o celular flutua de leve e olha para a câmera
    // o celular do cliente só aparece quando o orçamento é enviado, e cresce na cena
    const aparece = easeIO(seg(p, 0.4, 0.47));
    this.celular.visible = aparece > 0.01;
    this.celular.scale.setScalar(1.45 * Math.max(0.01, aparece));
    this.celular.position.y = 3.5 + Math.sin(t * 1.3) * 0.08;
    this.celular.lookAt(this.cam.position);
    this.celular.rotateZ(-0.06);
    this.atualizarTelas(p);
    this.renderizar();
  }

  private atualizarTelas(p: number) {
    const etapa: 1 | 2 | 3 | 4 = p < 0.26 ? 1 : p < 0.5 ? 2 : p < 0.8 ? 3 : 4;
    const e: EstadoTela = {
      etapa,
      fotos: Math.floor(clamp((p - 0.2) / 0.04) * 4),
      enviado: p >= 0.42,
      marcados: p >= 0.6 ? 2 : p >= 0.55 ? 1 : 0,
      apertando: clamp(1 - Math.abs(p - 0.655) / 0.012),
      aprovado: p >= 0.67,
      pago: p >= 0.86,
      assinado: p >= 0.92,
    };
    const chave = JSON.stringify(e);
    if (chave !== this.chaveCel) {
      this.chaveCel = chave;
      desenharCelular(this.telaCel.ctx, e);
      this.telaCel.t.needsUpdate = true;
    }
    const itens = Math.floor(clamp((p - 0.28) / 0.12) * 3);
    const chaveM = `${statusEm(p)[1]}|${itens}`;
    if (chaveM !== this.chaveMon) {
      this.chaveMon = chaveM;
      desenharMonitor(this.telaMon.ctx, p, itens);
      this.telaMon.t.needsUpdate = true;
    }
  }

  /** posiciona a câmera de cinema no capítulo (fracionado) da história */
  private filmar() {
    const n = TOMADAS.length - 1;
    const c = clamp(this.tomada, 0, n);
    const i = Math.min(n - 1, Math.floor(c));
    const k = easeIO(c - i);
    const a = TOMADAS[i], b = TOMADAS[i + 1];
    const pos = new THREE.Vector3(...a.pos).lerp(new THREE.Vector3(...b.pos), k);
    this.alvo.set(...a.alvo).lerp(new THREE.Vector3(...b.alvo), k);
    // no meio do voo a câmera sobe um pouco: passa por cima do que está entre as duas tomadas
    pos.y += Math.sin(k * Math.PI) * 1.6;
    // em pé, a câmera recua para o assunto caber na largura estreita
    const recuo = (this.retrato ? 1.55 : 1) / this.camera.zoom;
    pos.sub(this.alvo).multiplyScalar(recuo).add(this.alvo);
    // um giro pequeno que o GSAP pode animar (respiração da câmera)
    pos.sub(this.alvo).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.camera.giro).add(this.alvo);
    this.cam.position.copy(pos);
    this.cam.lookAt(this.alvo.x, this.alvo.y + this.camera.sobe, this.alvo.z);
  }

  private renderizar() {
    this.filmar();
    const t0 = performance.now();
    this.renderer.render(this.scene, this.cam);
    this.tempos.push(performance.now() - t0);
    if (this.tempos.length >= 30) {
      const media = this.tempos.reduce((a, b) => a + b, 0) / this.tempos.length;
      this.tempos = [];
      if (media > 22 && this.dpr > 0.75) {
        this.dpr = Math.max(0.75, this.dpr - 0.25);
        this.renderer.setPixelRatio(this.dpr);
        this.redimensionar();
      }
    }
  }

  /** a página escondeu o palco ou parou: mais nenhum quadro até voltar */
  get lento() { return this.dpr <= 0.75; }

  /** desenha uma vez a cena já pronta (para o poster e para quem pediu menos movimento) */
  quadro(p: number) {
    this.pose(p, 0);
  }

  destruir() {
    this.renderer.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mt = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mt)) mt.forEach((x) => x.dispose());
      else mt?.dispose?.();
    });
    this.renderer.forceContextLoss();
  }
}

/**
 * A página pode rodar a oficina ao vivo? Precisa de WebGL com placa de vídeo de verdade: sem GPU o navegador
 * cai num WebGL de software (SwiftShader, llvmpipe), e a cena animada travaria a página inteira. Nesses casos
 * fica a imagem pronta. `?3d=1` na URL força o 3D (para testar).
 */
export function temWebGL() {
  try {
    if (new URLSearchParams(location.search).get('3d') === '1') return true;
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return false;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const placa = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(placa);
  } catch {
    return false;
  }
}

/**
 * O script da landing (v2: a história imersiva). O kit da skill (system.js, motion.js, layout.js) cuida do menu, dos hovers, da
 * entrada do herói e dos momentos; aqui fica só o que é do OficinaOS:
 *  - a oficina 3D do herói (three.js, carregada depois da página, com botão de pausa);
 *  - a cena grande de "Como funciona", presa à rolagem pelo GSAP ScrollTrigger;
 *  - o loop da OS aberta no painel;
 *  - o vídeo do defeito, que toca só enquanto aparece;
 *  - o formulário, que grava o interessado na API (JSON) e só confirma depois da resposta.
 * Celular, "menos movimento" e navegador sem WebGL ficam com as imagens prontas: nada some.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

const menosMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
const telaGrande = (min: number) => matchMedia(`(min-width: ${min}px)`).matches;

const ICONE_PAUSA = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>';
const ICONE_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l8 5-8 5z"/></svg>';

function botaoPausa(dono: HTMLElement, aoMudar: (pausado: boolean) => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'loop-pause';
  // botão de alternar: o nome fica fixo e o estado vai em aria-pressed (é assim que o leitor de tela anuncia)
  b.setAttribute('aria-label', 'Pausar a animação');
  b.setAttribute('aria-pressed', 'false');
  b.innerHTML = ICONE_PAUSA;
  let pausado = false;
  b.addEventListener('click', () => {
    pausado = !pausado;
    b.innerHTML = pausado ? ICONE_PLAY : ICONE_PAUSA;
    b.setAttribute('aria-pressed', String(pausado));
    aoMudar(pausado);
  });
  dono.append(b);
  return b;
}

/* ------------------------------------------------------------------ a oficina 3D */

async function carregar3D() {
  const m = await import('./oficina3d');
  return m;
}

/* ---------------------------------------------------------- a história: a oficina presa à rolagem */

async function historia() {
  const secao = document.getElementById('historia');
  const palco = document.getElementById('historia-palco');
  if (!secao || !palco || menosMovimento) return;
  const m = await carregar3D();
  if (!m.temWebGL()) return; // sem placa de vídeo: os capítulos ficam como blocos com a imagem de cada tomada
  await Promise.all([document.fonts.load('600 40px "Reddit Sans"'), document.fonts.load('400 40px "Reddit Sans"')]).catch(() => {});

  const caps = [...secao.querySelectorAll<HTMLElement>('.cap')];
  const trilha = [...secao.querySelectorAll<HTMLAnchorElement>('.historia__trilha a')];
  const N = caps.length - 1;
  const P = m.P_DO_CAPITULO;
  /** a última parte da rolagem segura o capítulo final na tela antes de soltar a página */
  const FOLGA = (N + 1) / N; // a história tem N + 1 telas de rolagem: a última segura o fim

  secao.style.setProperty('--caps', String(caps.length));
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  palco.prepend(canvas);
  document.documentElement.classList.add('historia-viva');
  const oficina = new m.Oficina(canvas, 'cena');

  // o assunto fica do lado oposto ao texto: à direita no computador, em cima no celular
  const enquadrar = () => {
    oficina.enquadre = telaGrande(1024) ? { x: 0.17, y: 0 } : { x: 0, y: 0.2 };
    oficina.redimensionar();
  };
  enquadrar();
  new ResizeObserver(enquadrar).observe(canvas);

  /** o capítulo atual, fracionado (0 a N); segue a rolagem com inércia */
  const estado = { c: 0 };
  const pDoCapitulo = (c: number) => {
    const i = Math.min(N - 1, Math.max(0, Math.floor(c)));
    const k = Math.min(1, Math.max(0, c - i));
    return P[i] + (P[i + 1] - P[i]) * k;
  };

  const textos = (c: number) => {
    caps.forEach((cap, i) => {
      const d = c - i;
      const o = Math.max(0, 1 - Math.abs(d) * 1.9);
      cap.style.opacity = String(o);
      cap.style.transform = `translate3d(0, ${(-d * 46).toFixed(1)}px, 0)`;
      cap.classList.toggle('is-on', o > 0.04);
    });
    const atual = Math.round(c);
    trilha.forEach((a, i) => {
      a.classList.toggle('is-on', i + 1 === atual);
      a.classList.toggle('is-feito', i + 1 < atual);
    });
  };

  let visivel = true;
  new IntersectionObserver(([e]) => { visivel = e.isIntersecting; }).observe(secao);
  // parada, a cena ainda se mexe de leve (a câmera respira, o mecânico trabalha): o botão de pausa congela isso
  let pausado = false;
  let relogio = 0;
  gsap.ticker.add((tempo, delta) => {
    if (!visivel) return;
    if (!pausado) relogio += delta / 1000;
    oficina.camera.giro = Math.sin(relogio * 0.35) * 0.018;
    oficina.tomada = estado.c;
    oficina.pose(pDoCapitulo(estado.c), relogio);
    textos(estado.c);
  });
  botaoPausa(palco, (p) => { pausado = p; });

  const alvoDaRolagem = (progresso: number) => Math.min(N, progresso * N * FOLGA);
  ScrollTrigger.create({
    trigger: secao,
    start: 'top top',
    end: 'bottom bottom',
    onUpdate: (st) => gsap.to(estado, { c: alvoDaRolagem(st.progress), duration: 0.7, ease: 'power2.out', overwrite: true }),
    onRefresh: (st) => { estado.c = alvoDaRolagem(st.progress); },
  });

  // o trilho leva a cada capítulo
  trilha.forEach((a, i) => a.addEventListener('click', (ev) => {
    ev.preventDefault();
    const altura = secao.offsetHeight - innerHeight;
    window.scrollTo({ top: secao.offsetTop + ((i + 1) / (N * FOLGA)) * altura + 2, behavior: 'smooth' });
  }));

  // a entrada: a câmera chega perto e o texto da abertura sobe, uma vez
  oficina.camera.zoom = 0.82;
  gsap.to(oficina.camera, { zoom: 1, duration: 1.8, ease: 'power3.out' });
  gsap.from(caps[0].querySelectorAll('.cap__texto > *'), { y: 28, opacity: 0, duration: 0.9, stagger: 0.08, ease: 'power3.out', delay: 0.15 });
}

/* ---------------------------------------------------------- as seções que entram ao rolar */

function revelar() {
  if (menosMovimento) return;
  const fora = (el: Element) => !el.closest('#historia');
  const alvos = [
    ...document.querySelectorAll('main > section .section-head, main > section .wrap > .grid > *, .planos__cards > .card, .faq__item, #recursos .card, .form-painel'),
  ].filter((el) => fora(el) && !el.matches('.app, #recursos .grid, .planos__cards') && !el.querySelector('.app'));
  alvos.forEach((el) => el.setAttribute('data-revela', ''));
  document.documentElement.classList.add('revela-viva');
  ScrollTrigger.batch('[data-revela]', {
    start: 'top 90%',
    once: true,
    onEnter: (lote) => gsap.to(lote, { opacity: 1, y: 0, duration: 0.9, stagger: 0.08, ease: 'power3.out', overwrite: true }),
  });
  // a janela do painel cresce enquanto entra na tela
  const app = document.querySelector('.app');
  if (app) {
    gsap.fromTo(app, { opacity: 0.2, y: 80, scale: 0.92 }, {
      opacity: 1, y: 0, scale: 1, ease: 'none',
      scrollTrigger: { trigger: app, start: 'top 98%', end: 'top 45%', scrub: 0.6 },
    });
  }
}

/* ---------------------------------------------------- o loop da OS aberta no painel */

function osAberta() {
  const pane = document.getElementById('os-aberta');
  if (!pane) return;
  const chip = pane.querySelector<HTMLElement>('[data-os-chip]')!;
  const btn = pane.querySelector<HTMLElement>('[data-os-btn]')!;
  const aviso = pane.querySelector<HTMLElement>('[data-os-aviso]')!;
  const final = () => {
    chip.textContent = 'Aprovada';
    chip.classList.add('is-ok');
    btn.textContent = 'Orçamento enviado ✓';
    btn.classList.add('is-sent');
    aviso.classList.add('is-on');
  };
  // celular e "menos movimento": a OS já aprovada, parada
  if (menosMovimento || !telaGrande(640)) { final(); return; }

  const tl = gsap.timeline({ repeat: -1, repeatDelay: 1.2, delay: 1 });
  tl.call(() => {
    chip.textContent = 'Em diagnóstico'; chip.classList.remove('is-ok');
    btn.textContent = 'Enviar orçamento pelo WhatsApp'; btn.classList.remove('is-sent');
    aviso.classList.remove('is-on');
  })
    .to({}, { duration: 1.2 })
    .call(() => btn.classList.add('is-press'))
    .to({}, { duration: 0.25 })
    .call(() => { btn.classList.remove('is-press'); btn.textContent = 'Orçamento enviado ✓'; btn.classList.add('is-sent'); chip.textContent = 'Aguardando aprovação'; })
    .to({}, { duration: 1.8 })
    .call(() => { chip.textContent = 'Aprovada'; chip.classList.add('is-ok'); aviso.classList.add('is-on'); })
    .to({}, { duration: 3.2 });
  botaoPausa(pane, (pausado) => (pausado ? tl.pause() : tl.resume()));
}

/* ---------------------------------------------------- o vídeo do defeito */

function video() {
  const v = document.getElementById('video-exemplo') as HTMLVideoElement | null;
  if (!v) return;
  if (menosMovimento) { v.controls = true; return; }
  let pausado = false;
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !pausado) v.play().catch(() => { v.controls = true; });
    else v.pause();
  }, { threshold: 0.4 }).observe(v);
  const quadro = document.getElementById('video-quadro');
  if (quadro) botaoPausa(quadro, (p) => { pausado = p; if (p) v.pause(); else v.play().catch(() => {}); });
}

/* ---------------------------------------------------- o formulário */

function formulario() {
  const form = document.getElementById('form-interesse') as HTMLFormElement | null;
  if (!form) return;
  const status = form.querySelector<HTMLElement>('[data-form-status]')!;
  const tel = form.querySelector<HTMLInputElement>('[name="phone"]')!;
  const nome = form.querySelector<HTMLInputElement>('[name="name"]')!;
  const email = form.querySelector<HTMLInputElement>('[name="email"]')!;

  tel.addEventListener('input', () => {
    const d = tel.value.replace(/\D/g, '').slice(0, 11);
    tel.value = d.length <= 2 ? d
      : d.length <= 6 ? `(${d.slice(0, 2)}) ${d.slice(2)}`
      : d.length <= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
      : `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  });

  const regras: [HTMLInputElement, () => boolean][] = [
    [nome, () => nome.value.trim().length >= 2],
    [tel, () => tel.value.replace(/\D/g, '').length >= 10],
    [email, () => email.value.trim() === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())],
  ];
  const conferir = (campo: HTMLInputElement, ok: boolean) => {
    const erro = document.getElementById(campo.getAttribute('aria-describedby') || '')!;
    if (ok) { campo.removeAttribute('aria-invalid'); erro.hidden = true; }
    else { campo.setAttribute('aria-invalid', 'true'); erro.hidden = false; }
    return ok;
  };
  regras.forEach(([c, ok]) => c.addEventListener('input', () => { if (c.getAttribute('aria-invalid') === 'true') conferir(c, ok()); }));

  // captura: roda antes do handler genérico do kit, que mandaria FormData (a API recebe JSON)
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const ruins = regras.filter(([c, ok]) => !conferir(c, ok())).map(([c]) => c);
    if (ruins.length) {
      status.textContent = ruins.length === 1 ? '1 campo para corrigir.' : `${ruins.length} campos para corrigir.`;
      ruins[0].focus();
      return;
    }
    const botao = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    const espera = setTimeout(() => { status.textContent = 'Enviando'; }, 300);
    botao.disabled = true;
    botao.setAttribute('aria-busy', 'true');
    try {
      const dados = Object.fromEntries(new FormData(form).entries());
      const r = await fetch('/api/v1/prospects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados) });
      if (!r.ok) throw new Error(String(r.status));
      clearTimeout(espera);
      form.reset();
      status.textContent = form.dataset.sent || 'Enviado.';
    } catch {
      clearTimeout(espera);
      status.textContent = 'Não consegui enviar agora. O que você escreveu continua aqui: tente de novo ou chame no WhatsApp.';
    } finally {
      botao.disabled = false;
      botao.removeAttribute('aria-busy');
    }
  }, { capture: true });
}

/* ---------------------------------------------------- tudo começa depois da página pronta */

osAberta();
video();
formulario();
revelar();
const depois = () => { historia().catch(console.error); };
if (document.readyState === 'complete') depois();
else addEventListener('load', depois, { once: true });

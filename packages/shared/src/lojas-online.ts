/**
 * Lojas online de peças (Mercado Livre, Shopee, Amazon, Google Shopping).
 *
 * Nada aqui fala com a loja: a busca é um LINK que abre no navegador de quem
 * está no balcão, e o anúncio escolhido volta para o sistema colado pela
 * pessoa. É o que a oficina já faz hoje, só que sem perder o link no WhatsApp.
 * Scraping, nunca (docs/ROADMAP.md); a API oficial do Mercado Livre responde
 * 403 na busca sem app registrado (conferido em 26/11/2026).
 */

/**
 * O `URL` do WHATWG existe no Node e no navegador, mas o shared não carrega os
 * tipos de nenhum dos dois (tsconfig `types: []`). Só o que se usa aqui.
 */
declare const URL: new (input: string) => {
  href: string;
  protocol: string;
  hostname: string;
  username: string;
  password: string;
};

export const LOJAS_ONLINE = ['mercado_livre', 'shopee', 'amazon', 'google_shopping'] as const;
export type LojaOnline = (typeof LOJAS_ONLINE)[number];

/** A loja de um anúncio colado: as conhecidas, ou "outra" (autopeças com site). */
export const LOJAS_DE_ANUNCIO = ['mercado_livre', 'shopee', 'amazon', 'outra'] as const;
export type LojaDeAnuncio = (typeof LOJAS_DE_ANUNCIO)[number];

export const LOJA_LABELS: Record<LojaOnline | LojaDeAnuncio, string> = {
  mercado_livre: 'Mercado Livre',
  shopee: 'Shopee',
  amazon: 'Amazon',
  google_shopping: 'Google Shopping',
  outra: 'Loja online',
};

/** Teto do link guardado: anúncio do ML com rastreio passa de 600 caracteres. */
export const LINK_DE_OFERTA_MAX = 2000;

const semAcento = (texto: string) => texto.normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * O termo que vai para a busca da loja: a peça e o carro, do jeito que o
 * vendedor escreve no título do anúncio ("pastilha freio gol 2015").
 *
 * Com código do fabricante, o código vai na frente: é a busca mais precisa que
 * existe, e o anúncio sério sempre traz o código no título.
 */
export function termoDeBuscaDaPeca(entrada: {
  description: string;
  partCode?: string | null;
  vehicle?: {
    make?: string | null;
    model?: string | null;
    yearModel?: number | null;
    yearManufacture?: number | null;
  } | null;
}): string {
  const descricao = entrada.description
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}.\-/ ]/gu, ' ');
  const partes: string[] = [];
  const codigo = entrada.partCode?.trim();
  if (codigo) partes.push(codigo);
  partes.push(descricao);

  const modelo = entrada.vehicle?.model?.trim();
  if (modelo) {
    // "C3", "Ka", "i30", "HB20": sozinho traz anúncio de tudo; com a marca, não.
    // "Gol", "Uno", "Onix" a loja acha pelo nome — a marca só alonga a busca
    const ambiguo = modelo.length <= 2 || (modelo.length <= 4 && /\d/.test(modelo));
    if (ambiguo && entrada.vehicle?.make) partes.push(entrada.vehicle.make.trim());
    // "Gol 1.6 MSI Trendline": a loja acha pelo nome, o resto atrapalha
    partes.push(modelo.split(/\s+/)[0]!);
  }
  const ano = entrada.vehicle?.yearModel ?? entrada.vehicle?.yearManufacture;
  if (ano) partes.push(String(ano));

  // palavra repetida (descrição já fala do carro) só piora a busca
  const vistas = new Set<string>();
  const palavras = partes
    .join(' ')
    .split(/\s+/)
    .filter((palavra) => {
      const chave = semAcento(palavra.toLowerCase());
      if (!chave || vistas.has(chave)) return false;
      vistas.add(chave);
      return true;
    });
  return palavras.join(' ').slice(0, 100).trim();
}

/**
 * O link da busca na loja, ordenado pelo MENOR PREÇO quando a loja deixa —
 * a pergunta do balcão é "onde está mais barato".
 */
export function linkDeBuscaNaLoja(loja: LojaOnline, termo: string): string {
  const limpo = termo.trim().replace(/\s+/g, ' ');
  const q = encodeURIComponent(limpo);
  switch (loja) {
    case 'mercado_livre': {
      // o ML usa o termo no caminho, com hífen: lista.mercadolivre.com.br/pastilha-freio-gol
      const caminho = semAcento(limpo.toLowerCase())
        .replace(/[^a-z0-9.\s-]/g, ' ')
        .trim()
        .replace(/[\s-]+/g, '-');
      return `https://lista.mercadolivre.com.br/${caminho}_OrderId_PRICE_NoIndex_True`;
    }
    case 'shopee':
      return `https://shopee.com.br/search?keyword=${q}&order=asc&sortBy=price`;
    case 'amazon':
      return `https://www.amazon.com.br/s?k=${q}&s=price-asc-rank`;
    case 'google_shopping':
      return `https://www.google.com/search?tbm=shop&q=${q}`;
  }
}

const termina = (host: string, dominio: string) => host === dominio || host.endsWith(`.${dominio}`);

/** De que loja é o anúncio, pelo endereço. Link encurtado do app também vale. */
export function lojaDoLink(url: string): LojaDeAnuncio {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'outra';
  }
  if (['mercadolivre.com.br', 'mercadolivre.com', 'mercadolibre.com', 'meli.la'].some((d) => termina(host, d))) {
    return 'mercado_livre';
  }
  if (['shopee.com.br', 'shp.ee'].some((d) => termina(host, d))) return 'shopee';
  if (['amazon.com.br', 'amzn.to', 'a.co'].some((d) => termina(host, d))) return 'amazon';
  return 'outra';
}

/** O nome que aparece para a pessoa: "Mercado Livre", ou o site ("rakuten.com.br"). */
export function nomeDaLojaDoLink(url: string): string {
  const loja = lojaDoLink(url);
  if (loja !== 'outra') return LOJA_LABELS[loja];
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return LOJA_LABELS.outra;
  }
}

/**
 * O link que a pessoa colou, pronto para guardar — ou `null` se não é um link
 * que se possa abrir com segurança.
 *
 * Aceita o texto inteiro do "compartilhar" do aplicativo ("Olha isso no
 * Mercado Livre! https://…"), link sem `https://` e espaço sobrando. Recusa o
 * que não é http(s) (`javascript:` na página do cliente seria um ataque), link
 * com usuário e senha embutidos e endereço sem domínio.
 */
export function normalizarLinkDeOferta(colado: string): string | null {
  const texto = colado.trim();
  if (!texto) return null;
  const achado = texto.match(/https?:\/\/[^\s<>"']+/i)?.[0];
  let candidato = achado ?? texto;
  if (!achado) {
    // "produto.mercadolivre.com.br/MLB-123": sem esquema, mas é um endereço
    if (/\s/.test(candidato) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(candidato)) return null;
    candidato = `https://${candidato}`;
  }
  // pontuação colada no fim da frase não é parte do link
  candidato = candidato.replace(/[).,;!?]+$/, '');

  let url: InstanceType<typeof URL>;
  try {
    url = new URL(candidato);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  if (!url.hostname.includes('.') || url.hostname.endsWith('.')) return null;
  if (/^[\d.]+$/.test(url.hostname) || url.hostname === 'localhost') return null;
  const final = url.href;
  return final.length > LINK_DE_OFERTA_MAX ? null : final;
}

/** O código do anúncio do Mercado Livre ("MLB-1234567890" → "MLB1234567890"), quando dá para ler. */
export function codigoDoAnuncioMercadoLivre(url: string): string | null {
  const achado = url.match(/\b(MLB)-?(\d{6,})\b/i);
  return achado ? `${achado[1]!.toUpperCase()}${achado[2]}` : null;
}

/** "no Mercado Livre", "na Shopee", "na Amazon" — loja tem gênero, e o texto da tela também. */
const FEMININAS = new Set<string>(['Shopee', 'Amazon']);

export function naLoja(nome: string): string {
  if (nome.includes('.')) return `em ${nome}`;
  return `${FEMININAS.has(nome) ? 'na' : 'no'} ${nome}`;
}

export function daLoja(nome: string): string {
  if (nome.includes('.')) return `de ${nome}`;
  return `${FEMININAS.has(nome) ? 'da' : 'do'} ${nome}`;
}

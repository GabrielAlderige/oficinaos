/**
 * Leitura do XML da NF-e do fornecedor (relatório de testes, 27/11): a nota
 * que a autopeça manda por e-mail vira entrada de estoque e conta a pagar sem
 * digitar linha por linha.
 *
 * Puro e sem DOM: roda no navegador e nos testes. O XML da NF-e é regular
 * (layout 4.00 da SEFAZ), então ler as tags pelo nome basta; o que não está
 * lá vem como null e a tela pede para a pessoa completar.
 */

export interface ItemDaNota {
  numero: number;
  codigo: string;
  /** GTIN; "SEM GTIN" vira null */
  ean: string | null;
  descricao: string;
  ncm: string | null;
  unidade: string;
  /** em milésimos, como o resto do sistema guarda quantidade */
  quantidadeMilli: number;
  /** custo de cada unidade, em centavos: produto − desconto + IPI + ST + outras, dividido pela quantidade */
  custoUnitarioCents: number;
  /** total da linha com os mesmos acréscimos */
  totalCents: number;
}

export interface Duplicata {
  numero: string | null;
  vencimento: string;
  valorCents: number;
}

export interface NotaDoFornecedor {
  numero: string | null;
  serie: string | null;
  emissao: string | null;
  chave: string | null;
  fornecedor: { cnpj: string | null; nome: string; fantasia: string | null };
  itens: ItemDaNota[];
  freteCents: number;
  totalCents: number;
  duplicatas: Duplicata[];
}

export class NotaInvalidaError extends Error {}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodificar = (texto: string) =>
  texto
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, nome: string) => ENTIDADES[nome]!)
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .trim();

/** O conteúdo da primeira tag com esse nome (aceita prefixo de namespace, ex.: `nfe:xProd`). */
function tag(bloco: string, nome: string): string | null {
  const achou = new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`).exec(bloco);
  return achou ? decodificar(achou[1]!) : null;
}

function blocos(xml: string, nome: string): string[] {
  const regex = new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`, 'g');
  return [...xml.matchAll(regex)].map((m) => m[1]!);
}

/** "123.45" (ponto decimal, como a SEFAZ manda) → centavos, arredondado. */
function centavos(valor: string | null): number {
  if (!valor) return 0;
  const n = Number(valor);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function milesimos(valor: string | null): number {
  if (!valor) return 0;
  const n = Number(valor);
  return Number.isFinite(n) ? Math.round(n * 1000) : 0;
}

export function lerNotaDoFornecedor(xml: string): NotaDoFornecedor {
  const infNFe = blocos(xml, 'infNFe')[0];
  if (!infNFe) {
    throw new NotaInvalidaError('Este arquivo não parece o XML de uma NF-e. Use o XML que o fornecedor mandou (não o PDF da DANFE).');
  }
  const ide = blocos(infNFe, 'ide')[0] ?? '';
  const emit = blocos(infNFe, 'emit')[0] ?? '';
  const chaveId = /<(?:\w+:)?infNFe[^>]*\sId="NFe(\d{44})"/.exec(xml)?.[1] ?? null;

  const itens = blocos(infNFe, 'det').map((det, indice): ItemDaNota => {
    const prod = blocos(det, 'prod')[0] ?? det;
    const imposto = blocos(det, 'imposto')[0] ?? '';
    const quantidadeMilli = milesimos(tag(prod, 'qCom'));
    const totalCents =
      centavos(tag(prod, 'vProd')) -
      centavos(tag(prod, 'vDesc')) +
      centavos(tag(prod, 'vOutro')) +
      centavos(tag(blocos(imposto, 'IPI')[0] ?? '', 'vIPI')) +
      centavos(tag(imposto, 'vICMSST'));
    const ean = tag(prod, 'cEAN');
    return {
      numero: indice + 1,
      codigo: tag(prod, 'cProd') ?? '',
      ean: ean && /^\d{8,14}$/.test(ean) ? ean : null,
      descricao: tag(prod, 'xProd') ?? `Item ${indice + 1}`,
      ncm: tag(prod, 'NCM'),
      unidade: (tag(prod, 'uCom') ?? 'UN').toUpperCase(),
      quantidadeMilli,
      custoUnitarioCents: quantidadeMilli > 0 ? Math.round((totalCents * 1000) / quantidadeMilli) : totalCents,
      totalCents,
    };
  });
  if (!itens.length) throw new NotaInvalidaError('A nota não tem nenhum produto.');

  const totais = blocos(infNFe, 'ICMSTot')[0] ?? '';
  const duplicatas = blocos(infNFe, 'dup')
    .map((dup) => ({ numero: tag(dup, 'nDup'), vencimento: tag(dup, 'dVenc') ?? '', valorCents: centavos(tag(dup, 'vDup')) }))
    .filter((dup) => /^\d{4}-\d{2}-\d{2}$/.test(dup.vencimento) && dup.valorCents > 0);

  return {
    numero: tag(ide, 'nNF'),
    serie: tag(ide, 'serie'),
    emissao: (tag(ide, 'dhEmi') ?? tag(ide, 'dEmi'))?.slice(0, 10) ?? null,
    chave: chaveId,
    fornecedor: {
      cnpj: tag(emit, 'CNPJ') ?? tag(emit, 'CPF'),
      nome: tag(emit, 'xNome') ?? 'Fornecedor',
      fantasia: tag(emit, 'xFant'),
    },
    itens,
    freteCents: centavos(tag(totais, 'vFrete')),
    totalCents: centavos(tag(totais, 'vNF')),
    duplicatas,
  };
}

/** A unidade da nota no cadastro de peças (o que não casa vira "UN"). */
export function unidadeDaNota(unidade: string): 'UN' | 'PAR' | 'JG' | 'KIT' | 'L' | 'ML' | 'KG' | 'M' {
  const u = unidade.toUpperCase().replace(/[^A-Z]/g, '');
  if (['PAR', 'PR'].includes(u)) return 'PAR';
  if (['JG', 'JOGO'].includes(u)) return 'JG';
  if (['KIT', 'KT'].includes(u)) return 'KIT';
  if (['L', 'LT', 'LITRO'].includes(u)) return 'L';
  if (u === 'ML') return 'ML';
  if (['KG', 'QUILO'].includes(u)) return 'KG';
  if (['M', 'MT', 'METRO'].includes(u)) return 'M';
  return 'UN';
}

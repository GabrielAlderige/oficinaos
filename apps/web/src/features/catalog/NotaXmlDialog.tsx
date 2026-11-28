import {
  formatBRL,
  formatDocument,
  lerNotaDoFornecedor,
  NotaInvalidaError,
  unidadeDaNota,
  type NotaDoFornecedor,
  type Page,
  type Part,
  type PurchaseOrder,
} from '@oficinaos/shared';
import { useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Alert } from '../../components/ui/display';
import { Field, fieldA11y, Select } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '../../components/ui/overlays';
import { api } from '../../lib/api-client';
import { errorMessage } from '../../lib/errors';

/** "nova" = cadastrar a peça com os dados da nota; senão, o id da peça que já existe. */
type Destino = string;

interface Preparada {
  nota: NotaDoFornecedor;
  fornecedorId: string | null;
  fornecedorNome: string;
  /** peças parecidas achadas para cada linha da nota */
  candidatas: Part[][];
}

const soDigitos = (v: string | null) => (v ?? '').replace(/\D/g, '');

/** A peça que casa com a linha da nota: mesmo código do fabricante/SKU ou mesmo EAN. */
async function procurarPecas(codigo: string, ean: string | null): Promise<Part[]> {
  const achadas = new Map<string, Part>();
  for (const termo of [codigo, ean].filter((t): t is string => Boolean(t && t.trim().length >= 3))) {
    const pagina = await api<Page<Part>>(`/parts?q=${encodeURIComponent(termo)}&pageSize=5`);
    for (const peca of pagina.data) achadas.set(peca.id, peca);
  }
  // quem bate o código exato vem primeiro: é quase certo que é a mesma peça
  const exata = (p: Part) =>
    [p.manufacturerCode, p.sku].some((c) => c && c.toUpperCase() === codigo.toUpperCase()) || (ean && p.ean === ean);
  return [...achadas.values()].sort((a, b) => Number(exata(b)) - Number(exata(a)));
}

/**
 * Entrada de estoque pelo XML da NF-e do fornecedor (relatório de testes,
 * 27/11). Lê a nota no navegador e faz o caminho de uma compra de verdade:
 * fornecedor → pedido → recebimento. É o recebimento que dá entrada no
 * estoque (custo médio certo, frete rateado) e cria a conta a pagar com o
 * número da nota e o vencimento — o que a entrada manual não fazia.
 */
export function NotaXmlDialog({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        {open && <Conteudo onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Conteudo({ onDone }: { onDone(): void }) {
  const queryClient = useQueryClient();
  const entrada = useRef<HTMLInputElement>(null);
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [preparada, setPreparada] = useState<Preparada | null>(null);
  const [destinos, setDestinos] = useState<Destino[]>([]);
  const [vencimento, setVencimento] = useState('');
  const [precos, setPrecos] = useState<string[]>([]);
  const [lancando, setLancando] = useState<string | null>(null);

  async function abrir(arquivo: File | undefined) {
    if (!arquivo) return;
    setErro(null);
    setLendo(true);
    try {
      const nota = lerNotaDoFornecedor(await arquivo.text());
      const cnpj = soDigitos(nota.fornecedor.cnpj);
      const fornecedores = cnpj
        ? await api<Page<{ id: string; name: string; document: string | null }>>(`/suppliers?q=${cnpj}`)
        : { data: [] };
      const fornecedor = fornecedores.data.find((f) => soDigitos(f.document) === cnpj) ?? null;
      const candidatas = await Promise.all(nota.itens.map((item) => procurarPecas(item.codigo, item.ean)));
      setPreparada({
        nota,
        fornecedorId: fornecedor?.id ?? null,
        fornecedorNome: fornecedor?.name ?? nota.fornecedor.fantasia ?? nota.fornecedor.nome,
        candidatas,
      });
      setDestinos(candidatas.map((lista, i) => {
        const item = nota.itens[i]!;
        const exata = lista.find(
          (p) =>
            [p.manufacturerCode, p.sku].some((c) => c && c.toUpperCase() === item.codigo.toUpperCase()) ||
            (item.ean && p.ean === item.ean),
        );
        return exata?.id ?? 'nova';
      }));
      setPrecos(nota.itens.map(() => ''));
      setVencimento(nota.duplicatas[0]?.vencimento ?? '');
    } catch (err) {
      setErro(err instanceof NotaInvalidaError ? err.message : 'Não deu para ler este arquivo. Confira se é o XML da nota.');
    } finally {
      setLendo(false);
      if (entrada.current) entrada.current.value = '';
    }
  }

  async function lancar() {
    if (!preparada) return;
    const { nota } = preparada;
    try {
      // 1) o fornecedor: acha pelo CNPJ ou cadastra com o que veio na nota
      setLancando('Cadastrando o fornecedor…');
      let fornecedorId = preparada.fornecedorId;
      if (!fornecedorId) {
        const novo = await api<{ id: string }>('/suppliers', {
          method: 'POST',
          json: {
            name: nota.fornecedor.fantasia ?? nota.fornecedor.nome,
            legalName: nota.fornecedor.nome,
            document: nota.fornecedor.cnpj ?? '',
          },
        });
        fornecedorId = novo.id;
      }

      // 2) as peças que ainda não existem
      setLancando('Cadastrando as peças novas…');
      const pecas: string[] = [];
      for (const [i, item] of nota.itens.entries()) {
        const destino = destinos[i]!;
        if (destino !== 'nova') {
          pecas.push(destino);
          continue;
        }
        const preco = precos[i]?.trim() ? Math.round(Number(precos[i]!.replace(/\./g, '').replace(',', '.')) * 100) : null;
        const nova = await api<Part>('/parts', {
          method: 'POST',
          json: {
            name: item.descricao.slice(0, 160),
            manufacturerCode: item.codigo.slice(0, 60),
            ean: item.ean ?? '',
            ncm: item.ncm && /^\d{8}$/.test(item.ncm) ? item.ncm : '',
            unit: unidadeDaNota(item.unidade),
            salePriceCents: preco && preco > 0 ? preco : null,
            preferredSupplierId: fornecedorId,
          },
        });
        pecas.push(nova.id);
      }

      // 3) pedido + recebimento: é o recebimento que dá entrada e cria a conta a pagar
      setLancando('Dando entrada no estoque…');
      const pedido = await api<PurchaseOrder>('/purchase-orders', {
        method: 'POST',
        json: {
          supplierId: fornecedorId,
          notes: `NF-e ${nota.numero ?? ''}${nota.chave ? ` · chave ${nota.chave}` : ''}`.slice(0, 1000),
          items: nota.itens.map((item, i) => ({
            partId: pecas[i],
            quantity: item.quantidadeMilli / 1000,
            unitCostCents: item.custoUnitarioCents,
          })),
        },
      });
      const pedido2 = await api<{ order: PurchaseOrder }>(`/purchase-orders/${pedido.id}/order`, {
        method: 'POST',
        json: { version: pedido.version },
      });
      await api<PurchaseOrder>(`/purchase-orders/${pedido.id}/receipts`, {
        method: 'POST',
        json: {
          clientRequestId: crypto.randomUUID(),
          invoiceNumber: nota.numero ?? '',
          shippingCents: nota.freteCents,
          payableDueDate: vencimento || null,
          notes: nota.duplicatas.length > 1 ? `${nota.duplicatas.length} duplicatas na nota` : '',
          items: pedido2.order.items.map((linha) => ({
            purchaseOrderItemId: linha.id,
            quantity: linha.quantity,
            unitCostCents: linha.unitCostCents,
          })),
        },
      });

      void queryClient.invalidateQueries({ queryKey: ['parts'] });
      void queryClient.invalidateQueries({ queryKey: ['finance'] });
      toast.success(`Nota ${nota.numero ?? ''} lançada: ${nota.itens.length} itens no estoque e a conta a pagar criada.`);
      onDone();
    } catch (err) {
      setErro(errorMessage(err));
    } finally {
      setLancando(null);
    }
  }

  if (!preparada) {
    return (
      <>
        <DialogHeader
          title="Entrada por nota (XML)"
          description="Use o arquivo XML que o fornecedor manda junto com a nota. O sistema lê as peças, os custos, o frete e o vencimento."
        />
        {erro && <Alert variant="danger">{erro}</Alert>}
        <input
          ref={entrada}
          type="file"
          accept=".xml,text/xml,application/xml"
          className="sr-only"
          aria-label="Arquivo XML da nota"
          onChange={(evento) => void abrir(evento.target.files?.[0])}
        />
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-10 text-center">
          <FileUp className="size-8 text-muted" aria-hidden="true" />
          <Button loading={lendo} onClick={() => entrada.current?.click()}>
            Escolher o XML da nota
          </Button>
          <p className="text-xs text-muted">O PDF (DANFE) não serve: precisa ser o XML.</p>
        </div>
      </>
    );
  }

  const { nota } = preparada;
  return (
    <>
      <DialogHeader
        title={`Nota ${nota.numero ?? ''}${nota.serie ? ` (série ${nota.serie})` : ''}`}
        description={`${preparada.fornecedorNome}${nota.fornecedor.cnpj ? ` · CNPJ ${formatDocument(nota.fornecedor.cnpj)}` : ''} · total ${formatBRL(nota.totalCents)}`}
      />
      <div className="space-y-4">
        {!preparada.fornecedorId && (
          <Alert variant="info">Fornecedor novo: ele será cadastrado com o nome e o CNPJ da nota.</Alert>
        )}
        {erro && <Alert variant="danger">{erro}</Alert>}

        <ul className="divide-y divide-border rounded-lg border border-border">
          {nota.itens.map((item, i) => {
            const candidatas = preparada.candidatas[i] ?? [];
            const nova = destinos[i] === 'nova';
            return (
              <li key={item.numero} className="grid gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center">
                <span className="min-w-0">
                  <span className="block text-sm font-medium [overflow-wrap:break-word]">{item.descricao}</span>
                  <span className="block text-xs text-muted">
                    {[
                      item.codigo && `cód. ${item.codigo}`,
                      `${(item.quantidadeMilli / 1000).toLocaleString('pt-BR')} ${item.unidade}`,
                      `${formatBRL(item.custoUnitarioCents)} cada`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="space-y-1.5">
                  <Select
                    aria-label={`Peça do estoque para ${item.descricao}`}
                    value={destinos[i]}
                    onChange={(evento) =>
                      setDestinos((atual) => atual.map((d, j) => (j === i ? evento.target.value : d)))
                    }
                  >
                    <option value="nova">Cadastrar peça nova</option>
                    {candidatas.map((peca) => (
                      <option key={peca.id} value={peca.id}>
                        {peca.name}
                        {peca.manufacturerCode ? ` (${peca.manufacturerCode})` : ''}
                      </option>
                    ))}
                  </Select>
                  {nova && (
                    <Input
                      aria-label={`Preço de venda de ${item.descricao}`}
                      inputMode="decimal"
                      placeholder="Preço de venda (opcional)"
                      value={precos[i] ?? ''}
                      onChange={(evento) => setPrecos((atual) => atual.map((p, j) => (j === i ? evento.target.value : p)))}
                    />
                  )}
                </span>
              </li>
            );
          })}
        </ul>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Vencimento da conta a pagar"
            htmlFor="nota-vencimento"
            hint={
              nota.duplicatas.length > 1
                ? `A nota tem ${nota.duplicatas.length} boletos; a conta nasce com o primeiro. Divida em parcelas em Financeiro → A pagar.`
                : vencimento
                  ? 'Veio da nota.'
                  : 'Vazio: à vista, vence hoje.'
            }
          >
            <Input
              {...fieldA11y('nota-vencimento', undefined, true)}
              type="date"
              value={vencimento}
              onChange={(evento) => setVencimento(evento.target.value)}
            />
          </Field>
          <div className="text-sm">
            <p>
              Frete: <strong>{formatBRL(nota.freteCents)}</strong>
            </p>
            <p className="text-xs text-muted">Rateado no custo das peças, como numa compra normal.</p>
          </div>
        </div>
      </div>
      <DialogFooter>
        <Button variant="secondary" onClick={() => setPreparada(null)} disabled={Boolean(lancando)}>
          Outra nota
        </Button>
        <Button loading={Boolean(lancando)} onClick={() => void lancar()}>
          {lancando ?? 'Dar entrada e criar conta a pagar'}
        </Button>
      </DialogFooter>
    </>
  );
}

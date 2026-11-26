import {
  formatBRL,
  formatBRLInput,
  linkDeBuscaNaLoja,
  LOJA_LABELS,
  LOJAS_ONLINE,
  daLoja,
  naLoja,
  nomeDaLojaDoLink,
  normalizarLinkDeOferta,
  parseBRL,
  termoDeBuscaDaPeca,
  type LojaOnline,
  type WorkOrder,
  type WorkOrderItem,
} from '@oficinaos/shared';
import { Check, ExternalLink, Link2, Store } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Alert, Badge } from '../../components/ui/display';
import { Field, fieldA11y } from '../../components/ui/field';
import { AdornedInput, Input } from '../../components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '../../components/ui/overlays';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { arrumarBRL } from '../../lib/money-input';
import { useCan } from '../../lib/session';
import { useSetItemOffer } from '../work-orders/api';
import { useSaveWebOffer } from './api';

/**
 * Lojas online no balcão (Mercado Livre, Shopee, Amazon, Google Shopping).
 *
 * Nada aqui fala com a loja: os botões abrem a busca dela numa aba nova, já
 * com a peça e o carro e ordenada pelo menor preço. A pessoa escolhe o anúncio
 * e cola o link de volta — no item da OS (para comprar e, se quiser, para o
 * cliente ver no orçamento) ou nos anúncios salvos (para disputar o
 * comparador). Scraping, nunca.
 */

/** As cores de cada loja ficam num ponto: o botão é do sistema, a loja só se reconhece. */
const COR_DA_LOJA: Record<LojaOnline, string> = {
  mercado_livre: 'bg-[#ffe600]',
  shopee: 'bg-[#ee4d2d]',
  amazon: 'bg-[#ff9900]',
  google_shopping: 'bg-[#4285f4]',
};

export function BotoesDeLojas({ termo, className }: { termo: string; className?: string }) {
  const vazio = termo.trim().length < 2;
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {LOJAS_ONLINE.map((loja) =>
        vazio ? (
          <Button key={loja} size="sm" variant="secondary" disabled>
            <span className={cn('size-2 rounded-full', COR_DA_LOJA[loja])} aria-hidden="true" />
            {LOJA_LABELS[loja]}
          </Button>
        ) : (
          <Button key={loja} asChild size="sm" variant="secondary">
            <a
              href={linkDeBuscaNaLoja(loja, termo)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Procurar "${termo}" ${naLoja(LOJA_LABELS[loja])} (abre em outra aba)`}
            >
              <span className={cn('size-2 rounded-full', COR_DA_LOJA[loja])} aria-hidden="true" />
              {LOJA_LABELS[loja]}
              <ExternalLink className="text-muted" aria-hidden="true" />
            </a>
          </Button>
        ),
      )}
    </div>
  );
}

/** O link do anúncio, pequeno, com o nome da loja: "Mercado Livre ↗". */
export function LinkDoAnuncio({ url, rotulo, className }: { url: string; rotulo?: string; className?: string }) {
  const loja = nomeDaLojaDoLink(url);
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'inline-flex items-center gap-1 text-xs font-medium text-accent underline-offset-2 hover:underline dark:text-accent-bright',
        className,
      )}
    >
      <Link2 className="size-3.5" aria-hidden="true" />
      {rotulo ?? `Anúncio ${naLoja(loja)}`}
      <ExternalLink className="size-3" aria-hidden="true" />
      <span className="sr-only">(abre em outra aba)</span>
    </a>
  );
}

/** Campo do link colado, que já diz de que loja é — ou por que não serve. */
function CampoDoLink({
  id,
  valor,
  onChange,
  autoFocus,
}: {
  id: string;
  valor: string;
  onChange(valor: string): void;
  autoFocus?: boolean;
}) {
  const link = valor.trim() ? normalizarLinkDeOferta(valor) : null;
  const invalido = valor.trim().length > 0 && !link;
  return (
    <Field
      label="Link do anúncio"
      htmlFor={id}
      error={invalido ? 'Isso não parece um link. Copie o endereço do anúncio (começa com https://).' : undefined}
      hint="Pode colar o texto inteiro do “compartilhar” do aplicativo: o sistema pega só o link."
    >
      <div className="space-y-1.5">
        <Input
          {...fieldA11y(id, invalido ? 'erro' : undefined, true)}
          inputMode="url"
          autoFocus={autoFocus}
          placeholder="https://produto.mercadolivre.com.br/MLB-…"
          value={valor}
          onChange={(event) => onChange(event.target.value)}
        />
        {link && (
          <p className="flex items-center gap-1.5 text-xs text-success">
            <Check className="size-3.5" aria-hidden="true" />
            Anúncio {daLoja(nomeDaLojaDoLink(link))} reconhecido
          </p>
        )}
      </div>
    </Field>
  );
}

// ------------------------------------------------------------ item da OS

/**
 * "Link da peça" no item da OS. É o caso do balcão: a oficina não tem a peça,
 * acha no Mercado Livre e quer (1) guardar de onde vai comprar e, se quiser,
 * (2) mandar o link no orçamento — para o cliente ver a peça, ou para ele
 * mesmo comprar e trazer.
 */
export function ItemAnuncioDialog({ order, item, onClose }: { order: WorkOrder; item: WorkOrderItem; onClose(): void }) {
  const salvar = useSetItemOffer(order.id);
  const veCusto = useCan('parts:view_cost');
  const [link, setLink] = useState(item.offerUrl ?? '');
  const [mostrar, setMostrar] = useState(item.offerVisibleToCustomer || item.sourcing === 'CUSTOMER_PROVIDED');
  const [custo, setCusto] = useState(item.unitCostCents ? formatBRLInput(item.unitCostCents) : '');
  const [erro, setErro] = useState<string | null>(null);

  const termo = termoDeBuscaDaPeca({ description: item.description, partCode: item.partCode, vehicle: order.vehicle });
  const linkLimpo = link.trim() ? normalizarLinkDeOferta(link) : null;
  const clienteCompra = item.sourcing === 'CUSTOMER_PROVIDED';

  async function gravar(url: string | null) {
    setErro(null);
    const custoCents = custo.trim() ? parseBRL(custo) : null;
    if (custo.trim() && custoCents === null) {
      setErro('Confira o custo: use só números, como 89,90.');
      return;
    }
    try {
      await salvar.mutateAsync({
        itemId: item.id,
        url,
        visibleToCustomer: url !== null && mostrar,
        ...(veCusto && custoCents !== null ? { costCents: custoCents } : {}),
      });
      toast.success(url ? 'Link da peça guardado.' : 'Link tirado do item.');
      onClose();
    } catch (err) {
      setErro(errorMessage(err));
    }
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onClose()}>
      <DialogContent>
        <DialogHeader
          title="Link da peça na loja online"
          description={`${item.description} · ${order.vehicle.make} ${order.vehicle.model}`}
        />
        <div className="space-y-5">
          {erro && <Alert variant="danger">{erro}</Alert>}

          <section aria-labelledby="procurar-nas-lojas" className="space-y-2">
            <h3 id="procurar-nas-lojas" className="flex items-center gap-1.5 text-sm font-medium">
              <Store className="size-4 text-muted" aria-hidden="true" />
              1. Procure a peça
            </h3>
            <p className="text-xs text-muted">
              Abre a loja já buscando <span className="font-medium text-foreground">“{termo}”</span>, do menor preço para o
              maior.
            </p>
            <BotoesDeLojas termo={termo} />
          </section>

          <section aria-labelledby="colar-o-anuncio" className="space-y-3">
            <h3 id="colar-o-anuncio" className="text-sm font-medium">
              2. Cole aqui o anúncio escolhido
            </h3>
            <CampoDoLink id="item-anuncio-link" valor={link} onChange={setLink} autoFocus={!item.offerUrl} />
            {veCusto && (
              <Field
                label="Quanto custa no anúncio (com frete)"
                htmlFor="item-anuncio-custo"
                hint="Vira o custo do item: é o que mostra a sua margem. O cliente nunca vê."
              >
                <AdornedInput
                  {...fieldA11y('item-anuncio-custo', undefined, true)}
                  leading="R$"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={custo}
                  onChange={(event) => setCusto(event.target.value)}
                  onBlur={(event) => setCusto(arrumarBRL(event.target.value))}
                />
              </Field>
            )}
            {veCusto && item.unitCostCents !== null && item.unitPriceCents > 0 && (
              <p className="text-xs text-muted">
                Cobrando {formatBRL(item.unitPriceCents)} por unidade
                {item.unitCostCents > 0 &&
                  ` · margem de ${Math.round(((item.unitPriceCents - item.unitCostCents) / item.unitCostCents) * 100)}%`}
                .
              </p>
            )}
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4"
                checked={mostrar}
                disabled={!linkLimpo}
                onChange={(event) => setMostrar(event.target.checked)}
              />
              <span>
                Mostrar o link no orçamento do cliente
                <span className="block text-xs text-muted">
                  {clienteCompra
                    ? 'A peça é do cliente: ele vê o link com o aviso “compre por aqui e traga para a oficina”.'
                    : 'O cliente vê a peça que vai no carro. Atenção: o anúncio mostra o preço da loja.'}
                </span>
              </span>
            </label>
            {item.approvalStatus !== 'DRAFT' && mostrar && (
              <Alert variant="info">
                O orçamento que já foi enviado não muda. O link aparece para o cliente no próximo envio.
              </Alert>
            )}
          </section>
        </div>
        <DialogFooter>
          {item.offerUrl && (
            <Button variant="ghost" className="mr-auto" loading={salvar.isPending} onClick={() => void gravar(null)}>
              Tirar o link
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={salvar.isPending}
            disabled={!linkLimpo}
            onClick={() => linkLimpo && void gravar(linkLimpo)}
          >
            Guardar link
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------- anúncio salvo (comparador)

/**
 * "Salvar anúncio": o que a pessoa achou na loja entra no comparador de todo
 * mundo da oficina. O mesmo link de novo atualiza o preço.
 */
export function SalvarAnuncioDialog({
  aberto,
  termo,
  vehicleId,
  onClose,
  onSalvo,
}: {
  aberto: boolean;
  termo: string;
  vehicleId: string | null;
  onClose(): void;
  onSalvo(): void;
}) {
  const salvar = useSaveWebOffer();
  const [link, setLink] = useState('');
  const [titulo, setTitulo] = useState('');
  const [marca, setMarca] = useState('');
  const [preco, setPreco] = useState('');
  const [frete, setFrete] = useState('');
  const [prazo, setPrazo] = useState('');
  const [erro, setErro] = useState<string | null>(null);

  function limpar() {
    setLink('');
    setTitulo('');
    setMarca('');
    setPreco('');
    setFrete('');
    setPrazo('');
    setErro(null);
  }

  async function gravar() {
    setErro(null);
    const url = normalizarLinkDeOferta(link);
    const precoCents = parseBRL(preco);
    const freteCents = frete.trim() ? parseBRL(frete) : 0;
    const prazoDias = prazo.trim() ? Number(prazo) : null;
    if (!url) return setErro('Cole o link do anúncio.');
    if (!precoCents) return setErro('Informe o preço do anúncio.');
    if (freteCents === null) return setErro('Confira o frete: use só números, como 19,90.');
    if (prazoDias !== null && (!Number.isInteger(prazoDias) || prazoDias < 0 || prazoDias > 120)) {
      return setErro('O prazo é em dias, de 0 a 120.');
    }
    try {
      const salvo = await salvar.mutateAsync({
        url,
        title: titulo.trim() || termo,
        brand: marca,
        code: '',
        priceCents: precoCents,
        shippingCents: freteCents,
        leadTimeDays: prazoDias,
        vehicleId,
      });
      toast.success(`Anúncio ${daLoja(salvo.storeName)} salvo: ${formatBRL(salvo.totalCents)} com frete.`);
      limpar();
      onSalvo();
    } catch (err) {
      setErro(errorMessage(err));
    }
  }

  return (
    <Dialog
      open={aberto}
      onOpenChange={(proximo) => {
        if (!proximo) {
          limpar();
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader
          title="Salvar anúncio de loja online"
          description="Entra no comparador ao lado do estoque, das listas e das cotações — para você e para o resto da equipe."
        />
        <div className="space-y-4">
          {erro && <Alert variant="danger">{erro}</Alert>}
          <CampoDoLink id="anuncio-link" valor={link} onChange={setLink} autoFocus />
          <Field label="Que peça é" htmlFor="anuncio-titulo" hint="Como aparece no anúncio: é por aqui que a busca acha de novo.">
            <Input
              {...fieldA11y('anuncio-titulo', undefined, true)}
              placeholder={termo || 'Pastilha de freio dianteira Gol G5'}
              value={titulo}
              maxLength={200}
              onChange={(event) => setTitulo(event.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Preço" htmlFor="anuncio-preco">
              <AdornedInput
                {...fieldA11y('anuncio-preco')}
                leading="R$"
                inputMode="decimal"
                placeholder="0,00"
                value={preco}
                onChange={(event) => setPreco(event.target.value)}
                onBlur={(event) => setPreco(arrumarBRL(event.target.value))}
              />
            </Field>
            <Field label="Frete" htmlFor="anuncio-frete" hint="Vazio = frete grátis.">
              <AdornedInput
                {...fieldA11y('anuncio-frete', undefined, true)}
                leading="R$"
                inputMode="decimal"
                placeholder="0,00"
                value={frete}
                onChange={(event) => setFrete(event.target.value)}
                onBlur={(event) => setFrete(arrumarBRL(event.target.value))}
              />
            </Field>
            <Field label="Chega em" htmlFor="anuncio-prazo" hint="Dias, como o anúncio promete.">
              <AdornedInput
                {...fieldA11y('anuncio-prazo', undefined, true)}
                trailing="dias"
                inputMode="numeric"
                placeholder="—"
                value={prazo}
                onChange={(event) => setPrazo(event.target.value.replace(/\D/g, '').slice(0, 3))}
              />
            </Field>
            <Field label="Marca" htmlFor="anuncio-marca">
              <Input
                {...fieldA11y('anuncio-marca')}
                placeholder="Cobreq, Bosch…"
                value={marca}
                maxLength={80}
                onChange={(event) => setMarca(event.target.value)}
              />
            </Field>
          </div>
          <p className="text-xs text-muted">
            Preço de loja online muda toda semana: o comparador mostra a data em que foi salvo, e o anúncio sai dele depois
            de 90 dias.
          </p>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={salvar.isPending} onClick={() => void gravar()}>
            Salvar anúncio
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Selo "loja online" na oferta do comparador. */
export function SeloLojaOnline() {
  return (
    <Badge tone="neutral">
      <Store className="size-3" aria-hidden="true" /> Loja online
    </Badge>
  );
}

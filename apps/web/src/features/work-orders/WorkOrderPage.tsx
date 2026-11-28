import {
  type Attachment,
  CHECKIN_VIDEO_RETENTION_DAYS,
  DISCOUNT_MODES,
  formatBRL,
  formatBRLInput,
  formatQuantity,
  ITEM_SOURCING_LABELS,
  ITEM_SOURCINGS,
  parseBRL,
  parsePercent,
  formatPercentInput,
  WORK_ORDER_EVENT_TYPE_LABELS,
  WORK_ORDER_ITEM_TYPE_LABELS,
  type DiscountMode,
  type ItemSourcing,
  type WorkOrder,
  type WorkOrderItem,
} from '@oficinaos/shared';
import { Car, ClipboardCheck, History, MessageSquare, Pencil, Plus, Printer, Store, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { usePageCrumb } from '../../app/layouts/crumbs';
import { PlateBadge } from '../../components/plate-badge';
import { Button } from '../../components/ui/button';
import { Alert, Badge, Card, CardHeader, PageHeader, Skeleton } from '../../components/ui/display';
import { Field, fieldA11y, Select } from '../../components/ui/field';
import { AdornedInput, Input, Textarea } from '../../components/ui/input';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenuItem,
} from '../../components/ui/overlays';
import { Spinner } from '../../components/ui/spinner';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatDateTime } from '../../lib/format';
import { useCan } from '../../lib/session';
import {
  useAddItem,
  useApplyPackage,
  useAddNote,
  useInspections,
  useRemoveItem,
  useTimeline,
  useUpdateItem,
  useUpdateWorkOrder,
  useWorkOrder,
} from './api';
import { ChargeCard } from '../charges/ChargeCard';
import { InvoiceCard } from '../invoices/InvoiceCard';
import { ProductInvoiceCard } from '../invoices/ProductInvoicePanel';
import { PaymentCard } from '../payments/PaymentCard';
import { QuoteCard } from '../quotes/QuoteCard';
import { ItemTimer } from './ItemTimer';
import { autorDoEvento, detalhesDoEvento } from './timeline-text';
import { MechanicCard } from './MechanicCard';
import { VideosCard } from './VideosCard';
import { ConsultaDoCarroDialog } from '../catalog/ConsultaDoCarro';
import { ItemAnuncioDialog, LinkDoAnuncio } from '../parts-search/LojasOnline';
import { CheckInDialog } from './CheckInDialog';
import { ItemPicker, parseTypedQuantity } from './ItemPicker';
import { PaymentBadge, StatusActions, StatusBadge, WorkOrderProgress } from './status';

export function WorkOrderPage() {
  const { number = '' } = useParams();
  const order = useWorkOrder(Number(number));
  usePageCrumb(order.data ? `OS ${order.data.number}` : undefined);

  if (order.isPending) {
    return (
      <div className="space-y-4" aria-label="Carregando ordem de serviço">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }
  if (order.isError) {
    return (
      <Alert variant="danger">
        {errorMessage(order.error)}{' '}
        <Link to="/ordens" className="font-medium underline">
          Voltar para as ordens
        </Link>
      </Alert>
    );
  }
  return <WorkOrderDetail order={order.data} />;
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-1.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children || <span className="text-muted">–</span>}</dd>
    </div>
  );
}

/**
 * A OS tinha nove blocos numa tela só (E30). Agora ela abre no que é do dia —
 * o que fazer no carro e quem está com ele — e guarda dinheiro e histórico
 * atrás de uma aba. Nada sumiu: mudou de andar.
 */
type Aba = 'servico' | 'dinheiro' | 'historico';

const ABAS: { chave: Aba; rotulo: string }[] = [
  { chave: 'servico', rotulo: 'Serviço' },
  { chave: 'dinheiro', rotulo: 'Dinheiro' },
  { chave: 'historico', rotulo: 'Histórico' },
];

function WorkOrderDetail({ order }: { order: WorkOrder }) {
  const canWrite = useCan('work_orders:write');
  const canDiscount = useCan('work_orders:discount');
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<WorkOrderItem | null>(null);
  const [removing, setRemoving] = useState<WorkOrderItem | null>(null);
  const [anuncio, setAnuncio] = useState<WorkOrderItem | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const [aba, setAba] = useState<Aba>('servico');
  const [consultando, setConsultando] = useState(false);

  const addItem = useAddItem(order.id);
  const applyPackage = useApplyPackage(order.id);
  const removeItem = useRemoveItem(order.id);
  const editable = order.status !== 'DELIVERED' && order.status !== 'CANCELED';
  // finalizado: a conta a receber já nasceu; mexer no que foi cobrado é reabrir a OS
  const itensEditaveis = editable && order.status !== 'COMPLETED';
  const mudaramDepois = order.items.filter(
    (item) => item.approvedTotalCents !== null && item.approvedTotalCents !== item.totalCents,
  );

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="tabular">OS {order.number}</span>
            <StatusBadge status={order.status} />
            <PaymentBadge status={order.paymentStatus} />
          </span>
        }
        description={
          /* de quem é o carro vem antes de tudo (E53): era a pergunta que a OS
             só respondia no fim da coluna da direita */
          <span className="flex flex-col gap-1.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-foreground">
              <PlateBadge plate={order.vehicle.plate} size="sm" />
              <Link to={`/veiculos/${order.vehicle.id}`} className="font-medium hover:underline">
                {order.vehicle.make} {order.vehicle.model}
              </Link>
              <span>
                <span className="mr-2 text-muted" aria-hidden="true">·</span>
                <Link to={`/clientes/${order.customer.id}`} className="hover:underline">
                  {order.customer.name}
                </Link>
              </span>
            </span>
            <span>
              Aberta em {formatDate(order.openedAt)}
              {order.advisor ? ` por ${order.advisor.name}` : ''}
            </span>
          </span>
        }
      />

      {/* a OS entregue não é mais editável, mas ainda tem uma ação: pedir a
          avaliação (E16). Por isso a barra aparece também aqui */}
      {/* onde a OS está e o que falta: antes dos botões, porque é o que decide
          qual deles apertar (E33) */}
      <WorkOrderProgress order={order} />

      {canWrite && (editable || order.status === 'DELIVERED') ? (
        <div className="mb-4">
          <StatusActions
            order={order}
            extras={
              <>
                {editable && (
                  <DropdownMenuItem onSelect={() => setCheckingIn(true)}>
                    <ClipboardCheck />
                    Check-in do veículo
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link to={`/ordens/${order.number}/imprimir`} target="_blank" rel="noopener noreferrer">
                    <Printer />
                    Imprimir OS
                  </Link>
                </DropdownMenuItem>
              </>
            }
          />
        </div>
      ) : (
        <div className="mb-4">
          <Button asChild size="sm" variant="secondary">
            <Link to={`/ordens/${order.number}/imprimir`} target="_blank" rel="noopener noreferrer">
              <Printer />
              Imprimir
            </Link>
          </Button>
        </div>
      )}

      <nav aria-label="Seções da OS" className="mb-5 flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]">
        {ABAS.map((item) => (
          <button
            key={item.chave}
            type="button"
            aria-current={aba === item.chave ? 'page' : undefined}
            onClick={() => setAba(item.chave)}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors',
              aba === item.chave
                ? 'border-accent text-foreground dark:border-accent-bright'
                : 'border-transparent text-muted hover:text-foreground',
            )}
          >
            {item.rotulo}
            {item.chave === 'dinheiro' && order.paymentStatus !== 'PAID' && order.totals.totalCents > 0 && (
              /* decorativo: um ponto de 6px não é affordance para ninguém, é um
                 empurrão visual. Quem usa leitor de tela recebe a mesma
                 informação na etiqueta de pagamento, no topo da OS — e um
                 aria-label aqui mudaria o NOME do botão para "Dinheiro há
                 saldo em aberto", quebrando quem procura a aba pelo nome */
              <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />
            )}
          </button>
        ))}
      </nav>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className={cn('space-y-6', aba !== 'servico' && 'hidden')}>
          <Card>
            <CardHeader
              title="Itens"
              description="O que vai ser feito no carro. O orçamento do cliente sai daqui."
              action={
                canWrite &&
                itensEditaveis && (
                  <Button size="sm" variant="secondary" onClick={() => setPicking(true)}>
                    <Plus />
                    Adicionar
                  </Button>
                )
              }
            />
            {order.status === 'COMPLETED' && canWrite && (
              <p className="mx-5 mb-3 rounded-lg bg-surface-muted/60 px-3 py-2 text-sm text-muted">
                Serviço finalizado: a conta já foi gerada. Para mudar itens, preço ou desconto, use “Reabrir” lá em cima.
              </p>
            )}
            {mudaramDepois.length > 0 && (
              <div role="alert" className="faixa-zebrada mx-5 mb-3 rounded-lg border border-warning/40 bg-warning/10 px-3 pt-3 pb-2 text-sm">
                <p className="font-medium">Mudou depois que o cliente aprovou</p>
                <p className="text-muted">
                  {mudaramDepois.length === 1 ? 'Este item foi aprovado' : 'Estes itens foram aprovados'} por{' '}
                  {formatBRL(mudaramDepois.reduce((soma, item) => soma + (item.approvedTotalCents ?? 0), 0))} e agora{' '}
                  {mudaramDepois.length === 1 ? 'vale' : 'somam'}{' '}
                  {formatBRL(mudaramDepois.reduce((soma, item) => soma + item.totalCents, 0))}. Combine a diferença com o
                  cliente antes de cobrar.
                </p>
              </div>
            )}
            {order.items.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted">
                Nenhum item ainda. Faça o diagnóstico e adicione serviços e peças — o orçamento sai daqui.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {/* a coluna de ações cabe DOIS botões de 2rem: com menos, eles sobem no preço */}
                {order.items.map((item) => (
                  <li
                    key={item.id}
                    className={cn(
                      'grid gap-x-4 gap-y-1 px-5 py-3 sm:items-center',
                      // editável, a coluna do meio carrega DOIS campos e o "×":
                      // com 7rem eles espremem até o número sumir
                      // o nome ganha a sobra: "Diagnóstico com scanner" quebrava
                      // no meio da palavra com 12rem presos nos campos
                      canWrite && itensEditaveis
                        ? 'sm:grid-cols-[minmax(0,1fr)_10.5rem_5.5rem_4.5rem]'
                        : 'sm:grid-cols-[minmax(0,1fr)_7rem_6rem]',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        {/* quebra em vez de cortar: com os campos de preço ao lado, sobram uns
                            170 px, e "Alinhamento e balancea…" não diz qual serviço é */}
                        <span className="min-w-0 text-sm font-medium [overflow-wrap:break-word]">{item.description}</span>
                        {item.isOptional && <Badge tone="info">Recomendado</Badge>}
                        {item.sourcing !== 'STOCK' && <Badge>{ITEM_SOURCING_LABELS[item.sourcing]}</Badge>}
                        {item.approvedTotalCents !== null && item.approvedTotalCents !== item.totalCents && (
                          <Badge tone="warning">aprovado por {formatBRL(item.approvedTotalCents)}</Badge>
                        )}
                      </span>
                      {/* cada pedaço inteiro numa linha: quebrar no meio deixava o "6" de
                          "disponível: 6" sozinho embaixo */}
                      <span className="flex flex-wrap gap-x-1 text-xs text-muted">
                        {[
                          WORK_ORDER_ITEM_TYPE_LABELS[item.type],
                          item.brand,
                          item.partCode,
                          item.type === 'PART' && item.availableQuantity !== null && `disponível: ${formatQuantity(Math.round(item.availableQuantity * 1000))}`,
                          item.discountCents > 0 && `desconto de ${formatBRL(item.discountCents)}`,
                        ]
                          .filter(Boolean)
                          .map((parte, indice) => (
                            <span key={indice} className="whitespace-nowrap">
                              {indice > 0 && '· '}
                              {parte}
                            </span>
                          ))}
                      </span>
                      {/* peça de loja online: de onde vai sair e se o cliente vê o link */}
                      {/* à vista e com nome (E53): o ícone sozinho no canto ninguém achava */}
                      {item.type === 'PART' && (item.offerUrl || (canWrite && editable)) && (
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {item.offerUrl && <LinkDoAnuncio url={item.offerUrl} />}
                          {item.offerUrl && item.offerVisibleToCustomer && (
                            <span className="text-xs text-muted">· o cliente vê no orçamento</span>
                          )}
                          {canWrite && editable && (
                            <button
                              type="button"
                              onClick={() => setAnuncio(item)}
                              aria-label={`${item.offerUrl ? 'Trocar o link' : 'Achar na loja online'}: ${item.description}`}
                              className="inline-flex items-center gap-1 rounded text-xs font-medium text-accent hover:underline dark:text-accent-bright"
                            >
                              {!item.offerUrl && <Store className="size-3.5" aria-hidden="true" />}
                              {item.offerUrl ? 'trocar' : 'Achar na loja online'}
                            </button>
                          )}
                        </span>
                      )}
                      {/* cronômetro do serviço (E15): quem executa aperta aqui */}
                      <ItemTimer order={order} item={item} />
                    </span>
                    {canWrite && itensEditaveis ? (
                      <PrecoDaLinha order={order} item={item} />
                    ) : (
                      <span className="text-sm text-muted tabular">
                        {formatQuantity(Math.round(item.quantity * 1000))} × {formatBRL(item.unitPriceCents)}
                      </span>
                    )}
                    <span className="text-sm font-medium tabular sm:text-right">{formatBRL(item.totalCents)}</span>
                    {canWrite && itensEditaveis && (
                      <span className="flex justify-end gap-0.5">
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Editar ${item.description}`} onClick={() => setEditing(item)}>
                          <Pencil />
                        </Button>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Remover ${item.description}`} onClick={() => setRemoving(item)}>
                          <Trash2 />
                        </Button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <TotalsFooter order={order} canDiscount={canDiscount && canWrite && itensEditaveis} />
          </Card>

          {/* o vídeo do defeito (E45) fica logo abaixo dos itens: é o que vai
              junto no orçamento que sai deles */}
          <VideosCard order={order} canWrite={canWrite} editable={editable} />

          <DetailsCard order={order} canWrite={canWrite && editable} />
        </div>

        {/* No celular esta coluna vem DEPOIS dos itens (E53): o fluxo é lançar
            o que vai ser feito e depois mandar o orçamento. O carro e o
            cliente subiram para o topo da OS, então não precisam vir antes. */}
        <div className={cn('space-y-6', aba === 'historico' && 'hidden')}>
          {/* Orçar NÃO é dinheiro: é o meio do fluxo do serviço — lançar itens,
              mandar o orçamento, executar. Ele morou uma versão na aba do
              dinheiro e sumiu da vista de quem abria a OS para orçar (D67). */}
          <div className={cn('space-y-6', aba !== 'servico' && 'hidden')}>
            <PerguntasDoCliente order={order} />
            <QuoteCard order={order} quoteId={order.currentQuote?.id ?? null} />
            <MechanicCard order={order} canWrite={canWrite} editable={editable} />
          </div>
          <div className={cn('space-y-6', aba !== 'dinheiro' && 'hidden')}>
            <PaymentCard order={order} />
            <ChargeCard order={order} />
            <InvoiceCard order={order} />
            {(order.status === 'COMPLETED' || order.status === 'DELIVERED') && <ProductInvoiceCard workOrderId={order.id} />}
          </div>
          <Card className={cn(aba !== 'servico' && 'hidden')}>
            <CardHeader title="Cliente e veículo" />
            <dl className="px-5 py-3">
              <Info label="Cliente">
                <Link to={`/clientes/${order.customer.id}`} className="font-medium hover:underline">
                  {order.customer.name}
                </Link>
              </Info>
              <Info label="Veículo">
                <Link to={`/veiculos/${order.vehicle.id}`} className="hover:underline">
                  {order.vehicle.make} {order.vehicle.model} {order.vehicle.version}
                </Link>
              </Info>
              <Info label="Placa">
                <PlateBadge plate={order.vehicle.plate} size="sm" />
              </Info>
              <Info label="Km na entrada">{order.odometerKm ? `${order.odometerKm.toLocaleString('pt-BR')} km` : null}</Info>
              <Info label="Previsão">{order.promisedAt ? formatDateTime(order.promisedAt) : null}</Info>
            </dl>
            {/* a mesma pergunta de bancada, sem sair da OS: abre já com o carro
                desta OS escrito, e dá para apagar e procurar outro (E37) */}
            <div className="border-t border-border px-5 py-3">
              <Button variant="secondary" className="w-full" onClick={() => setConsultando(true)}>
                <Car />
                Consultar ficha do carro
              </Button>
            </div>
          </Card>
        </div>

        <div className={cn('space-y-6 lg:col-span-2', aba !== 'historico' && 'hidden')}>
          <TimelineCard order={order} canWrite={canWrite} />
          <InspectionsCard order={order} />
        </div>
      </div>

      <ConsultaDoCarroDialog
        aberto={consultando}
        onFechar={() => setConsultando(false)}
        sugestao={`${order.vehicle.make} ${order.vehicle.model}`}
      />

      <ItemPicker
        open={picking}
        onOpenChange={setPicking}
        busy={addItem.isPending || applyPackage.isPending}
        onPick={async (input) => {
          try {
            await addItem.mutateAsync(input);
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
        onPickPackage={async (pacote) => {
          try {
            await applyPackage.mutateAsync(pacote.id);
            toast.success(`${pacote.name} entrou na OS.`);
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
      {editing && <ItemEditDialog order={order} item={editing} onClose={() => setEditing(null)} />}
      {anuncio && <ItemAnuncioDialog order={order} item={anuncio} onClose={() => setAnuncio(null)} />}
      <CheckInDialog order={order} open={checkingIn} onOpenChange={setCheckingIn} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        destructive
        title={removing ? `Remover ${removing.description}?` : 'Remover item?'}
        description="O item sai da OS e o total é recalculado."
        confirmLabel="Remover"
        onConfirm={async () => {
          if (!removing) return;
          try {
            await removeItem.mutateAsync(removing.id);
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
    </>
  );
}

/**
 * Quantidade e preço direto na linha (E30).
 *
 * Antes qualquer ajuste de valor passava por um diálogo. Mas mudar o preço de
 * um item é o gesto mais comum da OS — o cliente pechincha, a peça veio mais
 * cara — e abrir janela para isso trava o atendimento no balcão.
 *
 * Só grava no `blur`, e só se mudou: salvar a cada tecla mandaria uma
 * requisição por dígito e brigaria com o lock otimista da OS.
 */
function PrecoDaLinha({ order, item }: { order: WorkOrder; item: WorkOrderItem }) {
  const update = useUpdateItem(order.id);
  const [quantidade, setQuantidade] = useState(() => formatQuantity(Math.round(item.quantity * 1000)));
  const [preco, setPreco] = useState(() => formatBRLInput(item.unitPriceCents));
  const [erro, setErro] = useState<string | null>(null);

  // a OS mudou por fora (outra pessoa, outro aparelho): a linha acompanha
  const [espelho, setEspelho] = useState({ q: item.quantity, p: item.unitPriceCents });
  if (espelho.q !== item.quantity || espelho.p !== item.unitPriceCents) {
    setEspelho({ q: item.quantity, p: item.unitPriceCents });
    setQuantidade(formatQuantity(Math.round(item.quantity * 1000)));
    setPreco(formatBRLInput(item.unitPriceCents));
  }

  function desfazer() {
    setQuantidade(formatQuantity(Math.round(item.quantity * 1000)));
    setPreco(formatBRLInput(item.unitPriceCents));
  }

  async function gravar() {
    const q = parseTypedQuantity(quantidade);
    const p = parseBRL(preco || '0');
    // o erro fica embaixo do campo até a pessoa corrigir: o aviso genérico no
    // canto sumia e o valor voltava sem ninguém entender por quê
    if (q === null || q <= 0) {
      setErro('Quantidade maior que zero, ex.: 1 ou 2,5');
      return;
    }
    if (p === null) {
      setErro('Preço só com números, ex.: 150,00');
      return;
    }
    setErro(null);
    if (q === item.quantity && p === item.unitPriceCents) return;
    try {
      await update.mutateAsync({ itemId: item.id, quantity: q, unitPriceCents: p });
    } catch (err) {
      setErro(errorMessage(err));
      desfazer();
    }
  }

  const erroId = `erro-linha-${item.id}`;
  return (
    <span className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1 text-sm text-muted">
        <Input
          aria-label={`Quantidade de ${item.description}`}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? erroId : undefined}
          inputMode="decimal"
          className="h-8 w-12 px-2 text-right tabular"
          value={quantidade}
          disabled={update.isPending}
          onChange={(evento) => setQuantidade(evento.target.value)}
          onBlur={() => void gravar()}
        />
        <span aria-hidden="true">×</span>
        <AdornedInput
          leading="R$"
          aria-label={`Preço de ${item.description}`}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? erroId : undefined}
          inputMode="decimal"
          className="h-8 w-[5.5rem] px-2 text-right tabular"
          value={preco}
          disabled={update.isPending}
          onChange={(evento) => setPreco(evento.target.value.replace(/[^\d.,]/g, ''))}
          onBlur={() => void gravar()}
        />
      </span>
      {erro && (
        <span id={erroId} role="alert" className="text-xs text-danger">
          {erro}
        </span>
      )}
    </span>
  );
}

/** Totais + desconto geral. O desconto acima do limite volta 403 da API. */
function TotalsFooter({ order, canDiscount }: { order: WorkOrder; canDiscount: boolean }) {
  const update = useUpdateWorkOrder(order.id);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<DiscountMode>(order.discountMode ?? 'PERCENT');
  const [value, setValue] = useState(
    order.discountMode === 'AMOUNT' ? formatBRLInput(order.discountValue) : order.discountValue ? formatPercentInput(order.discountValue) : '',
  );

  const [erroDesconto, setErroDesconto] = useState<string | null>(null);
  const parsedDesconto = mode === 'AMOUNT' ? parseBRL(value || '0') : parsePercent(value || '0');
  const subtotal = order.totals.subtotalCents;
  const problemaDesconto =
    parsedDesconto === null
      ? 'Só números, ex.: 10 ou 50,00'
      : mode === 'PERCENT' && parsedDesconto > 10_000
        ? 'O desconto vai até 100%'
        : mode === 'AMOUNT' && parsedDesconto > subtotal
          ? `O desconto passa do subtotal (${formatBRL(subtotal)})`
          : null;
  const descontoPrevisto =
    parsedDesconto === null || problemaDesconto
      ? null
      : mode === 'PERCENT'
        ? Math.round((subtotal * parsedDesconto) / 10_000)
        : parsedDesconto;

  async function save() {
    if (problemaDesconto || parsedDesconto === null) {
      setErroDesconto(problemaDesconto ?? 'Valor inválido');
      return;
    }
    setErroDesconto(null);
    try {
      await update.mutateAsync({
        version: order.version,
        discountMode: parsedDesconto ? mode : null,
        discountValue: parsedDesconto,
      });
      setOpen(false);
    } catch (err) {
      setErroDesconto(errorMessage(err));
    }
  }

  const line = (label: string, cents: number, strong = false) => (
    <div className={cn('flex justify-between gap-4 text-sm', strong && 'font-display text-2xl font-semibold')}>
      <span className={strong ? '' : 'text-muted'}>{label}</span>
      <span className="tabular">{formatBRL(cents)}</span>
    </div>
  );

  return (
    <div className="space-y-1.5 border-t border-border px-5 py-4">
      {order.totals.servicesSubtotalCents > 0 && line('Mão de obra', order.totals.servicesSubtotalCents)}
      {order.totals.partsSubtotalCents > 0 && line('Peças', order.totals.partsSubtotalCents)}
      {line('Subtotal', order.totals.subtotalCents)}
      {(order.totals.discountCents > 0 || canDiscount) && (
        <div className="flex items-center justify-between gap-4 text-sm">
          <span className="flex items-center gap-2 text-muted">
            Desconto
            {canDiscount && (
              <Button variant="link" size="sm" onClick={() => setOpen(true)}>
                {order.totals.discountCents ? 'alterar' : 'aplicar'}
              </Button>
            )}
          </span>
          <span className="tabular text-danger">−{formatBRL(order.totals.discountCents)}</span>
        </div>
      )}
      {order.totals.surchargeCents > 0 && line('Acréscimo', order.totals.surchargeCents)}
      {canDiscount ? <FecharTotal order={order} /> : line('Total', order.totals.totalCents, true)}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader
            title="Desconto na OS"
            description="Vale para a OS inteira. Se passar do seu limite de desconto, peça para um gerente aplicar."
          />
          <div className="flex items-end gap-2">
            <Field label="Tipo" htmlFor="discount-mode" className="w-28">
              <Select id="discount-mode" value={mode} onChange={(event) => setMode(event.target.value as DiscountMode)}>
                {DISCOUNT_MODES.map((option) => (
                  <option key={option} value={option}>
                    {option === 'AMOUNT' ? 'R$' : '%'}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Valor"
              htmlFor="discount-value"
              className="flex-1"
              error={erroDesconto ?? (value && problemaDesconto ? problemaDesconto : undefined)}
              hint={
                descontoPrevisto !== null && value
                  ? `−${formatBRL(descontoPrevisto)} · a OS fica em ${formatBRL(Math.max(0, subtotal - descontoPrevisto + order.totals.surchargeCents))}`
                  : undefined
              }
            >
              <AdornedInput
                leading={mode === 'AMOUNT' ? 'R$' : undefined}
                trailing={mode === 'PERCENT' ? '%' : undefined}
                {...fieldA11y('discount-value')}
                inputMode="decimal"
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  setErroDesconto(null);
                }}
                placeholder="0"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button loading={update.isPending} onClick={() => void save()}>
              Aplicar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ItemEditDialog({ order, item, onClose }: { order: WorkOrder; item: WorkOrderItem; onClose(): void }) {
  const update = useUpdateItem(order.id);
  const podeVerCusto = useCan('parts:view_cost');
  const [description, setDescription] = useState(item.description);
  const [quantity, setQuantity] = useState(formatQuantity(Math.round(item.quantity * 1000)));
  const [price, setPrice] = useState(formatBRLInput(item.unitPriceCents));
  const [cost, setCost] = useState(item.unitCostCents !== null ? formatBRLInput(item.unitCostCents) : '');
  const [discountMode, setDiscountMode] = useState<DiscountMode>('AMOUNT');
  const [discount, setDiscount] = useState(item.discountCents ? formatBRLInput(item.discountCents) : '');
  const [isOptional, setIsOptional] = useState(item.isOptional);
  const [sourcing, setSourcing] = useState<ItemSourcing>(item.sourcing);
  const [erro, setErro] = useState<{ campo: string; mensagem: string } | null>(null);

  const parsedQuantity = parseTypedQuantity(quantity);
  const parsedPrice = parseBRL(price || 'x');
  const parsedCost = cost.trim() ? parseBRL(cost) : null;
  const bruto = parsedQuantity !== null && parsedPrice !== null ? Math.round(parsedQuantity * parsedPrice) : null;
  const parsedDiscountRaw = discountMode === 'AMOUNT' ? parseBRL(discount || '0') : parsePercent(discount || '0');
  const parsedDiscount =
    parsedDiscountRaw === null || bruto === null
      ? null
      : discountMode === 'AMOUNT'
        ? parsedDiscountRaw
        : Math.round((bruto * parsedDiscountRaw) / 10_000);
  const aprovado = item.approvalStatus === 'APPROVED';

  async function save() {
    if (description.trim().length < 2) return setErro({ campo: 'item-description', mensagem: 'Dê um nome ao item' });
    if (parsedQuantity === null || parsedQuantity <= 0)
      return setErro({ campo: 'item-quantity', mensagem: 'Quantidade maior que zero, ex.: 1 ou 2,5' });
    if (parsedPrice === null) return setErro({ campo: 'item-price', mensagem: 'Preço só com números, ex.: 150,00' });
    if (cost.trim() && parsedCost === null)
      return setErro({ campo: 'item-cost', mensagem: 'Custo só com números, ex.: 90,00' });
    if (parsedDiscount === null) return setErro({ campo: 'item-discount', mensagem: 'Desconto só com números' });
    if (discountMode === 'PERCENT' && (parsedDiscountRaw ?? 0) > 10_000)
      return setErro({ campo: 'item-discount', mensagem: 'O desconto vai até 100%' });
    if (bruto !== null && parsedDiscount > bruto)
      return setErro({ campo: 'item-discount', mensagem: `O desconto passa do valor do item (${formatBRL(bruto)})` });
    setErro(null);
    try {
      await update.mutateAsync({
        itemId: item.id,
        description: description.trim(),
        quantity: parsedQuantity,
        unitPriceCents: parsedPrice,
        discountCents: parsedDiscount,
        ...(podeVerCusto && (cost.trim() || item.unitCostCents !== null) ? { unitCostCents: parsedCost } : {}),
        isOptional,
        sourcing,
      });
      onClose();
    } catch (err) {
      setErro({ campo: 'geral', mensagem: errorMessage(err) });
    }
  }
  const erroDe = (campo: string) => (erro?.campo === campo ? erro.mensagem : undefined);
  const totalPrevisto = bruto !== null && parsedDiscount !== null ? Math.max(0, bruto - parsedDiscount) : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader title="Editar item" description={WORK_ORDER_ITEM_TYPE_LABELS[item.type]} />
        {aprovado && item.approvedTotalCents !== null && (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
            O cliente aprovou este item por {formatBRL(item.approvedTotalCents)}. Se mudar o valor, a OS fica diferente do
            que ele aprovou: combine com ele antes.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome do item" htmlFor="item-description" className="sm:col-span-2" error={erroDe('item-description')}>
            <Input {...fieldA11y('item-description')} value={description} onChange={(event) => setDescription(event.target.value)} />
          </Field>
          <Field label="Quantidade" htmlFor="item-quantity" error={erroDe('item-quantity')}>
            <Input {...fieldA11y('item-quantity')} inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          </Field>
          <Field label="Preço unitário" htmlFor="item-price" error={erroDe('item-price')}>
            <AdornedInput leading="R$" {...fieldA11y('item-price')} inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
          </Field>
          {podeVerCusto && (
            <Field
              label="Custo unitário"
              htmlFor="item-cost"
              error={erroDe('item-cost')}
              hint={
                parsedCost !== null && parsedPrice
                  ? `Margem de ${Math.round(((parsedPrice - parsedCost) / parsedPrice) * 100)}%`
                  : item.type === 'PART'
                    ? 'Sem custo, o lucro do mês sai maior do que é.'
                    : undefined
              }
            >
              <AdornedInput leading="R$" {...fieldA11y('item-cost')} inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value)} placeholder="0,00" />
            </Field>
          )}
          <div className="flex items-end gap-2">
            <Field label="Desconto" htmlFor="item-discount-mode" className="w-20">
              <Select
                id="item-discount-mode"
                value={discountMode}
                onChange={(event) => {
                  setDiscountMode(event.target.value as DiscountMode);
                  setDiscount('');
                }}
              >
                <option value="AMOUNT">R$</option>
                <option value="PERCENT">%</option>
              </Select>
            </Field>
            <Field
              label="Valor do desconto"
              htmlFor="item-discount"
              className="flex-1"
              error={erroDe('item-discount')}
            >
              <AdornedInput
                leading={discountMode === 'AMOUNT' ? 'R$' : undefined}
                trailing={discountMode === 'PERCENT' ? '%' : undefined}
                {...fieldA11y('item-discount')}
                inputMode="decimal"
                value={discount}
                onChange={(event) => setDiscount(event.target.value)}
                placeholder="0"
              />
            </Field>
          </div>
          {item.type === 'PART' && (
            <Field label="Origem da peça" htmlFor="item-sourcing">
              <Select id="item-sourcing" value={sourcing} onChange={(event) => setSourcing(event.target.value as ItemSourcing)}>
                {ITEM_SOURCINGS.map((value) => (
                  <option key={value} value={value}>
                    {ITEM_SOURCING_LABELS[value]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <label className="flex items-start gap-2.5 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-0.5 size-4" checked={isOptional} onChange={(event) => setIsOptional(event.target.checked)} />
            <span>
              Item recomendado
              <span className="block text-xs text-muted">O cliente poderá desmarcar este item ao aprovar o orçamento.</span>
            </span>
          </label>
        </div>
        {totalPrevisto !== null && (
          <p className="text-sm">
            Total do item: <span className="font-semibold tabular">{formatBRL(totalPrevisto)}</span>
          </p>
        )}
        {erro?.campo === 'geral' && (
          <p role="alert" className="text-sm text-danger">
            {erro.mensagem}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={update.isPending} onClick={() => void save()}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Vai sair por oitocentos" (E30).
 *
 * No balcão a conversa termina num número redondo, não num percentual. Aqui a
 * pessoa digita o total e o sistema faz a conta ao contrário: o que falta vira
 * desconto, o que sobra vira acréscimo — e a linha acima diz qual foi, para
 * ninguém descobrir depois que deu vinte por cento sem querer.
 */
function FecharTotal({ order }: { order: WorkOrder }) {
  const update = useUpdateWorkOrder(order.id);
  const [texto, setTexto] = useState(() => formatBRLInput(order.totals.totalCents));
  const [espelho, setEspelho] = useState(order.totals.totalCents);

  if (espelho !== order.totals.totalCents) {
    setEspelho(order.totals.totalCents);
    setTexto(formatBRLInput(order.totals.totalCents));
  }

  async function gravar() {
    const alvo = parseBRL(texto || '0');
    if (alvo === null || alvo < 0) {
      toast.error('Valor inválido.');
      setTexto(formatBRLInput(order.totals.totalCents));
      return;
    }
    if (alvo === order.totals.totalCents) return;

    // o subtotal é o que os itens somam; a diferença até o alvo é desconto ou
    // acréscimo. Zera o outro lado, senão um resto antigo falseia a conta
    const diferenca = order.totals.subtotalCents - alvo;
    try {
      await update.mutateAsync({
        version: order.version,
        ...(diferenca >= 0
          ? { discountMode: diferenca > 0 ? 'AMOUNT' : null, discountValue: diferenca, surchargeCents: 0 }
          : { discountMode: null, discountValue: 0, surchargeCents: -diferenca }),
      });
    } catch (err) {
      toast.error(errorMessage(err));
      setTexto(formatBRLInput(order.totals.totalCents));
    }
  }

  return (
    <div className="flex items-center justify-between gap-4 pt-1">
      <label htmlFor="os-total" className="text-base font-semibold">
        Total
      </label>
      <AdornedInput
        leading="R$"
        id="os-total"
        inputMode="decimal"
        className="h-9 w-32 text-right text-base font-semibold tabular"
        value={texto}
        disabled={update.isPending}
        onChange={(evento) => setTexto(evento.target.value)}
        onBlur={() => void gravar()}
      />
    </div>
  );
}

/** Diagnóstico e observações: salvam com a versão da OS (lock otimista). */
function DetailsCard({ order, canWrite }: { order: WorkOrder; canWrite: boolean }) {
  const update = useUpdateWorkOrder(order.id);
  const [complaint, setComplaint] = useState(order.complaint ?? '');
  const [diagnosis, setDiagnosis] = useState(order.diagnosis ?? '');
  const [customerNotes, setCustomerNotes] = useState(order.customerNotes ?? '');
  const [internalNotes, setInternalNotes] = useState(order.internalNotes ?? '');
  const dirty =
    complaint !== (order.complaint ?? '') ||
    diagnosis !== (order.diagnosis ?? '') ||
    customerNotes !== (order.customerNotes ?? '') ||
    internalNotes !== (order.internalNotes ?? '');

  const [salvoEm, setSalvoEm] = useState<Date | null>(null);

  /**
   * Salva sozinho ao sair do campo. Antes havia só o botão "Salvar" no fim do
   * cartão, e quem digitava o diagnóstico e clicava em outra tela perdia o
   * texto. Sair do campo acontece ANTES da troca de tela, então o clique no
   * menu já dispara a gravação.
   */
  async function save() {
    if (!dirty || update.isPending) return;
    try {
      await update.mutateAsync({ version: order.version, complaint, diagnosis, customerNotes, internalNotes });
      setSalvoEm(new Date());
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  // fechar a aba com texto não salvo: o navegador pergunta antes
  useEffect(() => {
    if (!dirty) return undefined;
    const avisar = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [dirty]);

  const aoSair = () => void save();

  return (
    <Card>
      <CardHeader title="Relato e diagnóstico" description="Salva sozinho quando você sai do campo." />
      {/* duas colunas (E53): quatro caixas empilhadas eram a metade da OS */}
      <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
        <Field label="Relato do cliente" htmlFor="wo-complaint">
          <Textarea id="wo-complaint" onBlur={aoSair} rows={2} disabled={!canWrite} value={complaint} onChange={(event) => setComplaint(event.target.value)} />
        </Field>
        <Field label="Diagnóstico técnico" htmlFor="wo-diagnosis" hint="O que foi encontrado. Ajuda a justificar o orçamento.">
          <Textarea id="wo-diagnosis" onBlur={aoSair} rows={3} disabled={!canWrite} value={diagnosis} onChange={(event) => setDiagnosis(event.target.value)} />
        </Field>
        <Field label="Observações para o cliente" htmlFor="wo-customer-notes" hint="Aparece no orçamento e na OS impressa.">
          <Textarea id="wo-customer-notes" onBlur={aoSair} rows={2} disabled={!canWrite} value={customerNotes} onChange={(event) => setCustomerNotes(event.target.value)} />
        </Field>
        <Field label="Observações internas" htmlFor="wo-internal-notes" hint="Só a equipe vê.">
          <Textarea id="wo-internal-notes" onBlur={aoSair} rows={2} disabled={!canWrite} value={internalNotes} onChange={(event) => setInternalNotes(event.target.value)} />
        </Field>
      </div>
      {canWrite && (
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <span className="mr-auto text-xs text-muted" role="status">
            {update.isPending
              ? 'Salvando…'
              : dirty
                ? 'Alterações ainda não salvas'
                : salvoEm
                  ? `Salvo às ${salvoEm.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                  : ''}
          </span>
          <Button variant="secondary" disabled={!dirty} loading={update.isPending} onClick={() => void save()}>
            Salvar agora
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * A pergunta que o cliente mandou pelo link do orçamento, à vista na OS
 * (relatório de testes, 27/11): antes ela só aparecia no sino e sumia. O botão
 * leva à conversa do cliente, onde dá para responder.
 */
function PerguntasDoCliente({ order }: { order: WorkOrder }) {
  const timeline = useTimeline(order.id);
  const perguntas = (timeline.data ?? []).filter((evento) => evento.type === 'CUSTOMER_QUESTION').slice(0, 3);
  if (!perguntas.length || order.status === 'DELIVERED' || order.status === 'CANCELED') return null;
  return (
    <Card className="border-info/40">
      <CardHeader
        title={perguntas.length === 1 ? 'Pergunta do cliente' : 'Perguntas do cliente'}
        description="Mandada pela página do orçamento."
      />
      <ul className="space-y-3 px-5 pb-3">
        {perguntas.map((evento) => (
          <li key={evento.id} className="text-sm">
            <p className="whitespace-pre-line">“{String(evento.data.message ?? '')}”</p>
            <p className="text-xs text-muted">{formatDateTime(evento.createdAt)}</p>
          </li>
        ))}
      </ul>
      <div className="border-t border-border px-5 py-3">
        <Button asChild variant="secondary" className="w-full">
          <Link to={`/conversas?cliente=${order.customer.id}`}>
            <MessageSquare />
            Responder em Conversas
          </Link>
        </Button>
      </div>
    </Card>
  );
}

function TimelineCard({ order, canWrite }: { order: WorkOrder; canWrite: boolean }) {
  const timeline = useTimeline(order.id);
  const addNote = useAddNote(order.id);
  const [text, setText] = useState('');

  async function send() {
    if (!text.trim()) return;
    try {
      await addNote.mutateAsync(text.trim());
      setText('');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <Card>
      <CardHeader title="Histórico" description="O que aconteceu com este carro: o quê, de quanto para quanto e quem." />
      {canWrite && (
        <div className="flex gap-2 border-b border-border px-5 py-3">
          <Input
            aria-label="Nova observação"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Escreva uma observação"
            onKeyDown={(event) => {
              if (event.key === 'Enter') void send();
            }}
          />
          <Button variant="secondary" loading={addNote.isPending} onClick={() => void send()}>
            Anotar
          </Button>
        </div>
      )}
      {timeline.isPending ? (
        <div className="space-y-3 p-5">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : !timeline.data?.length ? (
        <p className="px-5 py-6 text-center text-sm text-muted">Nada registrado ainda.</p>
      ) : (
        <ul className="divide-y divide-border">
          {timeline.data.map((event) => (
            <li key={event.id} className="flex gap-3 px-5 py-3">
              <History className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-medium">{WORK_ORDER_EVENT_TYPE_LABELS[event.type]}</p>
                {detalhesDoEvento(event).map((linha, indice) => (
                  <p key={indice} className="text-sm">
                    {linha}
                  </p>
                ))}
                {typeof event.data.text === 'string' && <p className="text-sm whitespace-pre-line">{event.data.text}</p>}
                {typeof event.data.reason === 'string' && event.data.reason && (
                  <p className="text-sm text-muted">Motivo: {event.data.reason}</p>
                )}
                <p className="text-xs text-muted">
                  {[formatDateTime(event.createdAt), autorDoEvento(event)].filter(Boolean).join(' · ')}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * O vídeo da volta no carro na entrada (E47): a prova de como ele chegou.
 * Vale enquanto o carro está na oficina e até 30 dias depois da entrega.
 */
function VideoDaEntrada({ video }: { video: Attachment }) {
  return (
    <figure className="mt-3">
      {video.status === 'READY' && video.url ? (
        <video
          controls
          playsInline
          preload="metadata"
          poster={video.posterUrl ?? undefined}
          src={video.url}
          aria-label="Vídeo da entrada do carro"
          className="max-h-72 w-full rounded-lg bg-black object-contain"
        />
      ) : (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-muted px-4 py-4 text-sm text-muted">
          {video.status === 'PROCESSING' && <Spinner />}
          {video.status === 'PROCESSING'
            ? 'Preparando o vídeo da entrada…'
            : video.status === 'EXPIRED'
              ? `Vídeo da entrada apagado do servidor${video.expiresAt ? ` em ${formatDate(video.expiresAt)}` : ''}.`
              : 'Não deu para preparar o vídeo da entrada.'}
        </div>
      )}
      {video.status !== 'EXPIRED' && (
        <figcaption className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
            {video.expiresAt
              ? `Guardado até ${formatDate(video.expiresAt)}.`
              : `Guardado até ${CHECKIN_VIDEO_RETENTION_DAYS} dias depois da entrega do carro.`}
          </span>
          {video.downloadUrl && (
            <a href={video.downloadUrl} download className="font-medium text-accent hover:underline">
              Baixar
            </a>
          )}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * Check-in na entrada e comprovante de entrega (E28) na mesma lista: as duas
 * coisas respondem à mesma pergunta — como o carro estava quando trocou de mão.
 */
function InspectionsCard({ order }: { order: WorkOrder }) {
  const inspections = useInspections(order.id);
  if (!inspections.data?.length) return null;
  const temEntrega = inspections.data.some((inspection) => inspection.type === 'CHECK_OUT');
  return (
    <Card>
      <CardHeader title={temEntrega ? 'Check-in e entrega' : 'Check-in'} />
      <ul className="divide-y divide-border">
        {inspections.data.map((inspection) => {
          const issues = inspection.checklist.filter((entry) => entry.state === 'ISSUE');
          const entrega = inspection.type === 'CHECK_OUT';
          return (
            <li key={inspection.id} className="px-5 py-3 text-sm">
              <p className="flex items-center gap-2 font-medium">
                {entrega && <Badge tone="success">Entrega</Badge>}
                {formatDateTime(inspection.performedAt)}
              </p>
              <p className="text-xs text-muted">
                {[
                  inspection.odometerKm && `${inspection.odometerKm.toLocaleString('pt-BR')} km`,
                  entrega
                    ? inspection.signerName && `recebido por ${inspection.signerName}`
                    : `${issues.length} ${issues.length === 1 ? 'ponto de atenção' : 'pontos de atenção'}`,
                  !entrega && inspection.damages.length ? `${inspection.damages.length} avaria(s)` : null,
                  inspection.performedByName,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>

              {/* o que o checklist apontou (E49): o nome do item e o que foi visto, não só a contagem */}
              {!entrega && issues.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-xs">
                  {issues.map((entry) => (
                    <li key={entry.key} className="text-danger">
                      <span className="font-medium">{entry.label}</span>
                      {entry.note ? `: ${entry.note}` : ''}
                    </li>
                  ))}
                </ul>
              )}

              {inspection.signature?.url && (
                <figure className="mt-2">
                  <img
                    src={inspection.signature.url}
                    alt={`Assinatura de ${inspection.signerName ?? 'quem recebeu o veículo'}`}
                    className="h-20 rounded-md border border-border bg-white object-contain"
                  />
                  <figcaption className="mt-1 text-xs text-muted">
                    Assinado em {formatDateTime(inspection.customerAcknowledgedAt ?? inspection.performedAt)}
                  </figcaption>
                </figure>
              )}

              {inspection.photos.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-2">
                  {inspection.photos.map((foto, indice) => (
                    <li key={foto.id}>
                      <a href={foto.url ?? undefined} target="_blank" rel="noopener noreferrer">
                        <img
                          src={foto.url ?? undefined}
                          alt={`Foto ${indice + 1} do veículo ${entrega ? 'na entrega' : 'na entrada'}`}
                          className="size-16 rounded-md border border-border object-cover"
                        />
                      </a>
                    </li>
                  ))}
                </ul>
              )}

              {inspection.videos.map((video) => (
                <VideoDaEntrada key={video.id} video={video} />
              ))}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

import { formatBRL, formatDuration, type ServicePackage, type WorkOrderItemInput } from '@oficinaos/shared';
import { Boxes, Package, Plus, Wrench } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Field, fieldA11y } from '../../components/ui/field';
import { AdornedInput, Input } from '../../components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '../../components/ui/overlays';
import { cn } from '../../lib/cn';
import { SearchInput } from '../../components/ui/list-parts';
import { useCan } from '../../lib/session';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { useParts, useServices, useServicePackages } from '../catalog/api';
import { formatQty } from '../catalog/stock';
import { parseBRL, parseQuantity } from '@oficinaos/shared';

type Tab = 'SERVICE' | 'PART' | 'PACKAGE' | 'FREE';

const TABS: { key: Tab; label: string }[] = [
  { key: 'SERVICE', label: 'Serviços' },
  { key: 'PART', label: 'Peças' },
  { key: 'PACKAGE', label: 'Pacotes' },
  { key: 'FREE', label: 'Item avulso' },
];

/**
 * Escolher o que entra na OS. O preço vem do catálogo (a API confirma), e o
 * item avulso cobre o que a oficina comprou fora ou não tem cadastrado — sem
 * isso, a pessoa abandona a tela e volta pro papel.
 */
export function ItemPicker({ open, onOpenChange, onPick, onPickPackage, busy }: {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** `label` é o nome legível: no assistente a OS ainda não existe para devolvê-lo */
  onPick(item: WorkOrderItemInput, label: string): Promise<unknown> | void;
  /** o pacote inteiro de uma vez (E27); sem isto, a aba de pacotes não aparece */
  onPickPackage?(pacote: ServicePackage): Promise<unknown> | void;
  busy?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <PickerBody onPick={onPick} onPickPackage={onPickPackage} onDone={() => onOpenChange(false)} busy={busy} />
      </DialogContent>
    </Dialog>
  );
}

function PickerBody({ onPick, onPickPackage, onDone, busy }: {
  onPick(item: WorkOrderItemInput, label: string): Promise<unknown> | void;
  onPickPackage?(pacote: ServicePackage): Promise<unknown> | void;
  onDone(): void;
  busy?: boolean;
}) {
  const [tab, setTab] = useState<Tab>('SERVICE');
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 250);

  const services = useServices({ q, status: 'active', page: 1, pageSize: 8 }, { enabled: tab === 'SERVICE' });
  const parts = useParts({ q, attention: false, page: 1, pageSize: 8 }, { enabled: tab === 'PART' });
  const packages = useServicePackages();
  const abas = TABS.filter((option) => option.key !== 'PACKAGE' || Boolean(onPickPackage));

  const podeVerCusto = useCan('parts:view_cost');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [qty, setQty] = useState('1');
  const [isPart, setIsPart] = useState(false);
  const [doCliente, setDoCliente] = useState(false);
  const [tentou, setTentou] = useState(false);
  const [lancados, setLancados] = useState(0);
  const freePrice = parseBRL(price || 'x');
  const freeCost = cost.trim() ? parseBRL(cost) : null;
  const freeQty = parseQuantity(qty || 'x');
  // o erro aparece no campo, e só depois da primeira tentativa: antes o botão
  // ficava cinza e ninguém sabia por quê
  const erroDescricao = description.trim().length < 2 ? 'Descreva o item (pelo menos 2 letras)' : null;
  const erroPreco = freePrice === null ? 'Digite o preço em reais, ex.: 150,00' : null;
  const erroQtd = freeQty === null || freeQty <= 0 ? 'Quantidade maior que zero, ex.: 1 ou 2,5' : null;
  const erroCusto = cost.trim() && freeCost === null ? 'Digite o custo em reais, ex.: 90,00' : null;
  const freeInvalid = Boolean(erroDescricao || erroPreco || erroQtd || erroCusto);

  async function pick(item: WorkOrderItemInput, label: string) {
    await onPick(item, label);
    onDone();
  }

  /** "Adicionar e lançar outro": orçar quatro peças avulsas não abre a janela quatro vezes */
  async function lancarAvulso(continuar: boolean) {
    setTentou(true);
    if (freeInvalid) return;
    const item = {
      type: isPart ? 'PART' : 'SERVICE',
      description: description.trim(),
      quantity: (freeQty ?? 1000) / 1000,
      unitPriceCents: freePrice ?? 0,
      ...(isPart && podeVerCusto && freeCost !== null ? { unitCostCents: freeCost } : {}),
      // peça avulsa não está na prateleira: ou a oficina compra, ou o cliente traz
      ...(isPart ? { sourcing: doCliente ? 'CUSTOMER_PROVIDED' : 'TO_ORDER' } : {}),
    } as WorkOrderItemInput;
    await onPick(item, description.trim());
    if (!continuar) {
      onDone();
      return;
    }
    setLancados((n) => n + 1);
    setDescription('');
    setPrice('');
    setCost('');
    setQty('1');
    setTentou(false);
  }

  return (
    <>
      <DialogHeader
        title="Adicionar à OS"
        description={
          onPickPackage
            ? 'Busque no catálogo, use um pacote pronto ou lance um item avulso.'
            : 'Busque no catálogo ou lance um item avulso.'
        }
      />
      <div className="space-y-4">
        <div role="tablist" aria-label="Tipo de item" className="inline-flex rounded-lg border border-border p-0.5">
          {abas.map((option) => (
            <button
              key={option.key}
              type="button"
              role="tab"
              aria-selected={tab === option.key}
              onClick={() => setTab(option.key)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm transition-colors',
                tab === option.key ? 'bg-surface-muted font-medium text-foreground' : 'text-muted hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        {tab === 'PACKAGE' ? (
          <div className="space-y-3">
            <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {(packages.data ?? []).map((pacote) => (
                <li key={pacote.id}>
                  <button
                    type="button"
                    disabled={busy}
                    className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-surface-muted disabled:opacity-50"
                    onClick={async () => {
                      await onPickPackage?.(pacote);
                      onDone();
                    }}
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <Boxes className="size-3.5 text-muted" aria-hidden="true" />
                        <span className="truncate">{pacote.name}</span>
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {pacote.items
                          .map((item) => (item.quantity > 1 ? `${item.quantity}× ${item.name}` : item.name))
                          .join(' · ')}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-medium tabular">{formatBRL(pacote.totalCents)}</span>
                  </button>
                </li>
              ))}
              {!packages.data?.length && (
                <li className="px-3 py-4 text-center text-sm text-muted">
                  Nenhum pacote cadastrado. Monte um em Serviços → Pacotes.
                </li>
              )}
            </ul>
            <p className="text-xs text-muted">
              O pacote entra como linhas normais: dá para mudar quantidade, preço e apagar o que não foi usado.
            </p>
          </div>
        ) : tab === 'FREE' ? (
          <form
            className="grid gap-4 sm:grid-cols-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void lancarAvulso(true);
            }}
          >
            <Field
              label="Descrição"
              htmlFor="free-description"
              className="sm:col-span-4"
              error={tentou ? (erroDescricao ?? undefined) : undefined}
            >
              <Input
                {...fieldA11y('free-description')}
                autoFocus
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Ex.: jogo de velas, retífica do cabeçote (terceiro)"
              />
            </Field>
            <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm sm:col-span-4">
              <legend className="sr-only">Tipo do item</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name="free-type" className="size-4" checked={!isPart} onChange={() => setIsPart(false)} />
                Serviço (mão de obra)
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="free-type" className="size-4" checked={isPart} onChange={() => setIsPart(true)} />
                Peça
              </label>
            </fieldset>
            <Field label="Quantidade" htmlFor="free-qty" error={tentou ? (erroQtd ?? undefined) : undefined}>
              <Input {...fieldA11y('free-qty')} inputMode="decimal" value={qty} onChange={(event) => setQty(event.target.value)} />
            </Field>
            <Field
              label="Preço unitário"
              htmlFor="free-price"
              className={isPart && podeVerCusto ? undefined : 'sm:col-span-3'}
              error={tentou ? (erroPreco ?? undefined) : undefined}
            >
              <AdornedInput
                leading="R$"
                {...fieldA11y('free-price')}
                inputMode="decimal"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                placeholder="0,00"
              />
            </Field>
            {isPart && podeVerCusto && (
              <Field
                label="Custo unitário"
                htmlFor="free-cost"
                className="sm:col-span-2"
                hint={
                  freeCost !== null && freePrice
                    ? `Margem de ${Math.round(((freePrice - freeCost) / freePrice) * 100)}%`
                    : 'Quanto a oficina paga. Sem custo, o lucro do mês sai maior do que é.'
                }
                error={erroCusto ?? undefined}
              >
                <AdornedInput
                  leading="R$"
                  {...fieldA11y('free-cost')}
                  inputMode="decimal"
                  value={cost}
                  onChange={(event) => setCost(event.target.value)}
                  placeholder="0,00"
                />
              </Field>
            )}
            {isPart && (
              <label className="flex items-center gap-2 text-sm sm:col-span-4">
                <input type="checkbox" className="size-4" checked={doCliente} onChange={(event) => setDoCliente(event.target.checked)} />
                O cliente trouxe a peça (sem compra)
              </label>
            )}
            <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
              <Button type="submit" loading={busy} disabled={busy}>
                <Plus />
                Adicionar e lançar outro
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void lancarAvulso(false)}>
                Adicionar e fechar
              </Button>
              {lancados > 0 && (
                <span className="text-sm text-muted" role="status">
                  {lancados === 1 ? '1 item lançado' : `${lancados} itens lançados`}
                </span>
              )}
            </div>
          </form>
        ) : (
          <>
            <SearchInput
              value={search}
              onChange={setSearch}
              autoFocus
              label={tab === 'SERVICE' ? 'Buscar serviços' : 'Buscar peças'}
              placeholder={tab === 'SERVICE' ? 'Nome ou categoria do serviço' : 'Nome, código, marca ou carro'}
            />
            <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {tab === 'SERVICE' &&
                (services.data?.data ?? []).map((service) => (
                  <li key={service.id}>
                    <button
                      type="button"
                      disabled={busy || service.effectivePriceCents === null}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-surface-muted disabled:opacity-50"
                      onClick={() => void pick({ type: 'SERVICE', serviceId: service.id }, service.name)}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <Wrench className="size-3.5 text-muted" aria-hidden="true" />
                          <span className="truncate">{service.name}</span>
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {[service.category, service.estimatedMinutes && formatDuration(service.estimatedMinutes)]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-medium tabular">
                        {service.effectivePriceCents !== null ? (
                          formatBRL(service.effectivePriceCents)
                        ) : (
                          <span className="text-xs font-normal text-warning">Sem hora técnica</span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}

              {tab === 'PART' &&
                (parts.data?.data ?? []).map((part) => (
                  <li key={part.id}>
                    <button
                      type="button"
                      disabled={busy || part.salePriceCents === null}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-surface-muted disabled:opacity-50"
                      onClick={() => void pick({ type: 'PART', partId: part.id }, part.name)}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <Package className="size-3.5 text-muted" aria-hidden="true" />
                          <span className="truncate">{part.name}</span>
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {[part.manufacturer, part.manufacturerCode, `disponível: ${formatQty(part.quantityAvailable, part.unit)}`]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-medium tabular">
                        {part.salePriceCents !== null ? (
                          formatBRL(part.salePriceCents)
                        ) : (
                          <span className="text-xs font-normal text-muted">Sem preço</span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}

              {((tab === 'SERVICE' && !services.data?.data.length) || (tab === 'PART' && !parts.data?.data.length)) && (
                <li className="px-3 py-4 text-center text-sm text-muted">
                  {q ? `Nada encontrado para “${q}”.` : 'Nada cadastrado ainda. Use o item avulso.'}
                </li>
              )}
            </ul>
            <p className="text-xs text-muted">
              Quantidade e preço podem ser ajustados depois, direto na linha da OS.
            </p>
          </>
        )}
      </div>
      <DialogFooter>
        <Button variant="secondary" onClick={onDone}>
          Fechar
        </Button>
      </DialogFooter>
    </>
  );
}

/** Converte o que a pessoa digitou numa quantidade válida (ou null). */
export const parseTypedQuantity = (text: string) => {
  const milli = parseQuantity(text || 'x');
  return milli === null || milli <= 0 ? null : milli / 1000;
};

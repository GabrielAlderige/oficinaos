import { formatPercentInput, parsePercent, type OrganizationSettings } from '@oficinaos/shared';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Card, CardHeader, Skeleton } from '../../components/ui/display';
import { Field, fieldA11y } from '../../components/ui/field';
import { AdornedInput } from '../../components/ui/input';
import { errorMessage } from '../../lib/errors';
import { useCan } from '../../lib/session';
import { useOrganizationSettings, useUpdateOrganizationSettings } from '../settings/api';

type Chave = 'debitFeeBps' | 'creditFeeBps' | 'creditInstallmentFeeBps';

const CAMPOS: { chave: Chave; rotulo: string; dica: string }[] = [
  { chave: 'debitFeeBps', rotulo: 'Débito', dica: 'Ex.: 1,5' },
  { chave: 'creditFeeBps', rotulo: 'Crédito à vista', dica: 'Ex.: 3' },
  { chave: 'creditInstallmentFeeBps', rotulo: 'Crédito parcelado', dica: 'Ex.: 5' },
];

/**
 * A taxa que a maquininha cobra (relatório de testes, 27/11). Com ela, cada
 * pagamento no cartão lança sozinho a despesa da taxa, e o lucro do mês para
 * de contar como lucro o que ficou com a operadora.
 */
export function TaxasCard() {
  const settings = useOrganizationSettings();
  if (settings.isPending) return <Skeleton className="h-40 w-full" />;
  if (!settings.data) return null;
  return <Formulario settings={settings.data} />;
}

function Formulario({ settings }: { settings: OrganizationSettings }) {
  const pode = useCan('organization:manage');
  const salvar = useUpdateOrganizationSettings();
  const [valores, setValores] = useState<Record<Chave, string>>(() => ({
    debitFeeBps: settings.debitFeeBps ? formatPercentInput(settings.debitFeeBps) : '',
    creditFeeBps: settings.creditFeeBps ? formatPercentInput(settings.creditFeeBps) : '',
    creditInstallmentFeeBps: settings.creditInstallmentFeeBps ? formatPercentInput(settings.creditInstallmentFeeBps) : '',
  }));
  const [erro, setErro] = useState<Chave | null>(null);

  async function gravar() {
    const patch: Partial<OrganizationSettings> = {};
    for (const { chave } of CAMPOS) {
      const bps = parsePercent(valores[chave] || '0');
      if (bps === null || bps > 3_000) {
        setErro(chave);
        return;
      }
      patch[chave] = bps;
    }
    setErro(null);
    try {
      await salvar.mutateAsync(patch);
      toast.success('Taxas salvas. Os próximos pagamentos no cartão já descontam a taxa.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <Card>
      <CardHeader
        title="Taxas do cartão"
        description="O que a maquininha desconta de cada venda. Cada pagamento no cartão lança a taxa como despesa (Taxas, alvará e IPTU), e o lucro do mês fica certo."
      />
      <div className="grid gap-4 px-5 pb-4 sm:grid-cols-3">
        {CAMPOS.map(({ chave, rotulo, dica }) => (
          <Field
            key={chave}
            label={rotulo}
            htmlFor={`taxa-${chave}`}
            error={erro === chave ? 'Use um número até 30, ex.: 2,99' : undefined}
            hint={dica}
          >
            <AdornedInput
              {...fieldA11y(`taxa-${chave}`, erro === chave ? 'erro' : undefined, true)}
              trailing="%"
              inputMode="decimal"
              disabled={!pode}
              value={valores[chave]}
              onChange={(evento) => setValores((atual) => ({ ...atual, [chave]: evento.target.value }))}
              placeholder="0"
            />
          </Field>
        ))}
      </div>
      {pode && (
        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button loading={salvar.isPending} onClick={() => void gravar()}>
            Salvar taxas
          </Button>
        </div>
      )}
    </Card>
  );
}

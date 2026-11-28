import type { TotpSetup, TotpStatus } from '@oficinaos/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Alert, Badge, Card, CardHeader, Skeleton } from '../../components/ui/display';
import { Field, fieldA11y } from '../../components/ui/field';
import { Input, PasswordInput } from '../../components/ui/input';
import { api } from '../../lib/api-client';
import { errorMessage } from '../../lib/errors';

/**
 * Senha e verificação em duas etapas (relatório de testes, 27/11): a tela de
 * segurança só listava sessões; não dava para trocar a senha sem o "esqueci"
 * nem proteger a conta além dela.
 */

export function ChangePasswordCard() {
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const trocar = useMutation({
    mutationFn: () => api('/auth/change-password', { method: 'POST', json: { currentPassword: atual, newPassword: nova } }),
  });

  async function salvar() {
    setErro(null);
    if (nova.length < 8) return setErro('A senha nova precisa de pelo menos 8 caracteres.');
    try {
      await trocar.mutateAsync();
      setAtual('');
      setNova('');
      toast.success('Senha trocada. Os outros aparelhos vão precisar entrar de novo.');
    } catch (err) {
      setErro(errorMessage(err));
    }
  }

  return (
    <Card>
      <CardHeader title="Senha" description="Trocar a senha encerra as sessões dos outros aparelhos. Este continua conectado." />
      <div className="grid gap-4 px-5 pb-4 sm:grid-cols-2">
        {erro && (
          <Alert variant="danger" className="sm:col-span-2">
            {erro}
          </Alert>
        )}
        <Field label="Senha atual" htmlFor="senha-atual">
          <PasswordInput id="senha-atual" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} />
        </Field>
        <Field label="Senha nova" htmlFor="senha-nova" hint="Pelo menos 8 caracteres. Uma frase curta é mais forte que uma palavra.">
          <PasswordInput
            {...fieldA11y('senha-nova', undefined, true)}
            autoComplete="new-password"
            value={nova}
            onChange={(e) => setNova(e.target.value)}
          />
        </Field>
      </div>
      <div className="flex justify-end border-t border-border px-5 py-3">
        <Button loading={trocar.isPending} disabled={!atual || !nova} onClick={() => void salvar()}>
          <KeyRound />
          Trocar senha
        </Button>
      </div>
    </Card>
  );
}

export function TwoFactorCard() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['auth', '2fa'], queryFn: () => api<TotpStatus>('/auth/2fa') });
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const [recuperacao, setRecuperacao] = useState<string[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [desligando, setDesligando] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!setup) return;
    void QRCode.toDataURL(setup.otpauthUrl, { width: 220, margin: 1 }).then(setQr);
  }, [setup]);

  const recarregar = () => queryClient.invalidateQueries({ queryKey: ['auth', '2fa'] });

  async function comecar() {
    setErro(null);
    setOcupado(true);
    try {
      setSetup(await api<TotpSetup>('/auth/2fa/setup', { method: 'POST' }));
    } catch (err) {
      setErro(errorMessage(err));
    } finally {
      setOcupado(false);
    }
  }

  async function ligar() {
    setErro(null);
    setOcupado(true);
    try {
      const { recoveryCodes } = await api<{ recoveryCodes: string[] }>('/auth/2fa/enable', {
        method: 'POST',
        json: { code: codigo.trim() },
      });
      setRecuperacao(recoveryCodes);
      setSetup(null);
      setCodigo('');
      void recarregar();
    } catch (err) {
      setErro(errorMessage(err));
    } finally {
      setOcupado(false);
    }
  }

  async function desligar() {
    setErro(null);
    setOcupado(true);
    try {
      await api('/auth/2fa/disable', { method: 'POST', json: { password: senha } });
      setSenha('');
      setDesligando(false);
      toast.success('Verificação em duas etapas desligada.');
      void recarregar();
    } catch (err) {
      setErro(errorMessage(err));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            Verificação em duas etapas
            {status.data?.enabled && <Badge tone="success">Ligada</Badge>}
          </span>
        }
        description="Além da senha, o login pede um código do app autenticador do seu celular. Quem descobrir a senha não entra sem o celular."
      />
      <div className="space-y-4 px-5 pb-5">
        {erro && <Alert variant="danger">{erro}</Alert>}

        {recuperacao && (
          <Alert variant="warning">
            <p className="font-medium">Guarde estes códigos de recuperação</p>
            <p className="text-sm">
              Cada um vale uma vez, para entrar se você perder o celular. Eles não aparecem de novo: anote ou imprima.
            </p>
            <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-4">
              {recuperacao.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <Button size="sm" variant="secondary" className="mt-2" onClick={() => setRecuperacao(null)}>
              Já guardei
            </Button>
          </Alert>
        )}

        {status.isPending ? (
          <Skeleton className="h-10 w-48" />
        ) : status.data?.enabled ? (
          <>
            <p className="flex items-center gap-2 text-sm">
              <ShieldCheck className="size-4 text-success" aria-hidden="true" />
              Ligada. Restam {status.data.recoveryLeft} códigos de recuperação.
            </p>
            {desligando ? (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Sua senha, para confirmar" htmlFor="desligar-senha" className="w-64">
                  <PasswordInput id="desligar-senha" value={senha} onChange={(e) => setSenha(e.target.value)} />
                </Field>
                <Button variant="danger" loading={ocupado} disabled={!senha} onClick={() => void desligar()}>
                  Desligar
                </Button>
                <Button variant="ghost" onClick={() => setDesligando(false)}>
                  Voltar
                </Button>
              </div>
            ) : (
              <Button variant="secondary" onClick={() => setDesligando(true)}>
                Desligar a verificação
              </Button>
            )}
          </>
        ) : setup ? (
          <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
            <div className="flex size-[220px] items-center justify-center rounded-lg border border-border bg-white">
              {qr ? <img src={qr} alt="QR para o app autenticador" className="size-[220px]" /> : <Skeleton className="size-48" />}
            </div>
            <div className="space-y-3 text-sm">
              <ol className="list-decimal space-y-1 pl-5">
                <li>Abra o app autenticador no celular (Google Authenticator, Microsoft Authenticator…).</li>
                <li>Toque em adicionar e aponte a câmera para o QR.</li>
                <li>Digite aqui o código de 6 números que aparecer.</li>
              </ol>
              <p className="text-xs text-muted">
                Sem câmera? Digite esta chave no app: <span className="font-mono break-all">{setup.secret}</span>
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Código do app" htmlFor="totp-codigo" className="w-40">
                  <Input
                    id="totp-codigo"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value)}
                    placeholder="000000"
                  />
                </Field>
                <Button loading={ocupado} disabled={codigo.trim().length < 6} onClick={() => void ligar()}>
                  Ligar
                </Button>
                <Button variant="ghost" onClick={() => setSetup(null)}>
                  Cancelar
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <Button loading={ocupado} onClick={() => void comecar()}>
            <ShieldCheck />
            Ligar a verificação em duas etapas
          </Button>
        )}
      </div>
    </Card>
  );
}

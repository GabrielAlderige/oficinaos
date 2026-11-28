import type { Organization } from '@oficinaos/shared';
import { ImageUp, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Card, CardHeader } from '../../components/ui/display';
import { errorMessage } from '../../lib/errors';
import { useCan } from '../../lib/session';
import { useUpdateOrganizationLogo } from './api';

/** O lado maior do logo depois de reduzido: nítido no celular, leve no banco. */
const LADO_MAXIMO = 320;
/** ~150 KB de arquivo; o servidor recusa acima de 200 mil caracteres de base64. */
const TAMANHO_MAXIMO = 195_000;

/**
 * Reduz a imagem no navegador antes de mandar. Foto de celular tem 4 MB; o
 * logo no orçamento ocupa 48 px de altura. PNG mantém o fundo transparente; se
 * ainda ficar grande (foto em vez de desenho), cai para JPEG.
 */
async function reduzir(arquivo: File): Promise<string> {
  const url = URL.createObjectURL(arquivo);
  try {
    const imagem = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('imagem'));
      img.src = url;
    });
    const escala = Math.min(1, LADO_MAXIMO / Math.max(imagem.width, imagem.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(imagem.width * escala));
    canvas.height = Math.max(1, Math.round(imagem.height * escala));
    const contexto = canvas.getContext('2d');
    if (!contexto) throw new Error('canvas');
    contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height);
    let dados = canvas.toDataURL('image/png');
    if (dados.length > TAMANHO_MAXIMO) dados = canvas.toDataURL('image/jpeg', 0.85);
    if (dados.length > TAMANHO_MAXIMO) dados = canvas.toDataURL('image/jpeg', 0.6);
    if (dados.length > TAMANHO_MAXIMO) throw new Error('grande');
    return dados;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * O logo da oficina (relatório de testes, 27/11): o passo "dados da oficina"
 * prometia logo no orçamento, mas não havia onde colocá-lo. Sai no topo do
 * orçamento que o cliente abre e na OS impressa.
 */
export function LogoCard({ organization }: { organization: Organization }) {
  const podeMudar = useCan('organization:manage');
  const salvar = useUpdateOrganizationLogo();
  const entrada = useRef<HTMLInputElement>(null);
  const [preparando, setPreparando] = useState(false);

  async function escolher(arquivo: File | undefined) {
    if (!arquivo) return;
    if (!/^image\/(png|jpeg|webp)$/.test(arquivo.type)) {
      toast.error('Use uma imagem PNG, JPG ou WebP.');
      return;
    }
    setPreparando(true);
    try {
      const dados = await reduzir(arquivo);
      await salvar.mutateAsync(dados);
      toast.success('Logo salvo. Ele já aparece nos próximos orçamentos.');
    } catch (err) {
      toast.error(err instanceof Error && err.message === 'grande' ? 'Imagem detalhada demais. Tente outra versão do logo.' : errorMessage(err));
    } finally {
      setPreparando(false);
      if (entrada.current) entrada.current.value = '';
    }
  }

  return (
    <Card>
      <CardHeader title="Logo da oficina" description="Aparece no topo do orçamento que o cliente recebe e na OS impressa." />
      <div className="flex flex-wrap items-center gap-4 px-5 pb-5">
        <div className="flex h-20 w-40 items-center justify-center rounded-lg border border-dashed border-border bg-white p-2">
          {organization.logoDataUrl ? (
            <img src={organization.logoDataUrl} alt="Logo atual da oficina" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="text-xs text-neutral-500">Sem logo</span>
          )}
        </div>
        {podeMudar && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={entrada}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              id="logo-arquivo"
              onChange={(evento) => void escolher(evento.target.files?.[0])}
            />
            <Button
              type="button"
              variant="secondary"
              loading={preparando || salvar.isPending}
              onClick={() => entrada.current?.click()}
            >
              <ImageUp />
              {organization.logoDataUrl ? 'Trocar logo' : 'Enviar logo'}
            </Button>
            {organization.logoDataUrl && (
              <Button
                type="button"
                variant="ghost"
                disabled={salvar.isPending}
                onClick={async () => {
                  try {
                    await salvar.mutateAsync(null);
                    toast.success('Logo removido.');
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
              >
                <Trash2 />
                Remover
              </Button>
            )}
            <p className="w-full text-xs text-muted">PNG com fundo transparente fica melhor. A imagem é reduzida sozinha.</p>
          </div>
        )}
      </div>
    </Card>
  );
}

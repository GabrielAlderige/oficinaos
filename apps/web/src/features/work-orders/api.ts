import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  DashboardPeriod,
  WorkOrderDateField,
  TrackingLinkResult,
  Attachment,
  CreateUploadInput,
  CreateVideoUploadInput,
  Inspection,
  MyDay,
  Page,
  UploadTicket,
  VideoUploadMimeType,
  WorkOrder,
  WorkOrderAction,
  WorkOrderBoard,
  WorkOrderEvent,
  WorkOrderHistoryEntry,
  WorkOrderItemInput,
  WorkOrderListItem,
  WorkOrderStatus,
} from '@oficinaos/shared';
import { api } from '../../lib/api-client';
import { toQueryString } from '../customers/api';

export interface WorkOrderListParams {
  q: string;
  status: WorkOrderStatus | 'active' | 'all';
  mechanicId?: string;
  /** recorte por período no calendário da oficina; sem ele, todas as datas */
  period?: DashboardPeriod;
  fromDay?: string;
  toDay?: string;
  dateBy?: WorkOrderDateField;
  page: number;
  pageSize?: number;
}

export const workOrderKeys = {
  all: ['work-orders'] as const,
  list: (params: WorkOrderListParams) => ['work-orders', 'list', params] as const,
  board: ['work-orders', 'board'] as const,
  myDay: ['work-orders', 'my-day'] as const,
  detail: (number: number) => ['work-orders', 'detail', number] as const,
  timeline: (id: string) => ['work-orders', id, 'timeline'] as const,
  inspections: (id: string) => ['work-orders', id, 'inspections'] as const,
  attachments: (id: string) => ['work-orders', id, 'attachments'] as const,
};

/**
 * O dia do mecânico (E24): os carros dele e o cronômetro correndo, numa
 * requisição só. Atualiza sozinho de minuto em minuto — a tela fica aberta na
 * bancada enquanto o carro é feito.
 */
export function useMyDay() {
  return useQuery({
    queryKey: workOrderKeys.myDay,
    queryFn: () => api<MyDay>('/work-orders/my-day'),
    refetchInterval: 60_000,
  });
}

export function useWorkOrders(params: WorkOrderListParams, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: workOrderKeys.list(params),
    queryFn: () =>
      api<Page<WorkOrderListItem>>(
        `/work-orders?${toQueryString({
          q: params.q,
          status: params.status,
          mechanicId: params.mechanicId,
          period: params.period,
          fromDay: params.period === 'custom' ? params.fromDay : undefined,
          toDay: params.period === 'custom' ? params.toDay : undefined,
          dateBy: params.period ? params.dateBy : undefined,
          page: params.page,
          pageSize: params.pageSize ?? 25,
        })}`,
      ),
    placeholderData: keepPreviousData,
    enabled: options.enabled ?? true,
  });
}

/** As OS de um carro ou de um cliente, com o que foi feito em cada uma. */
export function useWorkOrderHistory(by: { vehicleId: string } | { customerId: string }, enabled = true) {
  return useQuery({
    queryKey: [...workOrderKeys.all, 'history', by] as const,
    queryFn: async () =>
      (await api<{ data: WorkOrderHistoryEntry[] }>(`/work-orders/history?${toQueryString(by)}`)).data,
    enabled,
  });
}

/**
 * O pátio (E49): todo carro que está na oficina, numa página só. Cem cabem
 * com folga no pátio de uma oficina; passou disso, a tela avisa. A TV da
 * parede pergunta de novo de 30 em 30 segundos — inclusive com a aba em
 * segundo plano, porque ninguém fica clicando na TV.
 */
export const PATIO_MAX = 100;

export function usePatio({ tv = false }: { tv?: boolean } = {}) {
  return useQuery({
    queryKey: [...workOrderKeys.all, 'patio'] as const,
    queryFn: () => api<Page<WorkOrderListItem>>(`/work-orders?${toQueryString({ status: 'active', page: 1, pageSize: PATIO_MAX })}`),
    refetchInterval: tv ? 30_000 : 60_000,
    refetchIntervalInBackground: tv,
  });
}

export function useWorkOrderBoard(enabled = true) {
  return useQuery({ queryKey: workOrderKeys.board, queryFn: () => api<WorkOrderBoard>('/work-orders/board'), enabled });
}

/**
 * A OS se atualiza sozinha enquanto está aberta (E34).
 *
 * Duas pessoas mexem na mesma OS ao mesmo tempo o dia inteiro: o mecânico
 * finaliza no celular, o atendente está com a tela aberta no balcão. Sem isto,
 * o balcão via o estado de cinco minutos atrás e clicava num botão que já não
 * valia — o lock otimista devolvia 409 e a pessoa levava a culpa.
 *
 * Cinco segundos, e só com a aba à frente: perguntar de fundo o dia inteiro é
 * gastar bateria do celular do mecânico e requisição do servidor à toa.
 */
const AO_VIVO = { refetchInterval: 5_000, refetchIntervalInBackground: false, refetchOnWindowFocus: true } as const;

export function useWorkOrder(number: number) {
  return useQuery({
    queryKey: workOrderKeys.detail(number),
    queryFn: () => api<WorkOrder>(`/work-orders/${number}`),
    enabled: Number.isFinite(number) && number > 0,
    ...AO_VIVO,
  });
}

export function useTimeline(id: string) {
  return useQuery({
    queryKey: workOrderKeys.timeline(id),
    queryFn: async () => (await api<{ data: WorkOrderEvent[] }>(`/work-orders/${id}/timeline`)).data,
    enabled: Boolean(id),
    ...AO_VIVO,
  });
}

/**
 * "Veículo pronto": a API devolve a mensagem pronta e o link wa.me. Quem aperta
 * enviar é a pessoa da oficina — nada sai sozinho (V1, sem API do WhatsApp).
 */
export function useVehicleReady(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<{ message: string; whatsappUrl: string | null; via: 'API' | 'LINK' }>(
        `/work-orders/${id}/vehicle-ready`,
        { method: 'POST' },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workOrderKeys.timeline(id) }),
  });
}

export function useInspections(id: string) {
  return useQuery({
    queryKey: workOrderKeys.inspections(id),
    queryFn: async () => (await api<{ data: Inspection[] }>(`/work-orders/${id}/inspections`)).data,
    enabled: Boolean(id),
    // o vídeo da entrada (E47) convertendo: pergunta de novo até ficar pronto
    refetchInterval: (query) =>
      query.state.data?.some((inspecao) => inspecao.videos.some((video) => video.status === 'PROCESSING')) ? 4000 : false,
  });
}

export function useAttachments(id: string) {
  return useQuery({
    queryKey: workOrderKeys.attachments(id),
    queryFn: async () => (await api<{ data: Attachment[] }>(`/work-orders/${id}/attachments`)).data,
    enabled: Boolean(id),
    // vídeo convertendo no servidor (E45): pergunta de novo até ficar pronto
    refetchInterval: (query) => (query.state.data?.some((anexo) => anexo.status === 'PROCESSING') ? 4000 : false),
  });
}

/**
 * Toda mutação da OS devolve o agregado inteiro (com totais recalculados pela
 * API): guardar a resposta é o que faz o total aparecer "ao vivo" sem buscar de
 * novo. A timeline muda junto, então é invalidada.
 */
function useWorkOrderMutation<V>(mutationFn: (variables: V) => Promise<WorkOrder>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (order) => {
      queryClient.setQueryData(workOrderKeys.detail(order.number), order);
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.timeline(order.id) });
      void queryClient.invalidateQueries({ queryKey: ['work-orders', 'list'] });
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.board });
      // "Minhas OS" mostra a mesma OS e o mesmo cronômetro (E24)
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.myDay });
    },
  });
}

export const useCreateWorkOrder = () =>
  useWorkOrderMutation((body: Record<string, unknown>) => api<WorkOrder>('/work-orders', { method: 'POST', json: body }));

export const useUpdateWorkOrder = (id: string) =>
  useWorkOrderMutation((body: Record<string, unknown>) => api<WorkOrder>(`/work-orders/${id}`, { method: 'PATCH', json: body }));

export const useAddItem = (id: string) =>
  useWorkOrderMutation((body: WorkOrderItemInput) => api<WorkOrder>(`/work-orders/${id}/items`, { method: 'POST', json: body }));

export const useUpdateItem = (id: string) =>
  useWorkOrderMutation(({ itemId, ...body }: { itemId: string } & Record<string, unknown>) =>
    api<WorkOrder>(`/work-orders/${id}/items/${itemId}`, { method: 'PATCH', json: body }),
  );

/** O anúncio da peça (Mercado Livre…): guardar, trocar, tirar, mostrar ao cliente. */
export const useSetItemOffer = (id: string) =>
  useWorkOrderMutation(
    ({ itemId, ...body }: { itemId: string; url: string | null; visibleToCustomer: boolean; costCents?: number | null }) =>
      api<WorkOrder>(`/work-orders/${id}/items/${itemId}/offer`, { method: 'PUT', json: body }),
  );

export const useRemoveItem = (id: string) =>
  useWorkOrderMutation((itemId: string) => api<WorkOrder>(`/work-orders/${id}/items/${itemId}`, { method: 'DELETE' }));

/** Pacote de serviço (E27): vira várias linhas normais, editáveis depois. */
export const useApplyPackage = (id: string) =>
  useWorkOrderMutation((packageId: string) =>
    api<WorkOrder>(`/work-orders/${id}/packages`, {
      method: 'POST',
      json: { packageId, clientRequestId: crypto.randomUUID() },
    }),
  );

export const useReorderItems = (id: string) =>
  useWorkOrderMutation((itemIds: string[]) =>
    api<WorkOrder>(`/work-orders/${id}/items/order`, { method: 'PUT', json: { itemIds } }),
  );

/** O link "acompanhe seu veículo" (E17): a OS não muda, só o token nasce. */
export function useTrackingLink(id: string) {
  return useMutation({
    mutationFn: () => api<TrackingLinkResult>(`/work-orders/${id}/tracking-link`, { method: 'POST' }),
  });
}

/** Cronômetro do item de serviço (E15): a OS volta inteira, com o tempo somado. */
export const useStartItemTimer = (id: string, _number: number) =>
  useWorkOrderMutation((itemId: string) =>
    api<WorkOrder>(`/work-orders/${id}/items/${itemId}/timer/start`, { method: 'POST' }),
  );

export const useStopItemTimer = (id: string, _number: number) =>
  useWorkOrderMutation((itemId: string) =>
    api<WorkOrder>(`/work-orders/${id}/items/${itemId}/timer/stop`, { method: 'POST' }),
  );

/** Ações de status: cada uma é uma rota própria (docs/API.md §1). */
export const useRunAction = (id: string) =>
  useWorkOrderMutation(({ action, reason }: { action: WorkOrderAction; reason?: string }) =>
    api<WorkOrder>(`/work-orders/${id}/${action}`, { method: 'POST', json: reason ? { reason } : undefined }),
  );

/**
 * Entregar o veículo (E28). A assinatura e as fotos sobem primeiro, pela rota
 * de upload de sempre; só depois o POST da entrega recebe os ids. Se o upload
 * falhar, a OS **não** é entregue — metade de um comprovante é pior que nenhum.
 */
export function useEntregar(id: string) {
  const queryClient = useQueryClient();
  const enviar = useUploadFile(id);
  const mutation = useWorkOrderMutation((body: Record<string, unknown>) =>
    api<WorkOrder>(`/work-orders/${id}/deliver`, { method: 'POST', json: body }),
  );

  return {
    ...mutation,
    entregar: async (input: {
      signerName: string;
      assinatura: File | null;
      fotos: File[];
      odometerKm: number | null;
      notes: string;
      /** fiado: quando o cliente paga o que falta (AAAA-MM-DD) */
      balanceDueDate?: string | null;
    }) => {
      const assinatura = input.assinatura ? await enviar.mutateAsync({ file: input.assinatura }) : null;
      const fotos = [];
      for (const foto of input.fotos) fotos.push(await enviar.mutateAsync({ file: foto }));
      const entregue = await mutation.mutateAsync({
        signerName: input.signerName,
        signatureAttachmentId: assinatura?.id ?? null,
        photoAttachmentIds: fotos.map((foto) => foto.id),
        odometerKm: input.odometerKm,
        notes: input.notes,
        balanceDueDate: input.balanceDueDate ?? null,
      });
      // o comprovante entra na lista de inspeções da OS
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.inspections(id) });
      return entregue;
    },
  };
}

export function useAddNote(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api<WorkOrderEvent>(`/work-orders/${id}/notes`, { method: 'POST', json: { text } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workOrderKeys.timeline(id) }),
  });
}

export function useCreateInspection(id: string, number: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<Inspection>(`/work-orders/${id}/inspections`, { method: 'POST', json: body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.inspections(id) });
      // as fotos e o vídeo da entrada (E47) deixam o cartão do defeito
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.attachments(id) });
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.timeline(id) });
      // o check-in atualiza o km da OS e do veículo
      void queryClient.invalidateQueries({ queryKey: workOrderKeys.detail(number) });
      void queryClient.invalidateQueries({ queryKey: ['vehicles'] });
    },
  });
}

/**
 * Envio de foto/documento em três passos (ARCHITECTURE §11):
 * 1. a API cria o anexo e devolve a URL assinada;
 * 2. o navegador envia o arquivo DIRETO para essa URL — `fetch` cru, sem
 *    `api()`: não é JSON e a assinatura da URL é a credencial;
 * 3. a API confere tamanho e tipo e marca como pronto.
 */
export function useUploadFile(workOrderId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, ...rest }: { file: File } & Partial<CreateUploadInput>) => {
      const ticket = await api<UploadTicket>('/uploads', {
        method: 'POST',
        json: {
          kind: file.type === 'application/pdf' ? 'DOCUMENT' : 'PHOTO',
          mimeType: file.type,
          sizeBytes: file.size,
          fileName: file.name,
          workOrderId,
          ...rest,
        },
      });
      const sent = await fetch(ticket.uploadUrl, {
        method: 'PUT',
        body: file,
        headers: { 'content-type': file.type },
      });
      if (!sent.ok) throw new Error('Falha ao enviar o arquivo');
      return api<Attachment>(`/uploads/${ticket.attachment.id}/complete`, { method: 'POST' });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workOrderKeys.attachments(workOrderId) }),
  });
}

/**
 * Envia o arquivo pela URL assinada contando o progresso. É XHR, e não
 * `fetch`, porque o `fetch` não informa o progresso do ENVIO — e um minuto de
 * vídeo do iPhone no 4G da oficina leva minutos para subir. Sem a barra, a
 * pessoa acha que travou e fecha a tela.
 */
function enviarComProgresso(url: string, arquivo: Blob, tipo: string, aoAvancar: (fracao: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', tipo);
    xhr.upload.onprogress = (evento) => {
      if (evento.lengthComputable) aoAvancar(evento.loaded / evento.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else if (xhr.status === 413) reject(new Error('O vídeo é grande demais para enviar.'));
      else reject(new Error('Falha ao enviar o vídeo. Confira a internet e tente de novo.'));
    };
    xhr.onerror = () => reject(new Error('A internet caiu no meio do envio. Tente de novo.'));
    xhr.send(arquivo);
  });
}

/**
 * Vídeo na OS (E45): ticket, envio com progresso e conferência. Depois disso
 * o servidor converte sozinho; a lista de anexos pergunta até ficar pronto.
 */
export function useUploadVideo(workOrderId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      file,
      mimeType,
      onProgress,
      ...rest
    }: { file: File; mimeType: VideoUploadMimeType; onProgress: (fracao: number) => void } & Partial<Omit<CreateVideoUploadInput, 'mimeType'>>) => {
      const ticket = await api<UploadTicket>('/uploads/videos', {
        method: 'POST',
        json: { mimeType, sizeBytes: file.size, fileName: file.name, workOrderId, ...rest },
      });
      await enviarComProgresso(ticket.uploadUrl, file, mimeType, onProgress);
      return api<Attachment>(`/uploads/${ticket.attachment.id}/complete`, { method: 'POST' });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workOrderKeys.attachments(workOrderId) }),
  });
}

export function useDeleteAttachment(workOrderId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) => api<void>(`/uploads/${attachmentId}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workOrderKeys.attachments(workOrderId) }),
  });
}

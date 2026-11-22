import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AssistantChatInput, AssistantPack, AssistantReply, AssistantStatus } from '@oficinaos/shared';
import { api } from '../../lib/api-client';

const STATUS = ['assistant', 'status'] as const;

/**
 * Só pergunta quando o plano tem o assistente: sem ele, a rota responde 402.
 * Com um pacote esperando o Pix, confere a cada 10 s — o pagamento libera as
 * perguntas sozinho, e a tela tem de mostrar sem a pessoa recarregar.
 */
export function useAssistantStatus(enabled: boolean) {
  return useQuery({
    queryKey: STATUS,
    queryFn: () => api<AssistantStatus>('/assistant/status'),
    enabled,
    staleTime: 60_000,
    refetchInterval: (query) => (query.state.data?.pendingPack ? 10_000 : false),
  });
}

export function useAssistantChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AssistantChatInput) => api<AssistantReply>('/assistant/chat', { method: 'POST', json: input }),
    // cada pergunta mexe na franquia (e a recusa por limite também precisa aparecer)
    onSettled: () => void queryClient.invalidateQueries({ queryKey: STATUS }),
  });
}

export function useBuyAssistantPack() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<AssistantPack>('/assistant/packs', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: STATUS }),
  });
}

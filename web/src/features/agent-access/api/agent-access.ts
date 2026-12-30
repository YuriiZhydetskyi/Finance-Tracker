import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ulid } from '@finance-tracker/domain';
import { env } from '@/shared/lib/env';
import { supabase } from '@/shared/lib/supabase-client';
import type { Tables } from '@/shared/types/database.types';
import { wrapError } from '@/shared/utils/wrap-error';
import { agentRunState, type AgentRunState } from '../utils/agent-run-state';

export type AgentToken = Omit<Tables<'agent_access_tokens'>, 'token_hash'>;
export type AgentRun = Pick<
  Tables<'agent_runs'>,
  'id' | 'started_at' | 'finished_at' | 'trigger' | 'summary'
> & { state: AgentRunState };

// token_hash is not granted to clients, so `select('*')` would be rejected.
const TOKEN_COLUMNS = 'id, owner_email, label, token_hint, last_used_at, revoked_at, created_at';
const RUN_LOG_LIMIT = 10;

export const AGENT_API_URL = `${env.VITE_SUPABASE_URL.replace(/\/$/, '')}/functions/v1/agent-api`;

export const agentTokensQueryKey = ['agent-access-tokens'] as const;
export const agentRunsQueryKey = ['agent-runs'] as const;

export function useAgentTokens() {
  return useQuery({
    queryKey: agentTokensQueryKey,
    queryFn: async (): Promise<AgentToken[]> => {
      const { data, error } = await supabase
        .from('agent_access_tokens')
        .select(TOKEN_COLUMNS)
        .is('revoked_at', null)
        .order('created_at', { ascending: false });
      if (error) throw wrapError('Не вдалося прочитати токени агента', error);
      return data;
    },
  });
}

export function useAgentRuns() {
  return useQuery({
    queryKey: agentRunsQueryKey,
    queryFn: async (): Promise<AgentRun[]> => {
      const { data, error } = await supabase
        .from('agent_runs')
        .select('id, started_at, heartbeat_at, finished_at, trigger, summary')
        .order('started_at', { ascending: false })
        .limit(RUN_LOG_LIMIT);
      if (error) throw wrapError('Не вдалося прочитати запуски агента', error);
      const now = Date.now();
      return data.map(({ heartbeat_at, ...run }) => ({
        ...run,
        state: agentRunState(run.finished_at, heartbeat_at, now),
      }));
    },
    refetchInterval: 60_000,
  });
}

/** Resolves to the plaintext token. The server keeps only its hash, so it is shown once. */
export function useCreateAgentToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (label: string) => {
      const { data, error } = await supabase.rpc('create_agent_token', {
        p_id: ulid(),
        p_label: label,
      });
      if (error) throw wrapError('Не вдалося створити токен агента', error);
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentTokensQueryKey }),
  });
}

export function useRevokeAgentToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('revoke_agent_token', { p_id: id });
      if (error) throw wrapError('Не вдалося відкликати токен агента', error);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentTokensQueryKey }),
  });
}

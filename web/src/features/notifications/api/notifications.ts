import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase-client';
import type { Database, Json, Tables } from '@/shared/types/database.types';

export type NotificationKind = 'photo_request' | 'attention' | 'advice' | 'info';
export type SecretStatus = 'unknown' | 'ready' | 'missing' | 'rejected';
export type WakeupReasons = Record<string, number>;

// chat_id is not granted to clients, so `select('*')` would be rejected.
const RECIPIENT_COLUMNS = 'owner_email, kinds, linked_at, unreachable_at';
export type TelegramRecipient = Pick<
  Tables<'telegram_recipients'>,
  'owner_email' | 'kinds' | 'linked_at' | 'unreachable_at'
>;

type OverviewRow = Database['public']['Functions']['notification_overview']['Returns'][number];
export type NotificationOverview = Omit<
  OverviewRow,
  | 'telegram_status'
  | 'telegram_bot_username'
  | 'claude_status'
  | 'wakeup_reasons'
  | 'wakeup_blocker'
  | 'wakeup_next_at'
> & {
  telegram_status: SecretStatus;
  telegram_bot_username: string | null;
  claude_status: SecretStatus;
  wakeup_reasons: WakeupReasons;
  /** Why no run starts right now; null when one is about to. */
  wakeup_blocker: string | null;
  wakeup_next_at: string | null;
};

export type AgentWakeup = Pick<
  Tables<'agent_wakeups'>,
  'id' | 'status' | 'session_url' | 'http_status' | 'error' | 'created_at'
> & { reasons: WakeupReasons };

const RECENT_WAKEUPS_LIMIT = 5;

export const telegramRecipientQueryKey = ['telegram-recipient'] as const;
export const notificationOverviewQueryKey = ['notification-overview'] as const;
export const agentWakeupsQueryKey = ['agent-wakeups'] as const;

export function parseReasons(value: Json | undefined): WakeupReasons {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] => typeof entry[1] === 'number',
    ),
  );
}

/** The caller's own link; null when Telegram is not linked. */
export function useTelegramRecipient(options: { waitingForLink?: boolean } = {}) {
  return useQuery({
    queryKey: telegramRecipientQueryKey,
    queryFn: async (): Promise<TelegramRecipient | null> => {
      const { data, error } = await supabase
        .from('telegram_recipients')
        .select(RECIPIENT_COLUMNS)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    // The link is made in Telegram, so the page can only notice it by asking.
    refetchInterval: options.waitingForLink ? 3_000 : false,
  });
}

export function useNotificationOverview() {
  return useQuery({
    queryKey: notificationOverviewQueryKey,
    queryFn: async (): Promise<NotificationOverview> => {
      const { data, error } = await supabase.rpc('notification_overview').single();
      if (error) throw error;
      return {
        ...data,
        telegram_status: data.telegram_status as SecretStatus,
        claude_status: data.claude_status as SecretStatus,
        wakeup_reasons: parseReasons(data.wakeup_reasons),
      };
    },
    refetchInterval: (query) => (query.state.data?.check_pending ? 2_000 : 30_000),
  });
}

export function useAgentWakeups() {
  return useQuery({
    queryKey: agentWakeupsQueryKey,
    queryFn: async (): Promise<AgentWakeup[]> => {
      const { data, error } = await supabase
        .from('agent_wakeups')
        .select('id, status, reasons, session_url, http_status, error, created_at')
        .order('created_at', { ascending: false })
        .limit(RECENT_WAKEUPS_LIMIT);
      if (error) throw error;
      return data.map((wakeup) => ({ ...wakeup, reasons: parseReasons(wakeup.reasons) }));
    },
    refetchInterval: 30_000,
  });
}

/** Resolves to the one-time code. The server keeps only its hash. */
export function useCreateTelegramLinkCode() {
  return useMutation({
    mutationFn: async (): Promise<string> => {
      const { data, error } = await supabase.rpc('create_telegram_link_code', {
        // Turns app paths in messages into links; the repo does not know this address.
        p_app_url: window.location.origin,
      });
      if (error) throw error;
      return data;
    },
  });
}

export function useUnlinkTelegram() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('unlink_telegram');
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: telegramRecipientQueryKey }),
  });
}

export function useSetNotificationKinds() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (kinds: NotificationKind[]) => {
      const { error } = await supabase.rpc('set_notification_kinds', { p_kinds: kinds });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: telegramRecipientQueryKey }),
  });
}

export function useSendTestNotification() {
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('send_test_notification');
      if (error) throw error;
    },
  });
}

/** The secrets live in the Edge Function, so only the function can say whether they are set. */
export function useRequestStatusCheck() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('request_notification_status_check');
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationOverviewQueryKey }),
  });
}

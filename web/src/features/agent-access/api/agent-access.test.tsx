import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientWrapper } from '@/test/query-client';
import { useAgentRuns, useAgentTokens, useCreateAgentToken } from './agent-access';

type Result = { data: unknown; error: { message: string } | null };
const calls = vi.hoisted(() => ({
  select: vi.fn<(table: string, columns: string) => void>(),
  rpc: vi.fn<(name: string, args: unknown) => Promise<unknown>>(),
  result: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('@/shared/lib/env', () => ({
  env: { VITE_SUPABASE_URL: 'https://ref.supabase.co/', VITE_SUPABASE_ANON_KEY: 'x'.repeat(30) },
}));
vi.mock('@/shared/lib/supabase-client', () => ({
  supabase: {
    rpc: calls.rpc,
    from: (table: string) => {
      const chain = {
        select: (columns: string) => {
          calls.select(table, columns);
          return chain;
        },
        is: () => chain,
        order: () => (table === 'agent_runs' ? chain : calls.result()),
        limit: () => calls.result(),
      };
      return chain;
    },
  },
}));

const resolves = (result: Result) => calls.result.mockResolvedValue(result);

beforeEach(() => {
  calls.select.mockReset();
  calls.rpc.mockReset();
  calls.result.mockReset();
});

describe('agent access api', () => {
  it('never asks for the token hash, which clients may not read', async () => {
    resolves({ data: [], error: null });
    const { result } = renderHook(() => useAgentTokens(), { wrapper: QueryClientWrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls.select.mock.calls[0]![1]).not.toMatch(/token_hash|\*/);
  });

  it('marks a run that fell silent as stopped', async () => {
    const run = { id: 'r', started_at: '', finished_at: null, trigger: null, summary: null };
    resolves({ data: [{ ...run, heartbeat_at: '2020-01-01T00:00:00Z' }], error: null });
    const { result } = renderHook(() => useAgentRuns(), { wrapper: QueryClientWrapper });
    await waitFor(() => expect(result.current.data).toEqual([{ ...run, state: 'stopped' }]));
  });

  it('returns the plaintext token of a new one', async () => {
    calls.rpc.mockResolvedValue({ data: 'fta_x', error: null });
    const { result } = renderHook(() => useCreateAgentToken(), { wrapper: QueryClientWrapper });
    const token = await act(() => result.current.mutateAsync('Рутина'));
    expect(token).toBe('fta_x');
    expect(calls.rpc).toHaveBeenCalledWith('create_agent_token', {
      p_id: expect.stringMatching(/^[0-9A-Z]{26}$/) as string,
      p_label: 'Рутина',
    });
  });
});

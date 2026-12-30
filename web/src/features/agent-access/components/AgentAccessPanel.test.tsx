import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentRun, AgentToken } from '../api/agent-access';
import { AgentAccessPanel } from './AgentAccessPanel';

const { createMock, revokeMock, state } = vi.hoisted(() => ({
  createMock: vi.fn<(label: string) => Promise<string>>(),
  revokeMock: vi.fn<(id: string) => void>(),
  state: { tokens: [] as AgentToken[], runs: [] as AgentRun[] },
}));

vi.mock('../api/agent-access', () => {
  const idle = { isPending: false, isError: false, error: null };
  return {
    AGENT_API_URL: 'https://ref.supabase.co/functions/v1/agent-api',
    useAgentTokens: () => ({ ...idle, data: state.tokens, isSuccess: true }),
    useAgentRuns: () => ({ ...idle, data: state.runs }),
    useCreateAgentToken: () => ({ ...idle, mutateAsync: createMock }),
    useRevokeAgentToken: () => ({ ...idle, mutate: revokeMock }),
  };
});

function token(overrides: Partial<AgentToken> = {}): AgentToken {
  return {
    id: '01TOKEN0000000000000000000',
    owner_email: 'me@example.com',
    label: 'Хмарна рутина',
    token_hint: 'Ab9z',
    last_used_at: null,
    revoked_at: null,
    created_at: '2026-12-29T10:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  state.tokens = [];
  state.runs = [];
  createMock.mockReset();
  revokeMock.mockReset();
});

describe('AgentAccessPanel', () => {
  it('creates a named token and shows it once, together with the address', async () => {
    createMock.mockResolvedValue('fta_secret-token-value');
    const user = userEvent.setup();
    render(<AgentAccessPanel />);

    const create = screen.getByRole('button', { name: 'Створити токен' });
    expect(create).toBeDisabled();
    await user.type(screen.getByLabelText('Назва нового токена'), '  Рутина  ');
    await user.click(create);

    expect(createMock).toHaveBeenCalledWith('Рутина');
    expect(await screen.findByLabelText('Токен')).toHaveValue('fta_secret-token-value');
    expect(screen.getByLabelText('FT_AGENT_URL')).toHaveValue(
      'https://ref.supabase.co/functions/v1/agent-api',
    );
    expect(screen.getByLabelText('Allowed websites')).toHaveValue('ref.supabase.co');
    await user.click(screen.getByRole('button', { name: 'Токен збережено, сховати' }));
    expect(screen.queryByLabelText('Токен')).not.toBeInTheDocument();
  });

  it('asks before revoking', async () => {
    state.tokens = [token()];
    const user = userEvent.setup();
    render(<AgentAccessPanel />);

    expect(screen.getByText('Хмарна рутина · …Ab9z')).toBeInTheDocument();
    expect(screen.getByText('Ще не використовувався')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Відкликати токен' }));
    expect(revokeMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Відкликати' }));
    expect(revokeMock).toHaveBeenCalledWith('01TOKEN0000000000000000000');
  });

  it('offers no fourth token', () => {
    state.tokens = ['1', '2', '3'].map((id) => token({ id }));
    render(<AgentAccessPanel />);
    expect(screen.queryByRole('button', { name: 'Створити токен' })).not.toBeInTheDocument();
  });

  it('lists recent runs with their summaries as plain text', () => {
    state.runs = [
      {
        id: 'r1',
        started_at: '2026-12-29T10:00:00Z',
        finished_at: null,
        trigger: 'Новий чек',
        summary: null,
        state: 'running',
      },
      {
        id: 'r2',
        started_at: '2026-12-29T08:00:00Z',
        finished_at: '2026-12-29T08:10:00Z',
        trigger: null,
        summary: 'Внесено 2 чеки <b>важливо</b>',
        state: 'finished',
      },
    ];
    render(<AgentAccessPanel />);
    expect(screen.getByText('працює')).toBeInTheDocument();
    expect(screen.getByText('Внесено 2 чеки <b>важливо</b>')).toBeInTheDocument();
  });
});

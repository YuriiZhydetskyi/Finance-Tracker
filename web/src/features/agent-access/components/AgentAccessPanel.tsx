import { useState } from 'react';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { Input } from '@/shared/ui/Input';
import { FIELD_LABEL_CLASS } from '@/shared/ui/select-classes';
import {
  AGENT_API_URL,
  type AgentRun,
  type AgentToken,
  useAgentRuns,
  useAgentTokens,
  useCreateAgentToken,
  useRevokeAgentToken,
} from '../api/agent-access';
import type { AgentRunState } from '../utils/agent-run-state';

const SETUP_GUIDE_URL =
  'https://github.com/YuriiZhydetskyi/Finance-Tracker/blob/main/docs/agent.md';
const MAX_ACTIVE_TOKENS = 3;
const MAX_LABEL_LENGTH = 60;

const RUN_STATES: Record<AgentRunState, { label: string; className: string }> = {
  running: { label: 'працює', className: 'text-sky-700' },
  finished: { label: 'завершено', className: 'text-emerald-700' },
  stopped: { label: 'перервано', className: 'text-amber-700' },
};

function formatDateTime(value: string | null): string {
  return value ? new Date(value).toLocaleString('uk-UA') : '—';
}

export function AgentAccessPanel() {
  const tokens = useAgentTokens();
  const [newToken, setNewToken] = useState<string | null>(null);
  const activeTokens = tokens.data ?? [];

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-slate-900">Доступ для Claude</h2>
        <p className="text-sm text-slate-600">
          З цим токеном Claude сам розпізнає нові чеки, заповнює картки товарів і просить
          сфотографувати етикетки. Видаляти чеки чи змінювати вже заповнені поля карток токен не
          дозволяє.{' '}
          <a
            href={SETUP_GUIDE_URL}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-slate-900 underline"
          >
            Інструкція
          </a>
        </p>
      </div>

      {newToken && <NewTokenNotice token={newToken} onDismiss={() => setNewToken(null)} />}

      {tokens.isError && (
        <ErrorDetails error={tokens.error} label="Не вдалося завантажити токени агента" />
      )}
      {activeTokens.map((token) => (
        <TokenCard key={token.id} token={token} />
      ))}
      {tokens.isSuccess && activeTokens.length < MAX_ACTIVE_TOKENS && (
        <CreateTokenForm onCreated={setNewToken} />
      )}

      <RunLog />
    </section>
  );
}

function NewTokenNotice({ token, onDismiss }: { token: string; onDismiss: () => void }) {
  return (
    <div role="status" className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4">
      <p className="text-sm font-medium text-amber-900">
        Скопіюй токен зараз: він показується лише один раз.
      </p>
      <p className="text-sm text-amber-900">
        У хмарному середовищі Claude Code збережи його як Network secret типу Bearer для вказаного
        сайту: тоді сам Claude токена не бачить. Адресу додай там же у змінні середовища.
      </p>
      <CopyField label="Токен" value={token} />
      <CopyField label="Allowed websites" value={new URL(AGENT_API_URL).host} />
      <CopyField label="FT_AGENT_URL" value={AGENT_API_URL} />
      <Button variant="secondary" onClick={onDismiss}>
        Токен збережено, сховати
      </Button>
    </div>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="space-y-1">
      <span className={FIELD_LABEL_CLASS}>{label}</span>
      <div className="flex gap-2">
        <Input readOnly value={value} aria-label={label} className="font-mono text-xs" />
        <Button variant="secondary" aria-label={`Копіювати ${label}`} onClick={() => void copy()}>
          {copied ? 'Скопійовано' : 'Копіювати'}
        </Button>
      </div>
    </div>
  );
}

function CreateTokenForm({ onCreated }: { onCreated: (token: string) => void }) {
  const create = useCreateAgentToken();
  const [label, setLabel] = useState('');
  const name = label.trim();

  const submit = async () => {
    try {
      onCreated(await create.mutateAsync(name));
      setLabel('');
    } catch {
      // Shown below through create.error.
    }
  };

  return (
    <form
      className="space-y-3 rounded-md border border-dashed border-slate-300 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="block space-y-1 text-sm font-medium text-slate-700">
        Назва нового токена
        <Input
          value={label}
          maxLength={MAX_LABEL_LENGTH}
          placeholder="Наприклад: хмарна рутина"
          onChange={(event) => setLabel(event.target.value)}
        />
      </label>
      {create.isError && <ErrorDetails error={create.error} label="Не вдалося створити токен" />}
      <Button type="submit" disabled={!name || create.isPending}>
        {create.isPending ? 'Створюю…' : 'Створити токен'}
      </Button>
    </form>
  );
}

function TokenCard({ token }: { token: AgentToken }) {
  const revoke = useRevokeAgentToken();
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  return (
    <div className="space-y-3 rounded-md border border-slate-200 p-4 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <span className="font-medium text-slate-900">
          {token.label} · …{token.token_hint}
        </span>
        <span className="text-slate-600">
          {token.last_used_at
            ? `Востаннє на зв’язку: ${formatDateTime(token.last_used_at)}`
            : 'Ще не використовувався'}
        </span>
      </div>
      {revoke.isError && <ErrorDetails error={revoke.error} label="Не вдалося відкликати токен" />}
      {confirmRevoke ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-700">Claude з цим токеном одразу втратить доступ.</span>
          <Button
            variant="danger"
            disabled={revoke.isPending}
            onClick={() => revoke.mutate(token.id)}
          >
            Відкликати
          </Button>
          <Button variant="ghost" onClick={() => setConfirmRevoke(false)}>
            Скасувати
          </Button>
        </div>
      ) : (
        <Button variant="ghost" onClick={() => setConfirmRevoke(true)}>
          Відкликати токен
        </Button>
      )}
    </div>
  );
}

function RunLog() {
  const runs = useAgentRuns();
  if (runs.isError) {
    return <ErrorDetails error={runs.error} label="Не вдалося завантажити запуски агента" />;
  }
  if (!runs.data || runs.data.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-900">Останні запуски</h3>
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
        {runs.data.map((run) => (
          <RunRow key={run.id} run={run} />
        ))}
      </ul>
    </div>
  );
}

function RunRow({ run }: { run: AgentRun }) {
  const state = RUN_STATES[run.state];
  return (
    <li className="space-y-1 p-3">
      <p className="flex flex-wrap justify-between gap-2">
        <span className="font-medium text-slate-900">{formatDateTime(run.started_at)}</span>
        <span className={`text-xs ${state.className}`}>{state.label}</span>
      </p>
      {run.trigger && <p className="text-xs text-slate-500">{run.trigger}</p>}
      {run.summary && (
        <p className="whitespace-pre-line break-words text-slate-700">{run.summary}</p>
      )}
    </li>
  );
}

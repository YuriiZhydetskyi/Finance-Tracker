import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import {
  type AgentWakeup,
  type NotificationOverview,
  useAgentWakeups,
  useNotificationOverview,
} from '../api/notifications';
import { describeBlocker, describeReasons, WAKEUP_STATUS_LABELS } from './labels';
import { SecretStatusNotice } from './SecretStatusNotice';

export function AgentWakeupStatus() {
  const overview = useNotificationOverview();
  const wakeups = useAgentWakeups();

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-slate-900">Коли прокидається Claude</h2>
        <p className="text-sm text-slate-600">
          Нові чеки й фото етикеток збираються приблизно 45 секунд, потім починається один хмарний
          запуск. Він витрачає ліміти твоєї підписки Claude, а не платний API.
        </p>
      </div>

      {overview.isError && (
        <ErrorDetails error={overview.error} label="Не вдалося завантажити стан запусків" />
      )}
      {overview.data && (
        <SecretStatusNotice
          status={overview.data.claude_status}
          checking={overview.data.check_pending}
          missing="Запуск Claude не налаштовано: перевір секрети CLAUDE_FIRE_URL і CLAUDE_FIRE_TOKEN."
          rejected="Claude відхилив запит на запуск. Перевір, чи увімкнене заплановане завдання, і онови CLAUDE_FIRE_URL та CLAUDE_FIRE_TOKEN."
        />
      )}
      {overview.data && <Queue overview={overview.data} />}

      {wakeups.isError && (
        <ErrorDetails error={wakeups.error} label="Не вдалося завантажити історію запусків" />
      )}
      {wakeups.data && <History wakeups={wakeups.data} />}
    </section>
  );
}

function Queue({ overview }: { overview: NotificationOverview }) {
  return (
    <div className="space-y-1 text-sm text-slate-600">
      {overview.wakeups_pending > 0 && (
        <p className="text-slate-900">
          Чекає на Claude: {describeReasons(overview.wakeup_reasons)}. Зараз:{' '}
          {describeBlocker(overview.wakeup_blocker)}
          {overview.wakeup_next_at &&
            ` (до ${new Date(overview.wakeup_next_at).toLocaleString('uk-UA')})`}
          .
        </p>
      )}
      <p>
        Запусків за добу: {overview.wakeups_last_day} з {overview.wakeup_daily_cap}, не частіше ніж
        раз на {overview.wakeup_min_gap_minutes} хв.
      </p>
    </div>
  );
}

function History({ wakeups }: { wakeups: AgentWakeup[] }) {
  if (wakeups.length === 0) {
    return <p className="text-sm text-slate-500">Claude ще не запускався.</p>;
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-900">Останні запуски</h3>
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
        {wakeups.map((wakeup) => (
          <li key={wakeup.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium text-slate-900">
                {new Date(wakeup.created_at).toLocaleString('uk-UA')}
              </p>
              <p className="text-xs text-slate-500">{describeReasons(wakeup.reasons)}</p>
            </div>
            <span className="flex items-center gap-2 text-xs">
              <span className={wakeup.status === 'failed' ? 'text-red-700' : 'text-slate-600'}>
                {WAKEUP_STATUS_LABELS[wakeup.status] ?? wakeup.status}
                {wakeup.http_status !== null &&
                  wakeup.status !== 'started' &&
                  ` (HTTP ${String(wakeup.http_status)})`}
              </span>
              {wakeup.session_url && (
                <a
                  href={wakeup.session_url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-slate-900 underline"
                >
                  Відкрити сесію
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

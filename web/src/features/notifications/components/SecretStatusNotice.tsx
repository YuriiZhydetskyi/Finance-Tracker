import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { type SecretStatus, useRequestStatusCheck } from '../api/notifications';

const SETUP_GUIDE_URL =
  'https://github.com/YuriiZhydetskyi/Finance-Tracker/blob/main/docs/notifications.md';

/** Nothing when the secret works; otherwise what is wrong and a way to look again. */
export function SecretStatusNotice({
  status,
  checking,
  missing,
  rejected,
}: {
  status: SecretStatus;
  checking: boolean;
  missing: string;
  rejected: string;
}) {
  const check = useRequestStatusCheck();
  if (status === 'ready') return null;
  const busy = checking || check.isPending;
  const messages: Record<Exclude<SecretStatus, 'ready'>, string> = {
    missing,
    rejected,
    unknown: 'Стан ще не відомий: функція agent-dispatch не відповіла. Можливо, її не розгорнуто.',
  };
  return (
    <div
      role="status"
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p>
        {busy ? 'Перевіряємо стан…' : messages[status]}{' '}
        <a
          href={SETUP_GUIDE_URL}
          target="_blank"
          rel="noreferrer"
          className="font-medium underline"
        >
          Інструкція з налаштування
        </a>
      </p>
      {check.isError && <ErrorDetails error={check.error} label="Не вдалося перевірити" />}
      <Button type="button" variant="secondary" disabled={busy} onClick={() => check.mutate()}>
        Перевірити знову
      </Button>
    </div>
  );
}

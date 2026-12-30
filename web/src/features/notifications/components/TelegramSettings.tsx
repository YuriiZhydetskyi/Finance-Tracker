import { useState } from 'react';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import {
  type NotificationKind,
  type TelegramRecipient,
  useCreateTelegramLinkCode,
  useNotificationOverview,
  useSendTestNotification,
  useSetNotificationKinds,
  useTelegramRecipient,
  useUnlinkTelegram,
} from '../api/notifications';
import { NOTIFICATION_KINDS } from './labels';
import { SecretStatusNotice } from './SecretStatusNotice';

export function TelegramSettings() {
  const overview = useNotificationOverview();
  const recipient = useTelegramRecipient();
  const linked = recipient.data ?? null;
  const botUsername = overview.data?.telegram_bot_username ?? null;

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-slate-900">Сповіщення в Telegram</h2>
        <p className="text-sm text-slate-600">
          Кожен підключає свій Telegram окремо. Бот лише надсилає повідомлення; вимкнути їх можна
          тут або командою /stop у чаті.
        </p>
      </div>

      {overview.isError && (
        <ErrorDetails error={overview.error} label="Не вдалося перевірити стан бота" />
      )}
      {recipient.isError && (
        <ErrorDetails error={recipient.error} label="Не вдалося завантажити підключення" />
      )}
      {overview.data && (
        <SecretStatusNotice
          status={overview.data.telegram_status}
          checking={overview.data.check_pending}
          missing="Бота ще не налаштовано: у функції agent-dispatch немає секрету TELEGRAM_BOT_TOKEN."
          rejected="Telegram не приймає токен бота. Онови секрет TELEGRAM_BOT_TOKEN і зареєструй webhook ще раз."
        />
      )}

      {linked && <LinkedTelegram recipient={linked} />}
      {recipient.isSuccess && (!linked || linked.unreachable_at) && botUsername && (
        <LinkTelegram botUsername={botUsername} />
      )}
    </section>
  );
}

function LinkTelegram({ botUsername }: { botUsername: string }) {
  const createCode = useCreateTelegramLinkCode();
  const code = createCode.data ?? null;
  // Once the chat is linked this component goes away, and the polling with it.
  useTelegramRecipient({ waitingForLink: code !== null });
  return (
    <div className="space-y-3 rounded-md border border-dashed border-slate-300 p-4 text-sm">
      {code ? (
        <div role="status" className="space-y-2 text-slate-700">
          <p>
            Відкрий бота і натисни «Start». Посилання одноразове, діє 15 хвилин і підключає лише
            твій обліковий запис, тому нікому його не надсилай.
          </p>
          <a
            href={`https://t.me/${botUsername}?start=${code}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center rounded-md bg-slate-900 px-4 font-medium text-white hover:bg-slate-800"
          >
            Відкрити @{botUsername}
          </a>
        </div>
      ) : (
        <p className="text-slate-700">Telegram ще не підключено до твого облікового запису.</p>
      )}
      {createCode.isError && (
        <ErrorDetails error={createCode.error} label="Не вдалося створити посилання" />
      )}
      <Button
        type="button"
        variant={code ? 'ghost' : 'primary'}
        disabled={createCode.isPending}
        onClick={() => createCode.mutate()}
      >
        {code ? 'Створити нове посилання' : 'Підключити Telegram'}
      </Button>
    </div>
  );
}

function LinkedTelegram({ recipient }: { recipient: TelegramRecipient }) {
  const setKinds = useSetNotificationKinds();
  const sendTest = useSendTestNotification();
  const unlink = useUnlinkTelegram();
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  // While a change is on its way the boxes show what was clicked, not the old list.
  const kinds = setKinds.isPending ? setKinds.variables : recipient.kinds;

  const toggle = (kind: NotificationKind, checked: boolean) =>
    setKinds.mutate(
      NOTIFICATION_KINDS.map((option) => option.kind).filter((option) =>
        option === kind ? checked : kinds.includes(option),
      ),
    );

  return (
    <div className="space-y-4 rounded-md border border-slate-200 p-4 text-sm">
      <p className="font-medium text-slate-900">
        Підключено {new Date(recipient.linked_at).toLocaleString('uk-UA')}
      </p>
      {recipient.unreachable_at && (
        <p
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900"
        >
          Telegram не доставляє повідомлення: бота заблоковано або чат видалено. Розблокуй бота й
          натисни «Start» або підключи Telegram знову.
        </p>
      )}
      <fieldset className="space-y-2" disabled={setKinds.isPending}>
        <legend className="mb-2 font-medium text-slate-700">Що надсилати</legend>
        {NOTIFICATION_KINDS.map(({ kind, label, hint }) => (
          <label key={kind} className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={kinds.includes(kind)}
              onChange={(event) => toggle(kind, event.target.checked)}
            />
            <span>
              <span className="text-slate-900">{label}</span>
              <span className="block text-xs text-slate-500">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {setKinds.isError && <ErrorDetails error={setKinds.error} label="Не вдалося зберегти" />}

      {sendTest.isSuccess && (
        <p role="status" className="text-emerald-700">
          Тестове повідомлення надіслано. Воно має прийти за кілька секунд.
        </p>
      )}
      {sendTest.isError && (
        <ErrorDetails error={sendTest.error} label="Не вдалося надіслати тестове повідомлення" />
      )}
      {unlink.isError && <ErrorDetails error={unlink.error} label="Не вдалося відключити" />}
      <div className="flex flex-wrap items-center gap-2">
        {confirmUnlink ? (
          <>
            <span className="text-slate-700">Сповіщення більше не приходитимуть.</span>
            <Button
              type="button"
              variant="danger"
              disabled={unlink.isPending}
              onClick={() => unlink.mutate()}
            >
              Відключити
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirmUnlink(false)}>
              Скасувати
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={sendTest.isPending || recipient.unreachable_at !== null}
              onClick={() => sendTest.mutate()}
            >
              Надіслати тестове
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirmUnlink(true)}>
              Відключити Telegram
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

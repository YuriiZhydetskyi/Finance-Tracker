import type { NotificationKind, WakeupReasons } from '../api/notifications';

export const NOTIFICATION_KINDS: { kind: NotificationKind; label: string; hint: string }[] = [
  {
    kind: 'photo_request',
    label: 'Що сфотографувати',
    hint: 'товари з нового чека, для яких Claude не знайшов картки',
  },
  {
    kind: 'attention',
    label: 'Потрібна твоя увага',
    hint: 'чек не вдалося розпізнати, зламався токен тощо',
  },
  {
    kind: 'advice',
    label: 'Поради до покупок',
    hint: 'коли, де і що купувати зі спільного списку',
  },
  { kind: 'info', label: 'Підсумки', hint: 'що Claude зробив за запуск' },
];

const REASON_LABELS: Record<string, string> = {
  receipt_awaiting_recognition: 'чеки чекають на розпізнавання',
  packaging_photo: 'нові файли з етикетками',
  receipt_without_cards: 'нові чеки з товарами без картки',
  still_waiting: 'файли, які лишилися після попереднього запуску',
};

export function describeReasons(reasons: WakeupReasons): string {
  const parts = Object.entries(reasons).map(
    ([reason, count]) => `${REASON_LABELS[reason] ?? 'інша причина'}: ${String(count)}`,
  );
  return parts.length > 0 ? parts.join(', ') : 'без причини';
}

const BLOCKER_LABELS: Record<string, string> = {
  not_configured: 'запуск не налаштовано',
  rejected: 'Claude відхиляє запити на запуск',
  outcome_unknown: 'перевіряємо, чи почався попередній запуск',
  backoff: 'пауза після невдалої спроби',
  run_active: 'Claude уже працює; наступний запуск буде після нього',
  min_gap: 'пауза між запусками',
  daily_cap: 'вичерпано добовий ліміт запусків',
  collecting: 'збираємо події в один запуск',
};

export function describeBlocker(blocker: string | null): string {
  return blocker ? (BLOCKER_LABELS[blocker] ?? blocker) : 'запуск почнеться протягом хвилини';
}

export const WAKEUP_STATUS_LABELS: Record<string, string> = {
  firing: 'запускається',
  started: 'запущено',
  unknown: 'відповіді немає, перевіряємо',
  failed: 'не запущено',
};

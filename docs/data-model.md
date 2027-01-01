# Модель даних

> Цей документ пояснює актуальну модель. Канонічний порядок schema-змін —
> forward-only файли в `supabase/migrations/`; якщо опис тут розходиться з ними,
> виправляємо цей документ.
>
> Канонічні DDL — у [supabase/migrations/](../supabase/migrations/). Згенеровані TS-типи — у [web/src/shared/types/database.types.ts](../web/src/shared/types/database.types.ts) (regenerate через `npx supabase gen types typescript --linked`). Zod-схеми (in-app валідація + factories) — у [packages/domain/src/schemas.ts](../packages/domain/src/schemas.ts).

## Фонові імпорти

Міграція `20260831054319_background_receipt_imports.sql` додає:

- `receipts.photo_path` — постійний Storage path поряд із тимчасовим `photo_url`;
- `receipt_import_batches` — платник і загальний persisted статус batch;
- `receipt_import_files` — hash, Storage path, attempt/status, AI result, exception та зв’язок зі
  створеним або можливим duplicate receipt;
- PGMQ queue `receipt_imports`, browser RPC та service-role-only worker RPC.

Статус файлу рухається `uploading → queued → processing → saved`; ручної уваги потребують
`needs_review`, `duplicate` та `upload_failed`. Exact file duplicate визначається SHA-256 до
upload. Semantic duplicate з точним збігом date/time/currency/total автоматично прив’язується до
наявного receipt; ширший збіг за store/date/currency/total і близьким time перед insert лишається
на ручну перевірку.
RLS дає allowlisted користувачам тільки `select`; мутації браузера проходять через вузькі RPC,
worker RPC відкриті лише ролі `service_role`.

### Листи з Gmail

Міграція `20261026150000_email_receipt_imports.sql` ([ADR-0029](decisions/0029-gmail-receipts-via-owner-apps-script.md)):

- **`email_import_sources`.** Підключення пошти одного власника:
  - `owner_email`, `paid_by`, `import_after`;
  - `allowed_sender_domains text[]` (1–20 доменів, нормалізовані в нижній регістр);
  - `token_hash` (SHA-256 ingest-токена; клієнтам колонка не видана, тому `select` має
    перелічувати колонки) і `token_hint` (останні 4 символи);
  - `last_used_at`, `revoked_at`.
- **`email_import_messages`.** Журнал листів, унікальний за `(source_id, provider_message_id)`:
  - `status`: `imported` або `skipped`, для пропущених `reason`;
  - відправник, тема (до 300 символів);
  - `batch_id`, `file_count` (0–3).
- **`receipt_import_batches.email_source_id`.** Денний батч джерела (дата за
  Europe/Berlin).
- **`receipt_import_files.mime_type`.** Тепер також `text/plain` (тіло листа), але лише
  для Storage path `…/email/…` (`receipt_import_files_text_only_from_email`).

Обидві нові таблиці читає тільки власник підключення. Документи з листів стають звичайними
файлами імпорту, видимими всім allowlisted користувачам.

RPC для браузера (з перевіркою allowlist і власника):

- `create_email_import_source(p_id, p_paid_by, p_import_after, p_sender_domains)` повертає
  токен один раз; одночасно активних підключень максимум 3.
- `set_email_import_sender_domains(p_id, p_sender_domains)`.
- `revoke_email_import_source(p_id)`.
- `retry_email_import_message(p_message_id)` видаляє запис пропущеного листа, щоб скрипт
  надіслав його знову.

RPC лише для `service_role`:

- `authenticate_email_import_source(p_token_hash)` повертає джерело і використане за 24 години.
- `register_email_import_message(...)` атомарно записує лист, файли й повідомлення PGMQ.
  Ліміти: 100 листів на добу, 3 файли на лист.

### Чеки, що чекають на Claude, і файли з Google Drive

Міграція `20261229100000_agent_receipt_intake.sql` ([ADR-0036](decisions/0036-claude-reads-automatic-receipts.md)):

- **`receipt_import_files.status = 'awaiting_agent'`.** Документ збережено, повідомлення PGMQ
  немає. Далі `awaiting_agent → queued` (Claude надіслав JSON або власник вибрав платний API),
  `needs_review` (це не чек) чи `discarded`. Для батча це незавершена робота.
- **`receipt_import_files.agent_submitted_at`.** Коли Claude надіслав поточний `manual_json`;
  `null`, якщо файл узяла на себе людина.
- **`receipt_import_files.email_message_id` / `drive_file_id`.** Звідки файл; заповнене щонайбільше
  одне. Для файлів, завантажених у браузері або до цієї міграції, обидва `null`.
- **`email_import_sources.recognition_mode`.** `agent` (типово) або `automatic` (одразу до
  платного API). Діє для листів і Drive.
- **`drive_import_files`.** Журнал файлів з обох папок (`folder`: `receipts` або `products`),
  унікальний за `(source_id, folder, provider_file_id, revision)`; `revision` це контрольна
  сума вмісту. `status`: `imported` або `skipped` з `reason`. Читає лише власник підключення.
- **`packaging_inbox_files`.** Фото й PDF етикеток, з яких ще треба зробити картки: `status`
  `new` / `processed` / `ignored`, `packaged_product_id`, `note`. `file_created_at` це час
  створення в Drive: за ним, а не за часом надходження, сусідні фото одного товару йдуть
  поспіль. Файл лежить у бакеті
  `packaging` за шляхом `inbox/<source_id>/<id>.<ext>`. Читають усі allowlisted користувачі,
  пише лише `service_role`. Коли файл у Drive замінено, рядок старої версії отримує
  `provider_file_id` виду `<id>@<id рядка>`.

RPC для браузера: `recognize_import_file_automatically(p_file_id)` і
`set_email_import_recognition_mode(p_id, p_recognition_mode)`.

RPC лише для `service_role`: `list_agent_receipt_files(p_limit)`,
`submit_agent_receipt_json(p_file_id, p_manual_json)`,
`reject_agent_receipt_file(p_file_id, p_document_kind, p_message)`,
`register_drive_import_file(p_source_id, p_folder, p_file, p_batch_id)`.

`submit_agent_receipt_json` приймає файл `awaiting_agent`, а файл `needs_review` лише тоді, коли
він прийшов автоматично або Claude уже надсилав для нього JSON, і `exception_kind` це
`validation`, `save_failed` чи `parse_failed`. Решта винятків чекає на рішення власника.

Ліміти на підключення за 24 години: по 100 імпортованих листів, чеків з Drive і файлів товарів,
по 1000 пропущених, разом до 300 МБ нових файлів. Загалом підключення тримає в Storage до 500 МБ.

Зберігання — Postgres у Supabase project `<your-project-ref>`. Основні таблиці
`receipts`, `items`, `products`, `categories`, `product_families` і
`product_variants` доповнюються `app_users` (allowlist), `pending_parses` (черга
невдалих парсингів), `statement_transactions` (орфанні транзакції виписки) та
`store_aliases` (вивчені пари назв для звірки), read-only view-ами статистики і
Storage bucket `receipts` для фото.

Чому Postgres + Supabase замість Sheets — див. [ADR-0013](decisions/0013-migrate-to-react-supabase.md). Курси валют **не зберігаються** в окремій таблиці — конвертація відбувається on-the-fly при збереженні чеку через NBU API; курс фіксується назавжди на самому Receipt-рядку як audit trail (ADR-0004).

## Глобальні правила

### Identity (ULID)

Усі первинні ключі — **ULID**, 26 символів, time-sortable, унікальні. Генерується клієнт-side у [`packages/domain/src/ulid.ts`](../packages/domain/src/ulid.ts) (Crockford Base32). Приклад: `01HM4N6RXX5K2P9F8DZ7QWERTY`.

Чому ULID а не Postgres `uuid`/`bigserial`:

- Time-sortable — зручно при дебагу і лістингу.
- Client-generated — ID відомий до insert (потрібно для photo upload path: `{email}/{yyyy}/{mm}/{ulid}.jpg` записується з ULID до того, як receipt-row існує).
- ULID-формат регексом валідується: `^[0-9A-HJKMNP-TV-Z]{26}$`.

### Дати і час

- **Дати без часу** (`receipts.date`) — Postgres `date` тип; на JS-стороні рядок ISO 8601 без часу: `2026-05-04`.
- **Timestamps** (`created_at`, `updated_at`) — Postgres `timestamptz`; default `now()`. На JS-стороні рядок ISO 8601 з offset.
- Frontend timezone — `Europe/Berlin` (через `todayIso()` хелпер у `packages/domain/src/time.ts`). Postgres зберігає у UTC, конвертація — на клієнті.

### Гроші (precision rule)

- Грошові колонки — `numeric(12, 2)` у Postgres. Виняток — ціна й знижка **за одиницю** (`items.unit_price_orig`, `items.discount_orig`): `numeric(12, 3)`, округлення `roundUnitPrice(value)` (3dp). Причина: пальне коштує `2.109 €/л`, а акційна ціна «3 за 2.49» дає `1.245`. Сума рядка лишається 2dp: `total_orig = roundMoney(qty * (unit_price_orig - discount_orig))`. `product_prices` зберігає ціни у 2dp.
- Округлення відбувається **на write** у `Domain.makeReceipt` / `makeItem` / `applyReceiptPatch` через `roundMoney(value)` ([`packages/domain/src/money.ts`](../packages/domain/src/money.ts)). Storage / API не округлюють.
- Display формат — обов'язок UI ([`web/src/shared/utils/format-money.ts`](../web/src/shared/utils/format-money.ts) через `Intl.NumberFormat`).
- Чому `numeric` а не `bigint cents`: PostgreSQL native, експорт у CSV/JSON природний, агрегація працює з SUM/AVG без shift'ів.

### Кількість

- `numeric(10, 3)` у Postgres.
- Округлення — `roundQty(value)` (3dp). Дозволяє `0.350 kg`, `1.500 шт.`.

### FX rate

- `numeric(14, 6)` у Postgres з `check (fx_rate_eur > 0)`.
- Округлення — `roundFxRate(value)` (6dp).

### Валюта

- Базова валюта — **EUR**. Усі агрегації у `v_stats_*` — у EUR.
- Підтримуються **EUR (база), UAH, PLN і USD**. Інші валюти додаються точково: `nbu-fx-rate-provider.ts` у вебі, `fx.ts` і перелік валют у `domain.ts` воркера імпорту (див. [extending.md](extending.md) рецепт "Додати валюту").
- На Receipt-рівні зберігається **і оригінал, і EUR-нормалізація + курс на момент фіксації** як audit trail. Курс фіксується назавжди — історична правда не переписується.
- ISO 4217 коди (`EUR`, `UAH`, `PLN`, `USD`). Postgres check: `currency ~ '^[A-Z]{3}$'`.

### FX lookup rule

- Курс отримується **live** з джерела при збереженні / редагуванні чеку — функція `fxRateProvider.getRateLive(currency, date)`.
- Для EUR → одразу `1.0` без жодного запиту.
- Для UAH → виклик NBU API на дату чеку: курс = 1 / rate(EUR). Підтримуються історичні дати.
- Для PLN і USD → крос-курс через гривню з того самого дня: rate(X) / rate(EUR).
- Якщо NBU повертає порожньо (вихідний/свято) → walk-back до 7 днів назад.
- На update-mutation: курс **переробляється тільки якщо змінилися `currency` або `date`**. Інакше зберігається оригінальний `fx_rate_eur` для аудиту.

### Джерело курсу

- **NBU (bank.gov.ua)** — `?valcode=EUR&date=YYYYMMDD&json`. Підтримує історичні дати. Public, CORS-open, без ключа. Викликається напряму з браузера.
- Drift fixture — `web/src/shared/lib/fx-rate/__fixtures__/nbu-uah-sample.json`. Pin response shape; якщо NBU змінить формат — тест почервоніє першим.

### Snapshot rule (для product_name)

- `items.product_name` — **snapshot** на момент покупки. Копія назви як її розпізнав AI (або як ввів користувач).
- Якщо `products.name` потім перейменують — `items.product_name` у старих чеках **залишається таким, яким був**. Audit trail.
- Запити "як ми називали цей продукт у різні часи" — через `product_name`, агрегаційні — через `product_id`.

### Hard-delete rule

- Видалення — фізичне (`DELETE FROM receipts WHERE id = ?`).
- FK на `items` має `ON DELETE CASCADE` — items видаляються автоматично.
- Backup — Supabase point-in-time recovery (платний tier) АБО periodic CSV export (Phase 12, deferred).
- Soft-delete не використовуємо: ускладнює всі запити, цінність аудиту нижча за просту схему.
- Photo з Storage **не** видаляється автоматично при delete-receipt (orphan blob у bucket). Periodic Storage sweep — Phase 12.

### Row-Level Security (RLS) rule

Усі чотири основні таблиці + `app_users` + `storage.objects` для bucket `receipts` мають RLS enabled. Допустима роль:

```sql
create function public.is_allowed_user() returns boolean
language sql stable security definer
as $$ select exists (select 1 from public.app_users where email = (auth.jwt() ->> 'email')) $$;
```

Policies:

- `receipts`, `items`, `products`, `pending_parses`, `statement_transactions`, `store_aliases` — full read+write для allowlisted users.
- `categories` — read-only для allowlisted users; mutate тільки через Studio SQL editor.
- `app_users` — self-read (`email = auth.jwt() ->> 'email'`); mutate тільки через Studio.
- `storage.objects` для bucket_id `receipts` — full read+write для allowlisted users.
- `v_stats_*` views — `security_invoker = on`, RLS успадковується з базових таблиць.

**Важливо:** anon key (у browser bundle) сам по собі дає лише роль `anon` — RLS блокує все. Авторизація бере силу тільки після magic-link sign-in (JWT з `email`). Service_role key обходить RLS повністю; **ніколи не у frontend**, тільки у Edge Function secrets.

### Schema evolution rule

- Кожна зміна = нова міграція у `supabase/migrations/<YYYYMMDDHHMMSS>_<name>.sql`. Forward-only.
- **Не редагувати** committed міграції.
- **Не перейменовувати** колонку у одному кроці. Дві міграції: add new column with default → update reads/writes → drop old.
- **Не видаляти** колонку поки існують insert/select посилання у код-базі. Спершу очисти код, потім drop.
- `ON DELETE CASCADE`/`SET NULL` визначається у міграції створення FK — зміна потім вимагає `alter table … drop constraint … add constraint …`.
- Після кожної міграції регенерувати TS-типи: `npx supabase gen types typescript --linked > web/src/shared/types/database.types.ts` (через UTF-8 helper на Windows; див. [deploy.md](deploy.md)).
- Не використовувати `npx supabase db reset` проти live проекту — це wipe.

---

## Таблиця `receipts`

Один рядок = один чек / одна онлайн-витрата.

```sql
create table public.receipts (
  id            text primary key,            -- ULID 26 chars
  date          date not null,
  store         text not null,                    -- канонічна назва магазину (ADR-0033)
  store_printed text check (store_printed is null or btrim(store_printed) <> ''),
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  total_orig    numeric(12, 2) not null,
  fx_rate_eur   numeric(14, 6) not null check (fx_rate_eur > 0),
  total_eur     numeric(12, 2) not null,
  paid_by       text not null check (paid_by like '%@%'),
  photo_url     text,
  merchant_order_id text,
  source        public.receipt_source not null,    -- enum: 'photo' | 'manual' | 'edit' | 'manual-json' | 'statement'
  raw_ocr_json  text check (raw_ocr_json is null or length(raw_ocr_json) <= 45000),
  note          text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
```

| Колонка             | Тип           | Nullable | Правила                                                                                                                                                                                                                                                                        | Приклад                                                                                |
| ------------------- | ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `id`                | text (ULID)   | ні       | 26 символів                                                                                                                                                                                                                                                                    | `01HM4N6RXX5K2P9F8DZ7QWERTY`                                                           |
| `date`              | date          | ні       | ISO 8601 yyyy-mm-dd                                                                                                                                                                                                                                                            | `2026-05-04`                                                                           |
| `store`             | text          | ні       | **канонічна** назва магазину: `register_store_name` у тригері `trg_receipts_canonical_store` переписує будь-яке написання на перше побачене або на назву мережі з `store_name_patterns` (див. «Канонічні назви магазинів»)                                                     | `ALDI SÜD`                                                                             |
| `store_printed`     | text          | так      | написання, яке ввели чи надрукували, **лише коли воно відрізняється** від `store` (оператор франшизи, юридична форма, регістр). Заповнює тригер чека і міграція `20261027120300`; для імпортованих чеків друковане написання є також у `receipt_import_files.parsed_json`      | `REWE <оператор> oHG`                                                                  |
| `currency`          | text          | ні       | ISO 4217                                                                                                                                                                                                                                                                       | `EUR` / `UAH`                                                                          |
| `total_orig`        | numeric(12,2) | ні       | у валюті чеку, 2dp                                                                                                                                                                                                                                                             | `34.78`                                                                                |
| `fx_rate_eur`       | numeric(14,6) | ні       | курс currency→EUR на дату чеку, 6dp; > 0                                                                                                                                                                                                                                       | `1.000000` (EUR) / `0.024500` (UAH)                                                    |
| `total_eur`         | numeric(12,2) | ні       | `round(total_orig * fx_rate_eur, 2)`                                                                                                                                                                                                                                           | `34.78`                                                                                |
| `paid_by`           | text (email)  | ні       | гілд-перевірка `like '%@%'`                                                                                                                                                                                                                                                    | `you@example.com`                                                                      |
| `photo_url`         | text          | так      | signed URL з Storage; TTL 1 година (re-sign on display)                                                                                                                                                                                                                        | `https://<your-project-ref>.supabase.co/storage/v1/object/sign/receipts/...?token=...` |
| `merchant_order_id` | text          | так      | Стабільний номер замовлення продавця. Для Amazon запобігає повторному імпорту того самого order; не є номером банківської транзакції.                                                                                                                                          | `302-1234567-1234567`                                                                  |
| `source`            | enum          | ні       | `'photo' \| 'manual' \| 'edit' \| 'manual-json' \| 'statement'` (`manual-json` — користувач сам прогнав prompt у external AI tool і вставив JSON через діалог "Paste AI JSON" на `/photo`; `statement` — чек-заглушка з орфанної транзакції виписки, одна позиція без деталей) | `photo`                                                                                |
| `raw_ocr_json`      | text          | так      | JSON-stringify ParsedReceipt; **обмежено 45,000 chars**; null коли source=manual або занадто великий (для source=photo та source=manual-json — збережено)                                                                                                                      | `{"store":"Lidl","items":[...]}`                                                       |
| `note`              | text          | так      | вільна нотатка                                                                                                                                                                                                                                                                 | `Закупка для вечірки`                                                                  |
| `created_at`        | timestamptz   | ні       | default `now()`                                                                                                                                                                                                                                                                | `2026-05-04T14:30:00+02:00`                                                            |
| `updated_at`        | timestamptz   | ні       | trigger `set_updated_at()` оновлює на UPDATE                                                                                                                                                                                                                                   |                                                                                        |

**Інваріанти:**

- `total_eur = round(total_orig * fx_rate_eur, 2)` — обчислюється у `makeReceipt` factory.
- `fx_rate_eur` для EUR-чеку = `1.000000` (явно записуємо).
- `raw_ocr_json` зберігається для `source='photo'` та `source='manual-json'`, якщо вміщується у ліміт.
- `photo_url` зберігає **signed URL**, не path. Re-sign — через `photoStorage.getSignedUrl(path)`; path можна екстрактнути з URL regex-ом, або (опційно у майбутньому) додати `photo_path` колонку.

**Індекси:**

- `idx_receipts_date` (date desc)
- `idx_receipts_paid_by_date` (paid_by, date desc)
- `idx_receipts_store_merchant_order_id` (unique, partial) — тільки для receipt з merchant order ID

---

## Таблиця `items`

Один рядок = один товар у чеку.

```sql
create table public.items (
  id              text primary key,
  receipt_id      text not null references public.receipts(id) on delete cascade,
  product_id      text references public.products(id) on delete set null,
  product_family_id text references public.product_families(id),
  product_variant_id text,
  product_name    text not null,
  product_url     text,
  product_image_url text,
  category        text not null references public.categories(name) on update cascade,
  qty             numeric(10, 3) not null check (qty > 0),
  unit_price_orig numeric(12, 3) not null,
  total_orig      numeric(12, 2) not null,
  total_eur       numeric(12, 2) not null,
  consumed_by     text not null check (
    consumed_by in ('his', 'hers', 'shared')
    or consumed_by ~ '^custom:\d+/\d+$'
  ),
  note            text,
  wasted_qty      numeric(10, 3) not null default 0
                  check (wasted_qty >= 0 and wasted_qty <= qty),
  wasted_at       timestamptz,
  discount_orig   numeric(12, 3) not null default 0
                  check (discount_orig >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
```

| Колонка              | Тип           | Nullable       | Правила                                                                                                   | Приклад                                           |
| -------------------- | ------------- | -------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `id`                 | text (ULID)   | ні             |                                                                                                           | `01HM4N6RZZ7K2P9F8DZ7QWERAA`                      |
| `receipt_id`         | text (ULID)   | ні             | FK → `receipts.id`, CASCADE on delete                                                                     |                                                   |
| `product_id`         | text (ULID)   | так            | FK → `products.id`, SET NULL on delete                                                                    |                                                   |
| `product_family_id`  | text (FK)     | так            | snapshot сімейства товару на час покупки                                                                  | `tomato`                                          |
| `product_variant_id` | text          | так            | snapshot варіанта в межах `product_family_id`; без сімейства не допускається                              | `cherry_tomato`                                   |
| `product_name`       | text          | ні             | snapshot на момент покупки (ADR snapshot rule)                                                            | `Pesto Barilla Genovese 190g`                     |
| `product_url`        | text          | так            | Зовнішня URL товару з structured import; UI відкриває тільки allowlisted Amazon HTTPS URL.                | `https://www.amazon.de/dp/B07W6JPVP3`             |
| `product_image_url`  | text          | так            | Thumbnail товару з structured import; UI завантажує тільки `m.media-amazon.com` через HTTPS без referrer. | `https://m.media-amazon.com/images/I/example.jpg` |
| `category`           | text          | ні             | FK → `categories.name`, CASCADE on update                                                                 | `Бакалія`                                         |
| `qty`                | numeric(10,3) | ні             | > 0                                                                                                       | `2.000` / `0.350`                                 |
| `unit_price_orig`    | numeric(12,3) | ні             | у валюті чеку. **Може бути від'ємним** (cancellation, Pfand-refund, Rabatt)                               | `3.49` / `-2.99`                                  |
| `total_orig`         | numeric(12,2) | ні             | `round(qty * (unit_price_orig - discount_orig), 2)`                                                       | `6.98` / `-2.99`                                  |
| `total_eur`          | numeric(12,2) | ні             | `round(total_orig * receipt.fx_rate_eur, 2)`                                                              | `6.98`                                            |
| `consumed_by`        | text          | ні             | `'his' \| 'hers' \| 'shared' \| 'custom:N/M'`                                                             | `shared` / `custom:30/70`                         |
| `note`               | text          | так            |                                                                                                           | `Купили на знижці -50%`                           |
| `wasted_qty`         | numeric(10,3) | ні (default 0) | ≤ `qty`                                                                                                   | `0.000`                                           |
| `wasted_at`          | timestamptz   | так            | non-null iff `wasted_qty > 0` (Zod-level); перезаписується на останню дату                                | `2026-05-18T12:00:00Z`                            |
| `discount_orig`      | numeric(12,3) | ні (default 0) | ≥ 0; ≤ `unit_price_orig` коли positive                                                                    | `0.00` / `1.00`                                   |
| `created_at`         | timestamptz   | ні             | default `now()`                                                                                           |                                                   |
| `updated_at`         | timestamptz   | ні             | trigger                                                                                                   |                                                   |

**Інваріанти:**

- `total_orig = round(qty * (unit_price_orig - discount_orig), 2)` — перевіряється у `makeItem` factory.
- `total_eur = round(total_orig * receipt.fx_rate_eur, 2)` — денормалізовано (зберігається копія) для аналітики без джойнів.
- `wasted_qty <= qty` — Postgres check + Zod superRefine.
- `wasted_at` non-null iff `wasted_qty > 0` — Zod superRefine only (Postgres колонка просто nullable; інваріант підтримується на write-боці у `makeItem` factory + `useUpdateItemWasteMutation`). При `wasted_qty=0` `wasted_at` стає `null`; при `wasted_qty>0` — `now()` (перезапис при кожному оновленні).
- `discount_orig <= unit_price_orig` коли `unit_price_orig > 0` — Zod superRefine (Postgres check тільки `>= 0`).
- **Taxonomy snapshot.** `product_family_id` і `product_variant_id` описують
  придбаний товар, а не поточний стан каталогу. Якщо під час запису item має
  `product_id`, але не має власної класифікації, trigger успадковує класифікацію
  Product. Подальша зміна або відв'язування Product не переписує вже зафіксовану
  ідентичність покупки. Варіант завжди належить указаному сімейству; family-only
  класифікація є валідною.
- **Negative line items.** `unit_price_orig` (і `total_orig` / `total_eur`) може бути від'ємним. Три типові причини на німецьких чеках: cancellation pair, discount/Rabatt, Pfand/Leergut refund. `qty` лишається додатнім (≥ 1) — змінюється тільки знак ціни. Receipt's `total_orig` природно нетятиме.
- **Pair grouping** (тільки на photo flow): коли AI повертає Rabatt-пару (`+X` + `−Y` з тим самим product_name), `detectPairs` ([packages/domain/src/pair-detector.ts](../packages/domain/src/pair-detector.ts)) зливає їх у один Item з `unit_price_orig=X` і `discount_orig=Y` перед review-formою. Cancellation pair (`+X` + `−X`) — за замовчуванням не зберігається; user може override через checkbox у `<CancellationCard>`. Див. [ADR-0012](decisions/0012-cancellation-discount-grouping.md).
- **`consumed_by` parse:** `'his'` / `'hers'` — повністю одного. `'shared'` — 50/50. `'custom:30/70'` — 30% його / 70% її. Парсер у [`packages/domain/src/consumed-by.ts`](../packages/domain/src/consumed-by.ts).
- **`wasted_value_eur = (wasted_qty / qty) * total_eur`** — обчислюється у `/stats` chart, не зберігається.

**Індекси:**

- `idx_items_receipt_id` (receipt_id)
- `idx_items_category` (category)
- `idx_items_product_id` (product_id) WHERE product_id IS NOT NULL

---

## Таблиця `products`

Один рядок = одна позиція **конкретного магазину** (мітка, якою магазин друкує товар), а не фізичний товар: той самий товар у двох магазинах — два рядки, які зводить `packaged_product_id` (див. ADR-0027). Ідентичність рядка — `(store, store_product_code)`, а без коду — `(store, name)`; `store` завжди канонічна назва (ADR-0033).

```sql
create table public.products (
  id          text primary key,
  name        text not null,
  store       text not null default '',        -- канонічна назва магазину (ADR-0033)
  store_product_code text,                     -- артикул магазину (ALDI друкує його в чеку)
  category    text not null references public.categories(name) on update cascade,
  product_family_id text references public.product_families(id),
  product_variant_id text,
  brand       text,
  is_organic  boolean,
  unit        public.product_unit,             -- enum: 'pcs' | 'g' | 'kg' | 'ml' | 'l'
  unit_size   numeric(10, 3),
  notes       text,
  packaged_product_id text references public.packaged_products(id) on delete set null,
  packaging_not_applicable boolean not null default false,
  packaging_not_applicable_reason text,        -- лише від apply_packaging_exclusion_rule (ADR-0034)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Ідентичність рядка: магазин + код, а без коду — магазин + назва.
create unique index products_store_code_uniq
  on public.products (store, store_product_code) where store_product_code is not null;
create unique index products_store_name_nocode_uniq
  on public.products (store, name) where store_product_code is null;
create index idx_products_store_name on public.products (store, name);
```

| Колонка              | Тип           | Nullable | Приклад                                                             |
| -------------------- | ------------- | -------- | ------------------------------------------------------------------- |
| `id`                 | text (ULID)   | ні       | `01HM4N6RPP3K2P9F8DZ7QWERTZ`                                        |
| `name`               | text          | ні       | `Pesto Barilla Genovese 190g`                                       |
| `store`              | text          | ні       | канонічна назва магазину, `ALDI SÜD`                                |
| `store_product_code` | text          | так      | артикул у магазині, `297855`                                        |
| `category`           | text (FK)     | ні       | `Бакалія`                                                           |
| `product_family_id`  | text (FK)     | так      | стабільне сімейство товару, напр. `tomato`                          |
| `product_variant_id` | text          | так      | варіант у межах сімейства, напр. `cherry_tomato`                    |
| `brand`              | text          | так      | явно надрукована марка, не просто магазин, напр. `Barilla`          |
| `is_organic`         | boolean       | так      | `true`/`false` лише коли ознаку можна встановити; `null` — невідомо |
| `unit`               | enum          | так      | `g`                                                                 |
| `unit_size`          | numeric(10,3) | так      | `190.000`                                                           |
| `notes`              | text          | так      | `Улюблений бренд`                                                   |

**Правила:**

- `name` **не** унікальне саме по собі (старе `UNIQUE(name)` прибрано в `20260510000001`): унікальні
  партіальні індекси `products_store_code_uniq (store, store_product_code)` для рядків із кодом і
  `products_store_name_nocode_uniq (store, name)` для рядків без коду. Дубль ловить Postgres.
- `store` пишеться лише канонічним: тригер `trg_products_canonical_store` (`BEFORE INSERT OR UPDATE OF
store`) переписує будь-яке написання через `register_store_name`, тож ці індекси порівнюють
  вже канонічний текст. Артикул, який магазин друкує двома написаннями, більше не дає двох рядків.
- `packaging_not_applicable_reason` не `null` лише за `packaging_not_applicable = true`
  (`CHECK products_na_reason_requires_flag`); тригер `clear_packaging_na_reason` обнуляє причину, коли
  позначку знято.
- При перейменуванні `name` — `items.product_name` НЕ оновлюється (snapshot rule).
- `product_variant_id` вимагає `product_family_id` і посилається на варіант саме
  цього сімейства. Brand і Bio — незалежні від ієрархії атрибути каталогу.

---

## Канонічні назви магазинів

ADR-0033, міграції `20261027120000_store_name_registry.sql` і `20261027120400_canonical_store_write_path.sql`.

```sql
create table public.store_name_registry (
  store_key      text primary key check (store_key <> '' and store_key = public.normalize_store_key(store_key)),
  canonical_name text not null check (canonical_name <> '' and canonical_name = btrim(canonical_name)),
  created_at     timestamptz not null default now()
);
create table public.store_name_patterns (
  pattern        text primary key check (('' ~ pattern) is not null),   -- POSIX-регулярка проти store_key
  canonical_name text not null check (canonical_name <> '' and canonical_name = btrim(canonical_name)),
  created_at     timestamptz not null default now()
);
```

- `store_name_registry` — перше побачене написання кожного ключа («перше перемагає»). Рядки
  з’являються самі при першому записі магазину; на момент міграції засіяні всіма наявними написаннями
  від найстаршого.
- `store_name_patterns` — псевдоніми мереж як **дані**. Засіяно лише загальними брендами: `aldi` /
  `aldi sud` / `aldi sued` → `ALDI SÜD`, `netto` / `netto marken discount` → `Netto`, слово `rewe` →
  `REWE`, префікси `avex` → `AVEX`, `orlen` → `ORLEN`. Операторів, франчайзі й філій у репозиторії
  немає (він публічний); їх власник додає в Studio. Точний рядок реєстру сильніший за шаблон, довший
  шаблон сильніший за коротший.
- RLS: allowlist. `authenticated`: `select, insert` на реєстр, `select` на шаблони. `service_role`: усе.

| Функція                             | Властивості                     | Контракт                                                                                                                                                                                   |
| ----------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `normalize_store_key(text) → text`  | `immutable`                     | діакритика складена (`ß` = `ss`), нижній регістр, пунктуація й пробіли → один пробіл; порожній рядок для порожнього вводу                                                                  |
| `lookup_store_name(key) → text`     | `stable`                        | рядок реєстру → шаблон → `null`                                                                                                                                                            |
| `canonical_store_name(text) → text` | `stable`, лише читає            | канонічна назва; невідомий магазин лишається зі своїм написанням (обрізаним, пробіли стиснуті). Викликає браузер                                                                           |
| `register_store_name(text) → text`  | `volatile`                      | те саме, але невідомий магазин **додається** в реєстр під своїм написанням. Викликають тригери й фіналайзери                                                                               |
| `canonicalize_receipt_json(jsonb)`  | `volatile`, лише `service_role` | `p_receipt` із `store`, заміненим на `register_store_name(...)`; перший оператор `finalize_receipt_import`, `finalize_pasted_json_import` і `finalize_pasted_json_import_review_duplicate` |

Тригери: `trg_products_canonical_store` на `products` і `trg_receipts_canonical_store` на `receipts`
(`BEFORE INSERT OR UPDATE OF store`). Тригер чека, якщо `store` змінено, а нова назва відрізняється від
введеної, кладе введене в `store_printed`; `UPDATE`, що лишає `store` як є, `store_printed` не чіпає.

## Злиття товарів

ADR-0033, міграція `20261027120200_merge_products.sql`.

- `product_merge_log` — журнал злиттів: `keep_id`, `drop_id`, `keep_before` / `drop_row` (jsonb обох
  рядків до злиття), `item_ids`, `price_ids`, `rule_keys` (що перенесено), `item_taxonomy` (знімок
  family/variant кожної покупки), `card_options` (група карток `drop`), `resolution`, `merged_by`, `merged_at`, `reverted_at`. Часткова
  унікальність на `drop_id where reverted_at is null`. RLS allowlist; `select, insert, update`, без `delete`.
- `merge_products(p_keep_id, p_drop_id, p_dry_run default true, p_resolution default '{}') → jsonb`:
  `security invoker`. Сухий прогін повертає `{status:'dry_run', will_move, result, conflicts}`;
  застосування — `{status:'merged', log_id, …}` або `{status:'already_merged'}`. Помилки: `22023`
  (той самий id, різні канонічні магазини, різні `store_product_code`, `p_resolution` не об’єкт),
  `P0002` (рядка немає), `23505` (`drop` уже злито в інший), `23514` (нерозв’язані блокуючі
  конфлікти). Ключі `p_resolution`: `prefer`, `packaged_product_id`, `taxonomy`, `is_organic`, `unit`
  (`keep` / `drop`) і `category` (`drop`). Порядок застосування — правила, ціни, покупки (із
  відновленням знімка таксономії другим `UPDATE`), видалення, лише потім поля survivor.
- `unmerge_product(p_log_id) → jsonb`: відновлює survivor, повертає видалений рядок і лише записане
  в журналі; `already_reverted` на повторний виклик.
- Групи карток (ADR-0041) об’єднуються; група проти картки чи «Без упаковки» це блокуючий конфлікт
  `packaged_product_id`.
- `merge_duplicate_products(p_dry_run default true)` повертає таблицю `(tier, keep_id, drop_id,
store_name, identity_key, status, detail)`: рівень 1 — той самий канонічний магазин і код, рівень 2 —
  той самий канонічний магазин і нормалізована назва без кодів. `status`: `would_merge` / `merged` /
  `skipped_conflict`.

## Масова позначка «Без упаковки»

ADR-0034, міграції `20261027120100_packaging_not_applicable_reason.sql` і
`20261027120500_packaging_exclusion_rule.sql`.

- `packaging_exclusion_reason(category, name, positive_lines, fractional_lines) → text` — `immutable`:
  `service`, `non_food`, `bag`, `weighed` або `null`.
- `apply_packaging_exclusion_rule(p_dry_run default true)` повертає таблицю `(product_id,
product_name, store, category, reason, purchases_count)`: рядки без картки, не позначені й не
  застава. `false` ставить `packaging_not_applicable` і `packaging_not_applicable_reason`.

## RPC `save_receipt_bundle`

Міграція `20260922100000_save_receipt_bundle.sql`. Єдиний шлях запису чека з
браузера: `/manual`, `/photo`, `/pending` (через `useSaveReceiptMutation`) і
`/edit/$id` (через `useUpdateReceiptMutation`). Раніше ці хуки робили 5–7
послідовних PostgREST-запитів із ручним відкатом (save) або взагалі без
відкату (edit); тепер усе відбувається в одній транзакції.

```sql
public.save_receipt_bundle(
  p_receipt             jsonb,                   -- Receipt (усі колонки receipts)
  p_items               jsonb,                   -- Item[] + price_id (ULID знімка ціни), replaces_item_id
  p_new_products        jsonb default '[]',      -- Product[] для створення
  p_product_backfills   jsonb default '[]',      -- { id, store_product_code }[]
  p_product_enrichments jsonb default '[]',      -- { id, product_family_id?, product_variant_id?, brand?, is_organic? }[]
  p_replace             boolean default false
) returns jsonb                                  -- { receipt_id, items_count }
```

- `security invoker`, `set search_path = ''`: RLS (`is_allowed_user()`)
  застосовується до викликача, як для прямих запитів. `execute` мають лише
  `authenticated` і `service_role`.
- Порядок: нові products → backfill кодів → enrichment → receipt → items →
  `product_prices`. Будь-яка помилка (FK, check, RLS) відкочує все, включно зі
  щойно створеними products.
- **Insert** (`p_replace = false`): `INSERT receipts`.
- **Replace** (`p_replace = true`): `UPDATE receipts` (усі колонки, крім `id` і
  `created_at`) → `DELETE product_prices` → `DELETE items` для цього чека. Якщо
  чека немає — помилка `P0002`. `UPDATE` іде до вставки позицій, бо тригер
  `apply_product_match_rule()` читає `receipts.source` і пропускає правила для
  `edit`.
- Вибір смаку (ADR-0041): позиція з `replaces_item_id` (старий `items.id`) отримує `item_card_choices`
  старої, якщо їх сума не більша за нову кількість.
- Enrichment: ключ присутній зі значенням `null` → колонка стає `null`;
  ключ відсутній → значення не змінюється.
- Знімки цін будуються з рядків `items` **після** BEFORE-тригерів (правило
  може переписати `product_id`): один рядок на позицію з непорожнім
  `product_id`, `price_net = round(unit_price_orig - discount_orig, 2)`,
  `id` = `price_id` з клієнта.

**Чому product resolution на клієнті.** Вибір продукту (link / backfill коду /
create) — чиста функція `resolve-products.ts`, покрита юніт-тестами й спільна
для save і edit. RPC лише записує готовий результат, тож логіка не
дублюється в plpgsql. Гонка між двома одночасними збереженнями того самого
нового продукту закінчиться порушенням унікального індексу й відкотом усього
чека — користувач повторює збереження.

SQL-тест на PGlite: `node scripts/test-save-receipt-bundle-sql.mjs`
(`npm run test:save-receipt-bundle-sql`).

---

## Таксономія товарів

Таксономія має три рівні деталізації для різних задач:

1. **Сімейство** (`product_families`) — тип товару, наприклад `tomato`.
2. **Варіант** (`product_variants`) — точніша форма в межах сімейства, наприклад
   `cherry_tomato`; він необов'язковий.
3. **Каталожні атрибути Product** — `brand` і `is_organic`, наприклад Barilla або
   Bio. Вони не створюють штучної ієрархії: марка і Bio можуть бути невідомі.

У `product_families` і `product_variants` є стабільний ASCII `id`, назви
`name_uk`, `name_en`, `name_de` та масив `aliases`. Це дає пошук за «помідори»,
`Tomaten`, `Apple`, `Apfel` чи «яблуко», не перетворюючи текст чеку на канонічну
назву. `categories` мають такі самі англійські, німецькі назви й aliases для
пошуку категорій.

`search_waste_items(query)` повертає лише додатні purchase items під поточним
RLS-контекстом. Він нормалізує регістр, діакритики й німецькі умлаути, а потім
збігає кожен літеральний токен з назвою чеку, кодом, каталогом, family/variant,
багатомовними назвами, aliases, категорією або брендом. Наявність `is_organic`
додає пошукові синоніми Bio; явне `false` також підтримує запит «небіо».

Каталог Product лишається необов'язковим (див. [ADR-0007](decisions/0007-products-as-optional-dimension.md)). Історичний `items` зберігає власний
taxonomy snapshot, тому перейменування або перекласифікація Product не змінює
минулі покупки.

---

## Таблиця `packaged_products` (Пакований товар)

Один рядок = один **фізичний товар**, впізнаваний за упаковкою: штрихкод, харчова цінність, склад, фото. На відміну від `products`, не привʼязаний до магазину: та сама шоколадка з Rewe й Aldi — один рядок тут і два рядки в `products`. Див. [ADR-0027](decisions/0027-packaged-product-catalogue.md).

Ланцюг: `items.raw_product_name` + `receipts.store` → `product_match_rules` → `items.product_id` → `products.packaged_product_id` → `packaged_products`.

```sql
create table public.packaged_products (
  id                  text primary key,                -- ULID
  name                text not null,                   -- «Pringles Original 165 г»
  brand               text,
  barcode             text,                            -- nullable! ~ '^[0-9]{8,14}$'
  category            text not null references public.categories(name) on update cascade,
  product_family_id   text references public.product_families(id),
  product_variant_id  text,
  is_organic          boolean,
  package_size        numeric(10, 3),                  -- нетто
  package_unit        public.product_unit,             -- разом із package_size або обидва null
  package_count       integer,                         -- «4 × 125 g» → 4
  serving_size        numeric(10, 3),
  nutrition_basis     public.nutrition_basis,          -- 'per_100_g' | 'per_100_ml'
  energy_kj           numeric(8, 1),
  energy_kcal         numeric(7, 1),
  fat_g               numeric(6, 3),
  saturated_fat_g     numeric(6, 3),
  carbohydrate_g      numeric(6, 3),
  sugars_g            numeric(6, 3),
  fibre_g             numeric(6, 3),
  protein_g           numeric(6, 3),
  salt_g              numeric(6, 3),
  nutri_score         text,                            -- 'A'..'E'
  allergens           public.eu_allergen[] not null default '{}',
  allergen_traces     public.eu_allergen[] not null default '{}',
  ingredients_text    text,
  notes               text,
  review_notes        text[] not null default '{}',    -- «Потрібна перевірка», ADR-0030
  attributes          jsonb not null default '{}',     -- «Інше»: назва → значення, ADR-0035
  product_url         text,                            -- сторінка товару в магазині чи виробника, лише https
  import_source       text not null default 'manual-json',
  raw_import_json     jsonb,                           -- дослівний вхід імпорту
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
```

**Штрихкод nullable і не є ключем.** Наявні товари дозаповнюються поступово. Унікальність — партіальний індекс `packaged_products_barcode_uniq ... where barcode is not null`; для рядків без штрихкоду ідентичністю є нормалізована назва (`packaged_products_name_nobarcode_uniq on (lower(btrim(name))) where barcode is null`), дзеркально до `products_store_name_nocode_uniq`.

**Контрольна цифра GTIN не перевіряється в схемі** — лише формат. Вагові внутрішньомагазинні коди (`2xxxxxxxxxxx`) легітимно не проходять mod-10. Перевірка mod-10 живе в `packages/domain/src/nutrition.ts` (`isValidGtin`) і показується як попередження в UI.

**Інваріанти-CHECK**, які дзеркалить `PackagedProductSchema.superRefine`:

- `nutrition_requires_basis` — жодного нутрієнта без `nutrition_basis`. Значення ніколи не перераховуються з колонки «на порцію»: якщо етикетка друкує лише порцію, нутрієнти лишаються `null`.
- `saturated_fat_within_fat` і `sugars_within_carbohydrate` — із запасом `0.05` на округлення самої етикетки.
- `package_size_unit_together` — обидва або жоден.
- `variant_requires_family` + композитний FK на `product_variants(id, family_id)`, як у `products` та `items`.

**`review_notes` — «Потрібна перевірка»** ([ADR-0030](decisions/0030-packaged-product-review-notes.md), міграція `20261026190000_packaged_product_review_notes.sql`). Причини, які власник має звірити з упаковкою; картка при цьому лишається придатною. Непорожній масив і є позначкою, окремого boolean чи індексу немає (каталог фільтрується в браузері). `NOT NULL default '{}'`: «нічого перевіряти» — завжди `{}`, ніколи `NULL`. CHECK `packaged_products_review_notes_valid` викликає чисту `immutable` функцію `is_valid_review_notes(text[])`: не більше 50 приміток на картку, кожна обрізана й завдовжки 1..300 символів, без `NULL`. Ліміт імпорту — 10 на товар (`PackagedProductImportSchema.review_notes`), тобто нижчий за ліміт картки, щоб злиття повторних імпортів не відкидало примітки. Позначення примітки перевіреною = запис масиву без неї; остання прибирає позначку. RLS і гранти таблиці не змінені. Константи й чисті функції (`normalizeReviewNotes`, `mergeReviewNotes`) — `packages/domain/src/review-notes.ts`.

**`attributes` — «Інше»** ([ADR-0035](decisions/0035-packaged-product-attributes.md), міграція `20261030110000_packaged_product_attributes.sql`). Вільні факти з етикетки, для яких немає колонки: сорт, калібр, клас, країна походження, виробник, умови зберігання, сертифікація. Плаский об’єкт «назва → рядок»; `NOT NULL default '{}'`: «нічого не внесено» — завжди `{}`, ніколи `NULL`. CHECK `packaged_products_attributes_valid` викликає чисту `immutable` функцію `is_valid_packaged_product_attributes(jsonb)`: корінь — об’єкт, не більше 30 пар, назва обрізана 1..60 символів, значення — обрізаний **рядок** 1..300 символів (числа, `null`, булеві, масиви й вкладені об’єкти не проходять). Ліміт імпорту — 15 пар на товар (`PackagedProductImportSchema.attributes`), тобто нижчий за ліміт картки, щоб злиття повторних імпортів не відкидало пари. Унікальність назви без урахування регістру БД не перевіряє — це робить клієнт (`normalizeAttributes`, форма, `mergeAttributes`). `jsonb` не зберігає порядок ключів, тож UI сортує пари за абеткою. Імпорт у наявну картку додає лише нові назви й ніколи не перезаписує значення. Це не `review_notes` (сумніви щодо транскрипції) і не `notes` (старе вільне поле, яке тепер показується лише для читання як «Примітка»). RLS і гранти таблиці не змінені. Константи й чисті функції (`normalizeAttributes`, `mergeAttributes`, `attributeEntries`) — `packages/domain/src/product-attributes.ts`.

**`product_url`** (міграція `20261222120000_packaged_product_url.sql`). Адреса сторінки товару в магазині чи виробника; CHECK `packaged_products_product_url_https` пропускає лише `https://` без пробілів, бо картка рендерить її як посилання. Картки, заповнені з вебсторінки, а не з етикетки, мають `raw_import_json ->> 'source'` і `'batch'`, тож їх видно й можна прибрати пакетом. Імпорт у наявну картку це поле не змінює.

Грамові нутрієнти мають однакову точність `numeric(6,3)`: 3 dp потрібні для `salt 0.001 g`. Округлення — `roundNutrientGrams` (3 dp) і `roundEnergy` (1 dp) у `packages/domain/src/nutrition.ts`, застосовані у фабриці `makePackagedProduct`.

## Таблиця `packaged_product_photos`

```sql
create table public.packaged_product_photos (
  id                  text primary key,
  packaged_product_id text not null references public.packaged_products(id) on delete cascade,
  storage_path        text not null unique,            -- шлях у bucket `packaging`
  kind                text not null default 'other',   -- front|back|nutrition|ingredients|barcode|source_pdf|other
  content_type        text,
  byte_size           integer,
  sort_order          integer not null default 0,
  note                text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
```

Каскад прибирає рядки, але **не** обʼєкти в Storage — той самий orphan-blob борг, що й для чеків. Мутація видалення прибирає їх best-effort.

## Звʼязок із `products`

```sql
alter table public.products
  add column packaged_product_id text references public.packaged_products(id) on delete set null,
  add column packaging_not_applicable boolean not null default false;
```

`packaged_product_id` — це і є мапінг «як цей товар називається в чеку магазину X». Окремої junction-таблиці немає: `products` уже задає одну надруковану ідентичність на магазин своїми партіальними унікальними індексами.

`on delete set null` навмисно: видалення картки розлінковує магазинні рядки, і вони повертаються в чергу на фотографування.

`packaging_not_applicable` виключає вагові овочі, хліб із прилавка, послуги та Pfand — без нього черга назавжди забита шумом. Колонка `packaging_not_applicable_reason` (ADR-0034) каже, яке правило поставило позначку (`service`, `non_food`, `bag`, `weighed`; `NULL` — позначено вручну). Прив’язка картки (`packaged_product_id` не `NULL`) сама знімає позначку й причину: тригер `trg_products_card_clears_packaging_na`. Pfand і рядки, що були лише від’ємними (повернення тари, купон), виключаються ще й автоматично view `v_packaging_queue_products` (нижче, ADR-0031).

`items` **не** має власного FK на `packaged_products`: пакований товар це ідентичність SKU, а не рішення на момент покупки. Обґрунтування й готовий backfill — в ADR-0027.

## Група карток: одна назва, кілька смаків

Міграція `20261231100000_product_card_options.sql` ([ADR-0041](decisions/0041-product-card-options.md)).

```sql
create table public.product_card_options (       -- якими картками може бути товар
  id                   bigint generated always as identity primary key,
  product_id           text not null references public.products(id) on delete cascade,
  packaged_product_id  text not null references public.packaged_products(id) on delete cascade,
  agent_batch          text,                     -- пакет агента, за ним працює скасування
  created_at           timestamptz not null default now(),
  unique (product_id, packaged_product_id)
);

create table public.item_card_choices (          -- чим була покупка, поштучно
  item_id              text not null references public.items(id) on delete cascade,
  packaged_product_id  text not null references public.packaged_products(id) on delete cascade,
  qty                  numeric(10, 3) not null check (qty > 0),
  created_at           timestamptz not null default now(),
  primary key (item_id, packaged_product_id)
);
```

RLS allowlist; `authenticated` має `select, insert, delete`.

- **`v_item_card_shares`** (`security_invoker`): `item_id, receipt_id, product_id,
packaged_product_id, qty, source`. Єдине джерело для будь-якого підрахунку поживності. Лише рядки з
  `total_orig > 0`; кількості рядка дають `items.qty`. `source`: `chosen` (вибрано), `linked` (власна
  картка товару: єдина або «зазвичай цей»), `average` (порівну між картками групи). `NULL` у поживності
  картки це «невідомо», не нуль. Вибір, якого вже немає серед варіантів товару, ігнорується.
- **`set_item_card_choices(p_item_id, p_choices)`** замінює вибір: `[{card_id, qty}]`, лише варіанти
  товару, разом не більше `items.qty`; `[]` робить покупку знову невідомою.
- **`group_agent_cards(p_product_id, p_card_ids, p_batch, p_dry_run)`** лише для `service_role`.
- Показ «на 100 г/мл» рахує
  [`packages/domain/src/card-shares.ts`](../packages/domain/src/card-shares.ts).
- Товар із групою не входить у `v_packaging_link_targets`, тобто в жодну чергу; тригер
  `trg_product_card_options_close_photo_request` закриває відкрите прохання про фото.

## Функції черги фотографування

Усі `language sql stable security invoker set search_path = ''` (view — `security_invoker = on`), тож RLS викликача лишається в силі. Міграції `20260912072151_packaging_queue_functions.sql` і `20261027090000_packaging_queue_deposits_and_recency.sql`:

- `is_deposit_product(p_category, p_name)` — `immutable`: `true`, якщо категорія `Pfand` або ім’я містить `pfand`/`leergut` (без урахування регістру).
- view `v_packaging_link_targets` (`20261030120000`) — рядки, до яких ще можна прив’язати картку: `packaged_product_id is null`, немає групи карток (ADR-0041), не `is_deposit_product`, і не «лише від’ємні позиції» (є `items.total_orig < 0` і немає `> 0`); колонка `packaging_not_applicable` показує позначку «Без упаковки». Рядок без позицій і рядок із нульовою сумою лишаються.
- view `v_packaging_queue_products` — єдине визначення «рядок потребує картки»: `v_packaging_link_targets` без позначених рядків (`packaging_not_applicable = false`).
- `search_packaging_candidates(p_query, p_categories, p_stores, p_date_from, p_date_to, p_limit, p_offset, p_last_purchased_since, p_include_not_applicable)` — рядки view без картки; з `p_include_not_applicable = true` (за замовчуванням `false`) і позначені «Без упаковки» (це потрібно перегляду імпорту картки, щоб прив’язати картку з цінника до вже позначеного, наприклад вагового, рядка), **найновіша остання покупка зверху** (кластер одного товару впорядковано за найновішою покупкою групи, рядки без покупок — в кінці). `p_last_purchased_since` залишає лише рядки з останньою покупкою не раніше цієї дати; `group_purchases_count` для підказки «купувався і в інших магазинах» рахується до цього відсікання. Повертає `receipt_labels` (дослівні `items.raw_product_name`) і `group_key` = `normalize_product_search(brand || ' ' || name)`, щоб той самий товар із двох магазинів утворював одну задачу сфотографувати. `group_purchases_count` — покупки всього кластера, `other_store_purchases_count` (ADR-0034, `20261027120600`) — лише покупки в **інших канонічних магазинах** (`canonical_store_name(store)`); підказка «купувався і в інших магазинах» показується тільки коли це число більше нуля. Обидві цифри рахуються до відсікання вікном. Пошук через `strpos`, не `LIKE`.
- `packaging_queue_summary(p_query, p_last_purchased_since)` — `total_count` (усі збіги) і `recent_count` (останні покупки не раніше дати; усі, якщо дата `null`) для того самого набору, що й список. Значок на головній показує `recent_count`.
- `packaged_product_store_labels(p_packaged_product_id)` — усі назви цієї картки по магазинах із кількістю покупок і останньою ціною.

## Storage bucket `packaging`

Приватний, `file_size_limit` 20 MB, `allowed_mime_types` `image/jpeg|png|webp` + `application/pdf`. Чотири політики на `storage.objects`, гейт той самий `public.is_allowed_user()`. Схема шляху (забезпечує клієнт): `{email}/{packaged_product_id}/{ulid}.{ext}`.

PDF дозволено навмисно: вихідний PDF, згодований зовнішньому AI, архівується рядком `kind = 'source_pdf'`.

---

## Доступ агента (`agent-api`)

Міграція `20261229110000_agent_api.sql` ([ADR-0037](decisions/0037-agent-door.md), інструкція: [agent.md](agent.md)). Пише лише Edge Function `agent-api` через RPC ролі `service_role`.

- **`agent_access_tokens`** — токени агента: `owner_email`, `label`, `token_hash` (SHA-256; клієнтам колонка не видана, тому `select` має перелічувати колонки), `token_hint`, `last_used_at`, `revoked_at`. Бачить тільки власник, активних не більше трьох.
- **`agent_runs`** — запуски: `started_at`, `heartbeat_at`, `finished_at`, `trigger`, `summary`. Активний запуск один; без сигналу 30 хвилин він вважається перерваним (`agent_run_active()`). Читають усі allowlisted користувачі.
- **`product_lookup_log`** — де шукали картку товару: `source` (хост), `query`, `outcome` (`found`, `not_found`, `ambiguous`, `blocked`, `error`, `not_needed` — картка не потрібна, `undone`), `url`, `note`. Браузеру недоступна.
- **`photo_requests`** — прохання сфотографувати: `product_id`, `reason`, `requested_shots text[]`, `status` (`open`, `done`, `dismissed`). Одне відкрите прохання на товар, до п’яти на канонічний магазин. Тригер на `products` закриває його, коли товар отримує картку або «Без упаковки»; помилка тригера не зриває зміну товару. Відхилене прохання вдруге не створюється.
- **`agent_card_changes`** — журнал змін карток агентом: `action`, `source` (`web`, `label`), `batch`, `snapshot` картки після зміни і `links` — прив’язані товари з позначкою «Без упаковки» та причиною, які вони мали до цього. За ним працює скасування групи; `links_undone_at` не дає повторному скасуванню зняти нову прив’язку. Браузеру недоступна.
- **`agent_photo_uploads`** — об’єкти Storage, які завантажив або зараз завантажує агент (`storage_path`, `byte_size`). Рядок з’являється до завантаження, під блокуванням, тому сума тримає межу 300 МБ; тригер на `packaged_product_photos` прибирає його разом із фото. Браузеру недоступна.
- **`agent_daily_usage`** — лічильники денних лімітів (доба UTC); самі ліміти задає `agent_daily_limit(p_kind)`.

RPC для браузера (allowlist): `create_agent_token(p_id, p_label)` повертає токен один раз, `revoke_agent_token(p_id)` (лише власник), `dismiss_photo_request(p_id)`.

Що лишилося зробити: `agent_products_todo()` дає товарам без картки стан `lookup` (ще не шукали), `photo` (шукали без успіху, прохання немає), `photo_later` (те саме, але магазин уже має п’ять прохань) або `null` (залагоджено). `agent_work_summary()` за ним перелічує чеки останнього тижня з такими товарами, хто б їх не зберіг. `agent_import_file_open(file)` визначає, які файли імпорту відкриті агенту; `submit_agent_receipt_json` приймає ті самі.

Головні RPC для `service_role`: `start_agent_run` / `finish_agent_run`, `agent_submit_receipt` / `agent_reject_receipt` (ліміт + RPC прийому чеків), `agent_products_without_card`, `save_agent_card` (створює картку або заповнює лише порожні поля, `p_dry_run`), `reserve_agent_photo_upload` / `release_agent_photo_upload`, `attach_agent_card_photo`, `group_agent_cards` (група варіантів, ADR-0041), `undo_agent_card_batch` (типово лише показує), `request_product_photos`. Помилки мають SQLSTATE `PT4xx`, який PostgREST перетворює на HTTP-статус.

---

## Таблиця `categories`

Один рядок = одна категорія. Read-only через RLS — mutate тільки через Studio SQL editor.

```sql
create table public.categories (
  name        text primary key,
  group_name  text not null,
  name_en     text,
  name_de     text,
  aliases     text[] not null default '{}'
);
```

| #   | Колонка      | Тип       | Приклад            |
| --- | ------------ | --------- | ------------------ |
| 1   | `name`       | text (PK) | `Молочка`          |
| 2   | `group_name` | text      | `Продукти`         |
| 3   | `name_en`    | text      | `Dairy`            |
| 4   | `name_de`    | text      | `Milchprodukte`    |
| 5   | `aliases`    | text[]    | `{dairy products}` |

> Чому `group_name` а не `group`: `group` — reserved word у SQL. Renamed для simplicity.

**Початковий seed (20 категорій):**

| Group     | Categories                                                    |
| --------- | ------------------------------------------------------------- |
| Продукти  | Молочка, М'ясо/риба, Овочі/фрукти, Бакалія, Солодке, Алкоголь |
| Побут     | Хімія/гігієна, Аптека, Одяг, Електроніка                      |
| Житло     | Оренда житла, Комуналка                                       |
| Транспорт | Авто, Транспорт                                               |
| Розваги   | Кафе/ресторани, Розваги                                       |
| Сервіси   | Курси/освіта, Підписки, Послуги                               |
| Інше      | Інше                                                          |

Розширюється через додавання рядків (див. [extending.md](extending.md) "Додати категорію").

> **Корисно для німецьких чеків:** додати категорію `name='Pfand'`, `group_name='Побут'` (або `'Інше'`) — Gemini промпт автоматично присвоюватиме її depositним рядкам ("Pfand", "Leergut Entl.allg.", "Leergut Einw.allg."). Без цієї категорії `category_suggestion` буде `null` і user мусить вибирати вручну на review-екрані.

---

## Таблиця `app_users`

Email-allowlist gating для всіх RLS policies.

```sql
create table public.app_users (
  email text primary key,
  household_side text check (household_side in ('his', 'hers'))
);
```

| Колонка          | Тип       | Приклад           | Навіщо                                                                      |
| ---------------- | --------- | ----------------- | --------------------------------------------------------------------------- |
| `email`          | text (PK) | `you@example.com` | allowlist                                                                   |
| `household_side` | text NULL | `his`             | хто цей запис у `items.consumed_by`; не більше одного на сторону (ADR-0040) |

**Правила:**

- Mutate тільки через Studio SQL editor:
  ```sql
  insert into public.app_users (email) values ('user@example.com');
  delete from public.app_users where email = 'user@example.com';
  ```
- RLS policy `self_read_app_users` дозволяє користувачу читати ТІЛЬКИ свій рядок (для allowlist-перевірки у frontend через `useAllowlistCheck`).
- Без `app_users`-row — `is_allowed_user()` повертає `false` → RLS блокує все.

---

## Таблиця `pending_parses`

Персистентна **черга невдалих парсингів**. Один рядок = одне фото чеку, яке AI не зміг розпізнати і яке чекає повторної спроби. Окрема таблиця (а не прапорець на `receipts`), бо впалий парсинг не має ні `total_orig`, ні `items`, ні курсу — це засмітило б `receipts` і stats-в'юхи. Наявність рядка = «чекає»; колонки `status` немає.

Міграція: [`supabase/migrations/20260604000001_add_pending_parses.sql`](../supabase/migrations/20260604000001_add_pending_parses.sql).

```sql
create table public.pending_parses (
  id                text primary key,            -- ULID
  photo_path        text not null,               -- Storage path, НЕ signed URL
  paid_by           text not null check (paid_by like '%@%'),
  error_message     text,
  attempts          integer not null default 0,
  original_filename text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
```

| Колонка             | Тип         | Nullable       | Правила / Примітка                                                              |
| ------------------- | ----------- | -------------- | ------------------------------------------------------------------------------- |
| `id`                | text (ULID) | ні             | client-generated                                                                |
| `photo_path`        | text        | ні             | Storage path `{email}/{yyyy}/{mm}/{ulid}.{ext}` — re-sign on demand, **не** URL |
| `paid_by`           | text(email) | ні             | хто оплатив — зафіксовано при завантаженні (per-photo), `like '%@%'`            |
| `error_message`     | text        | так            | serialized `ErrorDetail` останньої спроби (для показу на `/pending`)            |
| `attempts`          | integer     | ні (default 0) | скільки разів парсинг падав                                                     |
| `original_filename` | text        | так            | для відображення у списку                                                       |
| `created_at`        | timestamptz | ні             | default `now()`                                                                 |
| `updated_at`        | timestamptz | ні             | trigger `set_updated_at()`                                                      |

**RLS:** `enable row level security` + одна policy `allowlist_all_pending_parses` (full read+write для allowlisted users, gated через `is_allowed_user()`). Індекс `idx_pending_parses_created_at` (created_at desc).

**Lifecycle фото (важливо — щоб не плодити orphan-blob-и):**

- Парсинг впав і вичерпано retry → фото заливається в Storage (раніше воно ніколи не заливалось на впалих) + створюється рядок із `photo_path` і `paid_by`. Логіка у [`useCreatePendingParseMutation`](../web/src/features/pending-parses/api/use-create-pending-parse-mutation.ts), тригер — у [`use-batch-parser.ts`](../web/src/features/photo/batch/use-batch-parser.ts) (auto-persist коли `attempts >= MAX_RETRY_ATTEMPTS`).
- Re-parse + збереження чеку → receipt **переюзовує те саме фото** (re-sign наявного `photo_path`, без повторної заливки — [`useSavePendingReceiptMutation`](../web/src/features/photo/api/use-save-pending-receipt-mutation.ts)); рядок `pending_parses` видаляється, blob лишається за чеком.
- Re-parse знову впав → `attempts++` (`useIncrementPendingAttemptsMutation`), рядок і фото лишаються.
- «Відкинути» на `/pending` → видаляється і рядок, і blob.

Entry-point — окремий роут [`/pending`](../web/src/routes/pending.tsx) + лічильник на головній. Re-parse переюзовує наявну `BatchReviewCarousel` з передзаповненим `paid_by`.

---

## Таблиця `statement_transactions`

Персистентні **орфанні транзакції з виписки** — рядки банківської виписки, які при звірці (`/reconcile`) не співпали з жодним чеком (`reason: 'no-candidate'`). Зберігаються, щоб: (а) пережити перезавантаження; (б) автоматично зматчитись, коли пізніше введуть відповідний чек; (в) користувач міг створити з них чек-«заглушку» без деталей. **Тільки орфани** — співпалі рядки (toFix/alreadyCorrect) діють напряму на `receipts` і не персистяться; повернення/`receipt-taken` лишаються інформаційними.

Міграції: [`supabase/migrations/20260606000001_add_statement_source.sql`](../supabase/migrations/20260606000001_add_statement_source.sql) (додає `'statement'` у enum `receipt_source`) + [`supabase/migrations/20260606000002_statement_transactions.sql`](../supabase/migrations/20260606000002_statement_transactions.sql).

```sql
create table public.statement_transactions (
  id          text primary key,            -- ULID
  date        date not null,
  time        time,
  amount_orig numeric(12, 2) not null,     -- завжди додатна (abs суми списання)
  currency    text not null check (currency ~ '^[A-Z]{3}$'),
  merchant    text,
  raw         text,
  paid_by     text not null check (paid_by like '%@%'),
  status      text not null default 'unmatched'
              check (status in ('unmatched', 'receipt_created', 'dismissed')),
  receipt_id  text references public.receipts(id) on delete set null,
  suggested_category text,                 -- AI's category guess at import
  dedup_key   text not null,               -- date|amount|currency|label|occurrence
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
```

| Колонка              | Тип           | Nullable     | Правила / Примітка                                                                                             |
| -------------------- | ------------- | ------------ | -------------------------------------------------------------------------------------------------------------- |
| `id`                 | text (ULID)   | ні           | client-generated                                                                                               |
| `date`               | date          | ні           | дата проведення (YYYY-MM-DD)                                                                                   |
| `time`               | time          | так          | HH:MM:SS, якщо виписка показує час транзакції                                                                  |
| `amount_orig`        | numeric(12,2) | ні           | завжди **додатна** — повернення не зберігаються                                                                |
| `currency`           | text          | ні           | ISO 4217                                                                                                       |
| `merchant`           | text          | так          | очищена назва продавця (для показу + м'якого збігу за магазином)                                               |
| `raw`                | text          | так          | оригінальний рядок опису з виписки                                                                             |
| `paid_by`            | text(email)   | ні           | власник картки, обраний при імпорті                                                                            |
| `status`             | text          | ні (default) | `unmatched` → `receipt_created` (створено/зв'язано чек) або `dismissed` (ігноруємо)                            |
| `receipt_id`         | text (FK)     | так          | заповнюється при resolve; FK → `receipts(id)` ON DELETE SET NULL                                               |
| `suggested_category` | text          | так          | категорія, яку LLM запропонував для merchant при імпорті; fallback для заглушки, коли в історії збігу ще немає |
| `dedup_key`          | text          | ні           | `date\|amount\|currency\|label\|occurrence` — **unique**; повторний імпорт не дублює (див. нижче)              |
| `created_at`         | timestamptz   | ні           | default `now()`                                                                                                |
| `updated_at`         | timestamptz   | ні           | trigger `set_updated_at()`                                                                                     |

**RLS:** policy `allowlist_all_statement_transactions` (full read+write, gated `is_allowed_user()`). Unique index `uq_statement_txn_dedup` (dedup_key) + index `idx_statement_txn_status`.

**Дедуп vs справжні дублі (`occurrence`):** два однакові рядки в одному імпорті неможливо на рівні даних відрізнити — «справжній дубль» (покупка реально сталася двічі) vs «overlap скріншотів». Тому: (1) **промпт** інструктує AI чистити overlap — кожну транзакцію включати один раз, але справжні повтори лишати; (2) `occurrence` — порядковий номер серед однакових рядків у межах одного імпорту ([`dedupOccurrences`](../packages/domain/src/bank-statement.ts)). Справжні дублі → `occurrence` 0/1 → різні ключі → обидва зберігаються; повторний імпорт тієї ж виписки відтворює ті самі `occurrence` → ті самі ключі → upsert(`ignoreDuplicates`) дедупить. Без подвоєння на re-import.

**Чек-«заглушка» (`source='statement'`):** коли користувач створює чек з орфана (напр. McDonald's без фото), створюється `receipt` із `source='statement'` + **одна** позиція на повну суму (обрана категорія + `consumed_by`, `product_id = null`). Одна позиція потрібна, бо `v_stats_by_category` агрегує `items` — без неї витрата не потрапила б у розбивку по категоріях (хоч і була б у `v_stats_by_month/user/store`, які рахують з `receipts`). Окрема легка [`useCreateStubReceiptMutation`](../web/src/features/reconcile/api/use-create-stub-receipt-mutation.ts) (НЕ важкий save-flow) — **не** створює product і **не** пише `product_prices` снапшот, щоб не плодити псевдо-продукти з назвою магазину. Категорія в діалозі **передобирається** за пріоритетом: (1) з історії — [`useSuggestedCategory`](../web/src/features/reconcile/api/use-suggested-category.ts) шукає попередні чеки, чий `store` fuzzy-збігається з merchant/raw (той самий `storeNamesMatch`), і бере найчастішу `items.category` (напр. McDonald's → Кафе/ресторани); (2) якщо в історії збігу ще немає — `suggested_category`, яку LLM запропонував при імпорті (промпт отримує список наших категорій і повертає одну з них). Самонавчається; користувач може змінити. Після створення орфан resolve-иться (`receipt_id` + `status='receipt_created'`).

**Lifecycle:**

- Імпорт виписки → no-candidate рядки upsert-яться сюди (`onConflict: dedup_key, ignoreDuplicates`) — [`useSaveOrphansMutation`](../web/src/features/reconcile/api/use-save-orphans-mutation.ts).
- На `/reconcile` **недавні** орфани (≤2 міс.) повторно проганяються через `reconcileStatement` проти чеків того ж вікна; пропонується «Зв'язати» лише для чеків, доданих **після** орфана (`receipt.created_at > orphan.created_at` — старіші вже були перевірені при імпорті). За потреби flip `paid_by` ([`useResolveOrphanMutation`](../web/src/features/reconcile/api/use-resolve-orphan-mutation.ts)).
- «Створити чек» → stub-receipt + resolve. «Ігнорувати» → `status='dismissed'` ([`useDismissOrphanMutation`](../web/src/features/reconcile/api/use-dismiss-orphan-mutation.ts)).

---

## Таблиця `store_aliases`

Вивчені пари назв магазинів для звірки виписки: коли користувач **підтверджує** збіг, у якого назва з виписки НЕ fuzzy-збіглася з назвою магазину чека (`storeMatch: false`), пара запам'ятовується — наступні звірки трактують її як store match (рядок потрапляє в pre-checked групу «Магазин збігся»). Доповнення до token-based fuzzy ([`storeNamesMatch`](../packages/domain/src/store-match.ts)), а не заміна: alias — точний збіг нормалізованої пари.

Міграція: [`supabase/migrations/20260610000001_store_aliases.sql`](../supabase/migrations/20260610000001_store_aliases.sql).

```sql
create table public.store_aliases (
  id             text primary key,            -- ULID
  statement_name text not null,               -- нормалізована назва з виписки (merchant або raw)
  receipt_store  text not null,               -- нормалізована назва магазину чека
  created_at     timestamptz not null default now()
);
```

| Колонка          | Тип         | Nullable | Правила / Примітка                                                                                                                   |
| ---------------- | ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `id`             | text (ULID) | ні       | client-generated                                                                                                                     |
| `statement_name` | text        | ні       | **нормалізована** (`normalizeStoreName`) назва з виписки; на одне підтвердження пишеться до 2 рядків — окремо для `merchant` і `raw` |
| `receipt_store`  | text        | ні       | **нормалізована** назва магазину з чека                                                                                              |
| `created_at`     | timestamptz | ні       | default `now()`                                                                                                                      |

**RLS:** policy `allowlist_all_store_aliases` (full read+write, gated `is_allowed_user()`). Unique index `uq_store_aliases_pair (statement_name, receipt_store)` — повторне підтвердження тієї ж пари no-op (upsert `ignoreDuplicates`).

Обидві колонки зберігаються нормалізованими (нормалізація — у [`makeStoreAlias`](../packages/domain/src/factories.ts)), бо unique-індекс має дедупити "McDonald's" і "MCDONALDS". Матчинг читає таблицю як `Set` ключів `"statement_name|receipt_store"` ([`makeStoreAliasKey`](../packages/domain/src/store-match.ts)) і передає в `reconcileStatement` через `options.storeAliasKeys` — domain лишається vendor-free.

`receipt_store` тут — `normalizeStoreName(receipts.store)` на момент підтвердження. Міграція `20261027120300` (ADR-0033) переписує `receipts.store` на канонічні назви, але ці ключі **не чіпає**: пара, навчена за старим написанням (оператор франшизи, юридична форма), перестає збігатися, і звіряння виписок навчиться її один раз заново. Збіг за спільним словом назви від цього не страждає.

---

## Список покупок

Міграція `20261229130000_shopping_list.sql`, рішення в
[ADR-0039](decisions/0039-shopping-list.md). RLS на всіх таблицях за `is_allowed_user()`; `anon` не
має прав. Назви магазинів канонічні: тригери переписують їх через `register_store_name`.

### Таблиця `shopping_list_items`

| Колонка                                                  | Тип                           | Правила                                                                                                    |
| -------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `id`                                                     | text PK                       | ULID з браузера                                                                                            |
| `title`                                                  | text                          | 1..200, не порожня                                                                                         |
| `note`                                                   | text NULL                     | до 1000                                                                                                    |
| `quantity`, `unit`                                       | numeric(10,3), `product_unit` | > 0; одиниця лише разом із кількістю                                                                       |
| `status`                                                 | text                          | `needed` / `waiting` (чекає на знижку) / `bought` / `removed`                                              |
| `target_price`, `target_price_basis`                     | numeric(12,2), text           | EUR; за `package` / `kg` / `l` / `pcs`                                                                     |
| `preferred_store`                                        | text NULL                     | магазин саме для цієї позиції                                                                              |
| `product_family_id`, `packaged_product_id`, `product_id` | text NULL FK                  | щонайбільше один; `ON DELETE SET NULL`                                                                     |
| `added_by`                                               | text                          | email із JWT; політика `INSERT` не дає вписати чужий                                                       |
| `previous_status`                                        | text NULL                     | куди повертає скасування; обовʼязковий для `bought` / `removed`                                            |
| `bought_at`, `bought_source`, `bought_by`                |                               | заповнені лише для `bought`; джерело `manual` / `receipt`                                                  |
| `bought_receipt_id`                                      | text NULL FK                  | чек, що викреслив позицію; `ON DELETE SET NULL`                                                            |
| `dismissed_receipt_ids`                                  | text[]                        | чеки, які цю позицію більше не викреслять                                                                  |
| `reopened_at`                                            | timestamptz NULL              | коли востаннє повернули, зробили терміновою або привʼязали до іншого товару; покупки до цього не рахуються |

`authenticated` має `SELECT`, `INSERT`, `UPDATE`, але не `DELETE`: «прибрати» це статус.

### Таблиці вподобань, годин і порад

- `shopping_store_preferences`: `product_family_id` PK, `stores text[]` (1..10, перший вибір
  перший), `note`.
- `store_opening_hours`: PK `(store, weekday)`, ISO-день (1 = понеділок), `closed` або пара
  `opens_at` < `closes_at` (час на годиннику Europe/Berlin, `24:00` = північ). **Немає рядка =
  невідомо**, не «зачинено».
- `store_hours_exceptions`: одна дата; `store NULL` = усі магазини; унікальна пара `(store, date)`
  з `NULLS NOT DISTINCT`.
- `shopping_advice`: `body` до 4000, `items` масив `{ "text", "item_id"?, "store"? }`,
  `valid_until`. Пише лише `service_role`; зберігаються останні 30.

### View і RPC

| Обʼєкт                                                       | Хто викликає                    | Що робить                                                                               |
| ------------------------------------------------------------ | ------------------------------- | --------------------------------------------------------------------------------------- |
| `shopping_list_overview()` → jsonb                           | `authenticated`, `service_role` | уся сторінка: позиції з останніми цінами, вподобання, години, винятки, магазини, порада |
| `search_shopping_products(p_query, p_limit)`                 | `authenticated`, `service_role` | родини, картки й товари, які вже купували                                               |
| `update_shopping_item(p_id, p_changes, p_expected)`          | `authenticated`, `service_role` | зміна полів із порівнянням; конфлікт = `PT409`                                          |
| `apply_shopping_item_action(p_id, p_action, p_receipt_id)`   | `authenticated`, `service_role` | `buy` / `remove` / `restore` / `dismiss`, ідемпотентно                                  |
| `shopping_receipt_matches(p_receipt_ids)`                    | `authenticated`, `service_role` | які чеки могли закрити які позиції і чи це певно                                        |
| `cross_off_shopping_items(p_receipt_ids)`                    | тригери                         | викреслює певні збіги                                                                   |
| `save_shopping_advice(p_id, p_body, p_valid_until, p_items)` | `service_role`                  | зберігає пораду                                                                         |

`v_shopping_purchase_lines` це справжні покупки за справжньою ціною (без завдатків, повернень,
сторно й повністю знижених рядків); `v_shopping_list_targets` це те, з чим може збігтися відкрита
позиція. Обидві `security_invoker`.

Після перейменування магазину в реєстрі (рецепт у [deploy.md](deploy.md)) ці таблиці
переписуються на нову назву порожнім оновленням: `update public.store_opening_hours set store = store`
і так само `shopping_list_items.preferred_store`, `shopping_store_preferences.stores`,
`store_hours_exceptions.store`. Без цього день, змінений уже під новою назвою, ляже другим рядком.

Відкладені тригери `trg_receipts_cross_off_shopping`, `trg_items_cross_off_shopping` і
`trg_products_cross_off_shopping` спрацьовують при `COMMIT` і ніколи не валять запис. Міграція, що
оновлює ці колонки й далі робить `ALTER TABLE` тієї ж таблиці, потребує між ними
`SET CONSTRAINTS ALL IMMEDIATE`.

---

## Storage bucket `receipts`

Приватний bucket для фото чеків.

```sql
insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false);
```

**Path scheme:** `{user_email}/{yyyy}/{mm}/{ulid}.{ext}` — наприклад `you@example.com/2026/05/01HM4N.../jpg`.

**RLS policies на `storage.objects`** (де `bucket_id = 'receipts'`):

- SELECT, INSERT, UPDATE, DELETE — gated by `bucket_id = 'receipts' AND public.is_allowed_user()`.

**Доступ:**

- Read через signed URLs (TTL 1 година default). Re-sign on demand через `photoStorage.getSignedUrl(path)`.
- Public URLs не використовуються (bucket `public = false`).

---

## Сповіщення в Telegram і пробудження Claude

Міграція `20261229120000_notifications_and_agent_wakeup.sql`
([ADR-0038](decisions/0038-telegram-notifications-and-claude-wakeup.md)). Рядки створює сама база,
тому id тут `uuid` у вигляді тексту або `bigint identity`, а не ULID.

- **`telegram_recipients`.** Один рядок на користувача: `owner_email` (unique), `chat_id` (unique),
  `kinds text[]` (`photo_request`, `attention`, `advice`, `info`), `linked_at`, `unreachable_at`
  (бота заблоковано). Користувач читає лише свій рядок; колонку `chat_id` клієнтам не видано, тому
  `select` має перелічувати колонки.
- **`telegram_link_codes`.** SHA-256 одноразових кодів для `/start`, строк дії 15 хвилин.
- **`notifications`.** Повідомлення: `kind`, `title` (до 200), `body` (до 8000), `url` (лише шлях
  застосунку, наприклад `/settings`), `dedupe_key` (unique). Старші за 180 днів видаляються.
- **`notification_deliveries`.** Доставка одному отримувачу. `status`: `pending → sending → sent`,
  або `failed` чи `expired` (старша за добу). `claim_id` і `lease_until` не дають двом викликам
  надіслати одне повідомлення.
- **`agent_wakeup_requests`.** Причини, які чекають на запуск: `reason` (код у snake_case) і
  `dedupe_key`, унікальний серед тих, що чекають. Після успішного запуску рядки видаляються.
  Причину `still_waiting` ставить сама база для файлів, які лишилися після попереднього запуску
  (`requeue_agent_leftovers()`).
- **`agent_wakeups`.** Спроби запуску: `status` (`firing`, `started`, `unknown`, `failed`),
  `reasons` (`{"код": кількість}`), `may_have_started`, `session_url`, `http_status`. Читають усі
  користувачі з allowlist.
- **`agent_dispatch_state`.** Один рядок: стан секретів, паузи, `min_gap_minutes`, `daily_cap`,
  `app_url`. Сторінка налаштувань бачить його через `notification_overview()`.

RPC лише для `service_role`:

- `enqueue_notification(p_kind, p_title, p_body, p_url, p_dedupe_key)` повертає id або `null` для
  повторного ключа. Понад 60 на добу — помилка `Notification rate limit exceeded`.
- `request_agent_wakeup(p_reason, p_dedupe_key)`. Повтор ключа нічого не робить, поки такий самий
  запит ще чекає.
- Для `agent-dispatch`: `begin_agent_dispatch`, `record_telegram_bot`,
  `claim_notification_delivery`, `complete_notification_delivery`, `claim_agent_wakeup`,
  `complete_agent_wakeup`.
- Для `telegram-webhook`: `link_telegram_chat`, `stop_telegram_chat`, `resume_telegram_chat`.

RPC для браузера (з перевіркою allowlist): `create_telegram_link_code`, `unlink_telegram`,
`set_notification_kinds`, `send_test_notification`, `request_notification_status_check`,
`notification_overview`.

Тригери `trg_receipt_import_file_wake_agent_*`, `trg_packaging_inbox_file_wake_agent` і
відкладений `trg_receipt_wake_agent` створюють запити на запуск. Власні помилки вони перетворюють
на `WARNING`, тому не можуть зірвати збереження чека.

## Взаєморозрахунки (ADR-0040)

Борг не зберігається: він рахується з чеків і записаних повернень.

```sql
create table public.settlement_settings (
  id          boolean primary key default true check (id),  -- рівно один рядок
  start_date  date not null
);

create table public.settlement_payments (
  id          text primary key,
  date        date not null,
  paid_by     text not null check (paid_by like '%@%'),
  paid_to     text not null check (paid_to like '%@%'),
  amount_eur  numeric(12, 2) not null check (amount_eur > 0),
  note        text,
  created_at  timestamptz not null default now(),
  check (paid_by <> paid_to)
);
```

- `settlement_settings`: allowlisted читають, пише лише SQL editor. Без рядка враховуються всі чеки.
- `settlement_payments`: повернення готівкою; allowlisted читають і пишуть.
- RPC `settlement_breakdown(p_date_from date default null)` (`security invoker`) повертає
  `month, payer_side, kind, total_eur, his_share_eur, items_count`: `kind` це `shared` / `his` /
  `hers` / `custom`, `payer_side = null` означає платника без `household_side`. Її частка дорівнює
  `total_eur - his_share_eur`.
- Залишок із цих рядків рахує
  [`packages/domain/src/settlement.ts`](../packages/domain/src/settlement.ts).

---

## Харчування купленого (ADR-0042)

Міграція `20270101100000_nutrition_summary.sql`, таблиць не додає.

RPC `nutrition_summary(p_date_from date, p_date_to date, p_side text)` (`security invoker`, лише
`authenticated`) повертає jsonb `{totals, months, categories, cards}`. `p_side`: `his`, `hers` або
`null` (усе). Кожна група має витрати `eur`, поділені на `counted_eur`, `no_card_eur`,
`no_nutrition_eur` і `no_amount_eur`, та `nutrients`: `{total, known_eur}` на показник (ккал або
грами; `total` є `null`, коли показника не вказує ніщо). `cards` має лише пораховані картки з
купленою кількістю в г чи мл. Правила кількості описані в
[ADR-0042](decisions/0042-nutrition-of-purchases.md); форму перевіряє
[`packages/domain/src/nutrition-summary.ts`](../packages/domain/src/nutrition-summary.ts).

## Views: `v_stats_by_*`

4 read-only view-и для дашборду на `/stats`. Усі з `security_invoker = on` — RLS успадковується з базових таблиць.

```sql
create view public.v_stats_by_month with (security_invoker = on) as
select to_char(date, 'YYYY-MM') as month,
       sum(total_eur)::numeric(14,2) as total_eur,
       count(*)::int as receipts_count
from public.receipts
group by to_char(date, 'YYYY-MM')
order by to_char(date, 'YYYY-MM') desc;

create view public.v_stats_by_category with (security_invoker = on) as
select category,
       sum(total_eur)::numeric(14,2) as total_eur,
       count(*)::int as items_count
from public.items
group by category
order by sum(total_eur) desc;

create view public.v_stats_by_user with (security_invoker = on) as
select paid_by,
       sum(total_eur)::numeric(14,2) as total_eur,
       count(*)::int as receipts_count
from public.receipts
group by paid_by
order by sum(total_eur) desc;

create view public.v_stats_by_store with (security_invoker = on) as
select store,
       sum(total_eur)::numeric(14,2) as total_eur,
       count(*)::int as receipts_count
from public.receipts
group by store
order by sum(total_eur) desc;
```

| View                       | Колонки                                           | Sort              | Використання                   |
| -------------------------- | ------------------------------------------------- | ----------------- | ------------------------------ |
| `v_stats_by_month`         | `month` (YYYY-MM), `total_eur`, `receipts_count`  | desc              | `/stats` ByMonthChart, last 12 |
| `v_stats_by_category`      | `category`, `total_eur`, `items_count`            | desc by total_eur | `/stats` ByCategoryChart       |
| `v_stats_by_user`          | `paid_by`, `total_eur`, `receipts_count`          | desc by total_eur | `/stats` ByUserChart (pie)     |
| `v_stats_by_store`         | `store`, `total_eur`, `receipts_count`            | desc by total_eur | `/stats` ByStoreChart, top 10  |
| `v_stats_savings_by_month` | `month`, `savings_eur`, `discounted_items_count`  | month desc        | `/stats` SavingsByMonthChart   |
| `v_stats_waste_by_month`   | `month`, `wasted_value_eur`, `wasted_items_count` | month desc        | `/stats` WasteByMonthChart     |

**PostgREST quirk:** numeric columns повертаються JSON-ом як strings, не numbers. Хуки coerce'ять через `asNumber()` у [`web/src/features/stats/api/use-stats.ts`](../web/src/features/stats/api/use-stats.ts).

---

## In-memory типи (НЕ зберігаються у DB)

### `ParsedReceipt` / `ParsedItem`

Це **transit shape** між AI-парсером (Edge Function) і review UI. Жодне з цих полів не зберігається у DB напряму; UI відображає, користувач редагує, потім будуються справжні `Receipt`/`Item` через `makeReceipt`/`makeItem` factories.

Канонічна Zod-схема — у [`packages/domain/src/schemas.ts`](../packages/domain/src/schemas.ts):

**`ParsedReceipt`:**

| Поле         | Тип                 | Nullable | Примітка                      |
| ------------ | ------------------- | -------- | ----------------------------- |
| `store`      | string              | так      | best-effort merchant name     |
| `date`       | string `YYYY-MM-DD` | так      | `null` якщо AI не зчитав      |
| `currency`   | string ISO 4217     | ні       | default `'EUR'`               |
| `total_orig` | number              | так      | sanity check проти sum(items) |
| `items`      | `ParsedItem[]`      | ні       | може бути `[]`                |

**`ParsedItem`:**

| Поле                  | Тип     | Nullable | Примітка                                                                        |
| --------------------- | ------- | -------- | ------------------------------------------------------------------------------- |
| `product_name`        | string  | ні       | verbatim з чека (мова як у чеку)                                                |
| `qty`                 | number  | ні       | > 0                                                                             |
| `unit_price_orig`     | number  | ні       | у валюті чеку; може бути < 0                                                    |
| `category_suggestion` | string  | так      | one of `categories.name` або `null`                                             |
| `product_family_id`   | string  | так      | відомий taxonomy ID або `null`, якщо товар неясний чи відповідника немає        |
| `product_variant_id`  | string  | так      | варіант саме для указаного family; `null` дозволений                            |
| `brand`               | string  | так      | лише явно надрукована марка; магазин сам по собі не є маркою                    |
| `is_organic`          | boolean | так      | `true` за явним Bio/organic; `false` для впізнаного food без Bio; інакше `null` |
| `discount_orig`       | number  | так      | заповнюється UI-шаром після pair-grouping; AI завжди повертає `0`/`undefined`   |

**Validation flow:**

1. Gemini/Claude провайдери у Edge Function видають JSON через native schema enforcement (`responseJsonSchema` для Gemini, `tool_use input_schema` для Claude). Server-side Zod **не** запускається.
2. Client-side `edge-fn-parse-receipt.ts` валідує відповідь через `ParsedReceiptSchema.safeParse()` — single source of truth.
3. Edge Function передає provider лише дозволені taxonomy IDs і після відповіді
   відкидає невідомий family або variant з іншого family. Неоднозначність є
   нормальним результатом: поля лишаються `null` до ручного уточнення.
4. Якщо schema-mismatch — throw з `parse-receipt returned invalid shape: <details>`.

> **Edge Function vendoring.** `supabase/functions/parse-receipt/types.ts` містить ~25 LOC mirror цих типів. Deno не резолвить Vite-style workspace package; vendoring + client-side Zod валідація — pragmatic компроміс. Drift discipline: при зміні `ParsedReceiptSchema` у domain — синхронізуй вендоренний файл. Phase 7 lessons learned + ADR-0013.

Product matching до існуючих `products.id` — **не** робить AI; це UI-side логіка (поки що деференирована, у Phase 5+ можна додати fuzzy-match на review).

---

## Зведена діаграма зв'язків

```
                    ┌──────────────┐
                    │ app_users    │  ◄── allowlist (RLS gate)
                    └──────────────┘
                           │ is_allowed_user()
                           ▼
       ┌───────────────────────────────────────────┐
       │            All RLS policies               │
       └───────────────────────────────────────────┘
                ▲                ▲                ▲
                │                │                │
       ┌────────┴────┐   ┌──────┴──────┐   ┌─────┴───────┐
       │ receipts (1)│──<│ items (N)   │   │ categories  │
       └─────────────┘   └─────────────┘   └─────────────┘
                                │                  ▲
                                │                  │
                                │           (FK ON UPDATE CASCADE)
                                ▼
                         ┌─────────────┐
                         │ products    │
                         │  (0..1)     │
                         └─────────────┘
                              │ catalog classification (optional)
                              ▼
                 ┌───────────────────────┐
                 │ product_families (1)  │──< product_variants (N)
                 │ uk/en/de + aliases    │
                 └───────────────────────┘
                              ▲
                              │ purchase snapshot (optional)
                              │
                         items (N)

`products` і `items` можуть посилатися на family та його variant. Посилання в
item — історичний snapshot покупки, а не live join, що змінюється разом із
каталогом Product.

                         ┌─────────────────────────┐
                         │ storage.objects         │
                         │   bucket_id='receipts'  │
                         │   path: email/yyyy/mm/  │
                         │         {ulid}.jpg      │
                         └─────────────────────────┘

                         ┌─────────────────────────┐
                         │ v_stats_by_month        │
                         │ v_stats_by_category     │
                         │ v_stats_by_user         │
                         │ v_stats_by_store        │
                         │   (security_invoker)    │
                         └─────────────────────────┘

NBU API (live) ── викликається browser-side при INSERT/UPDATE UAH-Receipt → fx_rate_eur
Edge Function `parse-receipt` ── викликається browser-side через supabase-js `functions.invoke`
                                  з JWT user'а; перевіряє is_allowed_user() RPC
```

---

## Ще не у схемі (out of MVP)

Документуємо, щоб не забути обговорити при додаванні. **НЕ** реалізовуй без явної потреби:

- `spoilage` як окрема таблиця (поточно `wasted_qty` колонка) — додати лише при потребі багатоетапного списання.
- `product_prices` як матеріалізована view — додати лише при проблемах з продуктивністю аналітики.
- `errors` лог — для логування helper-помилок API/UI.
- Підтримка інших валют (USD, PLN, CHF, ...) — точкове розширення `nbuFxRateProvider` (або новий `ecbFxRateProvider`) при появі першого реального чеку у такій валюті. Див. [extending.md](extending.md) рецепт "Додати валюту".
- `photo_path` колонка на `receipts` — для re-signing photo URLs після TTL expire без regex-екстракції з `photo_url`.
- `audit_log` таблиця (хто/коли редагував рядок).
- `deleted_at` для soft-delete (тільки якщо знайдемо use-case).

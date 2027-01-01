# Architecture Decision Records (ADR)

Цей каталог містить **причини** для всіх нетривіальних архітектурних рішень. Один файл = одне рішення. Формат — **MADR 3.0 short** (Context / Considered Options / Decision Outcome / Consequences / Pros and Cons).

## Як читати

- ADR-и пронумеровано хронологічно (`0001`, `0002`, ...). Номери **ніколи не переномеровуємо**.
- Status: `accepted` (рішення в силі), `superseded` (замінено новішим — посилається на номер), `deprecated` (більше не актуальне).
- При зміні рішення — створюємо **новий** ADR, який supersedes попередній. Старий не видаляємо.

## Як додавати новий

1. Скопіюй найсвіжіший ADR як шаблон.
2. Назви файл `NNNN-kebab-case-title.md` (наступний вільний номер).
3. Заповни секції MADR.
4. Додай рядок в індекс нижче.
5. Якщо рішення замінює старе — постав старому `Status: superseded by NNNN` і посилання.

## Індекс

| # | Назва | Status | Тема |
|---|---|---|---|
| [0001](0001-google-sheets-as-storage.md) | Google Sheets як основне сховище | superseded by 0013 | Storage |
| [0002](0002-apps-script-runtime-and-clasp.md) | Google Apps Script як runtime, clasp + Git як toolchain | superseded by 0013 | Runtime |
| [0003](0003-gemini-with-provider-abstraction.md) | Gemini Flash для парсингу чеків + тонка AiClient-абстракція | accepted (revised) | AI |
| [0004](0004-multi-currency-eur-base.md) | Multi-currency з EUR як базою; зберігаємо оригінал + EUR + курс | accepted (revised) | Schema |
| [0005](0005-alpine-for-ui-no-build.md) | Alpine.js для реактивності UI; без build-pipeline | superseded by 0013 | UI |
| [0006](0006-separate-pages-per-mode.md) | Окремі HTML-сторінки на кожен режим (photo / manual / edit) | superseded by 0013 | UI |
| [0007](0007-products-as-optional-dimension.md) | Products як необов'язковий покажчик; селективний каталог | accepted | Schema |
| [0008](0008-prices-computed-from-items.md) | Reference prices обчислюються з історії Items; без окремої таблиці | accepted | Analytics |
| [0009](0009-notes-columns-and-wasted-qty.md) | Notes як прості колонки; spoilage як wasted_qty колонка | accepted | Schema |
| [0010](0010-web-app-access-mode.md) | Web app access: `ANYONE` (signed-in) + server-side allowlist | superseded by 0013 | Deploy |
| [0011](0011-claude-fallback.md) | Claude Sonnet 4.6 як автоматичний fallback для Gemini | superseded by 0020 | AI |
| [0012](0012-cancellation-discount-grouping.md) | Cancellation/discount pair grouping в UI; `Items.discount_orig` колонка | accepted | UI / Schema |
| [0013](0013-migrate-to-react-supabase.md) | Міграція з Apps Script + Sheets на React + Supabase + Cloudflare Pages | accepted | Migration |
| [0014](0014-cancellations-as-zero-rows.md) | Cancellation-пари як нульові UI-рядки | accepted | Domain |
| [0015](0015-pair-detector-multi-tuple-aggregation.md) | Multi-tuple pair detection та aggregation | accepted | Domain |
| [0016](0016-durable-background-receipt-imports.md) | Стійкий фоновий імпорт великої кількості документів | accepted | Import / Queue |
| [0017](0017-bulk-import-arithmetic-repair.md) | Детермінована арифметика та cross-provider repair у bulk-import | superseded by 0018 | Import / AI |
| [0018](0018-evidence-based-receipt-verification.md) | Доказове розпізнавання та незалежна перевірка чеків | superseded by 0019 | Import / AI / Observability |
| [0019](0019-staged-receipt-verification.md) | Поетапна незалежна перевірка чеків через чергу | superseded by 0020 | Import / AI / Queue |
| [0020](0020-two-model-receipt-verification.md) | Gemini 3.7 Flash і Sonnet 5 без третьої verification-моделі | superseded by 0021 | Import / AI / Queue |
| [0021](0021-physical-row-audit-for-repeated-items.md) | Окремий фізичний аудит повторюваних рядків чека | superseded by 0022 | Import / AI / Queue |
| [0022](0022-printed-article-count-repair.md) | Доказове відновлення повторів за надрукованою кількістю товарів | accepted | Import / AI / Domain |
| [0023](0023-compact-chunked-receipt-extraction.md) | Компактне поетапне розпізнавання довгих чеків | accepted | Import / AI / Queue / Domain |
| [0024](0024-manual-json-through-durable-import-queue.md) | Ручний JSON через стійку чергу імпорту | accepted | Import / Queue / Security / UI |
| [0025](0025-multilingual-product-taxonomy.md) | Багатомовна таксономія товарів із snapshot для покупки | accepted | Schema / Search / AI |
| [0026](0026-store-scoped-receipt-product-rules.md) | Правила товарів за точним текстом чека й магазином | accepted | Schema / Import / UI |
| [0027](0027-packaged-product-catalogue.md) | Каталог пакованих товарів із харчовою цінністю | accepted | Schema / Storage / UI |
| [0028](0028-packaging-pdf-evidence-import.md) | JSON із PDF-сторінками упаковок і підтвердженими прив’язками | accepted | Import / Storage / UI |
| [0029](0029-gmail-receipts-via-owner-apps-script.md) | Чеки з Gmail через Apps Script в акаунті власника | accepted | Import / Security / Queue |
| [0030](0030-packaged-product-review-notes.md) | Позначка «Потрібна перевірка» для карток упаковок | accepted | Schema / Import / UI |
| [0031](0031-packaging-queue-deposits-and-recency.md) | Черга «Без картки»: без Pfand, найновіші зверху, вікно 30 днів | accepted | Schema / Queue / UI |
| [0032](0032-receipt-from-packaging-pdf.md) | Чек зі сторінок PDF через імпорт чеків | accepted | Import / Queue / UI |
| [0033](0033-canonical-store-names-and-product-merge.md) | Канонічні назви магазинів і злиття дублікатів товарів | accepted | Schema / Import / Data |
| [0034](0034-bulk-no-packaging-and-other-store-hint.md) | «Без упаковки» масово за правилом і підказка про інші магазини | accepted | Schema / Queue / UI |
| [0035](0035-packaged-product-attributes.md) | Розділ «Інше» на картці упаковки: вільні пари «назва → значення» | accepted | Schema / Import / UI |
| [0036](0036-claude-reads-automatic-receipts.md) | Чеки з Gmail і Google Drive читає Claude, а не платний API | accepted | Import / Security / Queue / UI |
| [0037](0037-agent-door.md) | «Двері» для агента: Edge Function `agent-api`, CLI і скіли в репозиторії | accepted | Edge / Agent / Security |
| [0038](0038-telegram-notifications-and-claude-wakeup.md) | Сповіщення в Telegram і пробудження Claude | accepted | Schema / Edge Functions / UI |
| [0039](0039-shopping-list.md) | Спільний список покупок: викреслення за чеком, де купувати | accepted | Schema / Domain / UI |
| [0040](0040-household-settlement.md) | Хто кому винен: взаєморозрахунки за `consumed_by`, повернення готівкою | accepted | Schema / Domain / UI |
| [0041](0041-product-card-options.md) | Одна назва в чеку, кілька смаків: група карток, вибір на покупці, середнє | accepted | Schema / Domain / UI |
| [0042](0042-nutrition-of-purchases.md) | Харчування купленого: суми по картках і частка витрат без даних | accepted | Schema / Domain / UI |

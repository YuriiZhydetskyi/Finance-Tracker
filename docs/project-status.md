# Project Status

> Точка входу для нової сесії. Коротко: що є, що далі, на що дивитись першим. Оновлюється у кінці кожної фази.

## Харчування купленого (2027-01-01)

[ADR-0042](decisions/0042-nutrition-of-purchases.md).

- **Що це.** Сторінка `/nutrition`: калорії, білки, жири, вуглеводи, цукор і сіль купленого за період
  і на день, по місяцях, категоріях і товарах, «Разом / Він / Вона». Поруч частка витрат, яку
  пораховано, і чому не пораховано решту.
- **Порядок розгортання.** Міграція `20270101100000_nutrition_summary.sql`, потім фронтенд (так і
  робить `deploy.yml`). Після цього перегенерувати `database.types.ts`: зараз блок вписано вручну.
- **Не перевірено наживо.** Сторінку дивилися лише на вигаданих даних. Правила кількості звірено
  запитом на читання зі справжньою базою, самої функції там ще немає.
- **Що підніме повноту.** Порахувати можна приблизно третину витрат на продукти. Найбільше бракує:
  карток (овочі й фрукти майже всі без них); ваги яйця (10 шт без ваги штуки); молока, пива й
  морозива, де на картці «на 100 г», а нетто в літрах.

## Вибір смаку на покупці (2026-12-31)

[ADR-0041](decisions/0041-product-card-options.md).

- **Що це.** Товар може мати групу карток (смаки під однією назвою чека). На `/edit/$id` над формою
  вибирають, що саме куплено, поштучно; невибране рахується середнім або за «зазвичай цей».
- **Порядок розгортання.** Міграція `20261231100000_product_card_options.sql`, потім `agent-api`,
  потім фронтенд (так і робить `deploy.yml`). Після цього перегенерувати `database.types.ts`: зараз
  блоки вписано вручну.
- **Після розгортання треба заповнити групи**, без них нічого не видно: агент заводить картку на
  кожен смак і виконує `ft cards group`. Межі на добу: 150 карток і 200 прив’язок.
- **Не перевірено наживо.** Запити до справжнього Supabase і робота агента за новим правилом.
- **Відомі межі.** Додати картку до групи з застосунку не можна; підсумки поживності з’явилися пізніше
  (ADR-0042).

## Хто кому винен (2026-12-31)

[ADR-0040](decisions/0040-household-settlement.md).

- **Що це.** Сторінка `/settlement`: борг зараз, розбивка за місяць і за весь час, повернення
  готівкою (вводяться там само), список особистих покупок із переходом до чека.
- **Порядок розгортання.** Міграція `20261230120000_settlement.sql`, потім фронтенд (так і робить
  `deploy.yml`), потім один крок у базі: хто «Він», хто «Вона» і дата відліку
  ([deploy.md](deploy.md)). Після цього перегенерувати `database.types.ts`: зараз блоки вписано
  вручну.
- **Стан.** Розгорнуто 2026-12-31, сторони й дату відліку записано в базу. Вписані вручну типи
  звірено зі справжньою схемою: колонки й сигнатури збігаються.
- **Не перевірено наживо.** Сторінку дивилися лише на вигаданих даних; запити до справжнього
  Supabase з нею ще не робилися.
- **Відомі межі.** Дату відліку й сторони не можна змінити з застосунку; форма чека пропонує лише
  «Він», «Вона» і «Спільне», без довільних часток.

## Claude опрацьовує чеки, Telegram і список покупок (2026-12-29)

Гілка `claude/household-agent`, ADR [0036](decisions/0036-claude-reads-automatic-receipts.md),
[0037](decisions/0037-agent-door.md), [0038](decisions/0038-telegram-notifications-and-claude-wakeup.md),
[0039](decisions/0039-shopping-list.md).

- **Надходження.** Apps Script раз на 5 хвилин бере нове з Gmail і двох папок Drive. Чеки чекають у
  статусі `awaiting_agent` і не йдуть до платного API; наявні підключення після міграції теж
  переходять у цей режим. Інструкція: [gmail-import.md](gmail-import.md).
- **Двері для агента.** Функція `agent-api`, CLI `tools/agent/ft.mjs`, п’ять скілів у
  `.claude/skills`, блок «Доступ для Claude», список «Сфотографувати»: [agent.md](agent.md).
- **Пробудження і Telegram.** Функції `agent-dispatch` і `telegram-webhook`, сторінка `/settings`:
  [notifications.md](notifications.md).
- **Список покупок.** Сторінка `/shopping-list`; вподобання й години роботи вводять у ній самій.
- **Порядок розгортання.** Міграції `20261229100000`–`20261229130000`, потім функції, потім фронтенд
  (так і робить `deploy.yml`). Після цього перегенерувати `database.types.ts`: зараз блоки вписано
  вручну.
- **Не перевірено наживо.** Скрипт у справжньому Google-акаунті й тривалість порожнього запуску,
  `/fire` і Telegram, Network secret у хмарному середовищі, доступ до сторінок магазинів із хмари,
  швидкість `shopping_list_overview()` на справжніх даних.
- **Відомі межі.** Кількість у чеку не порівнюється з кількістю у списку; без мережі незбережені
  зміни списку живуть до закриття сторінки.

## Розділ «Інше» на картці упаковки (2026-10-30)

Гілка `claude/keen-booth-48ad08`, [ADR-0035](decisions/0035-packaged-product-attributes.md).

- **Що це.** Колонка `packaged_products.attributes jsonb` («назва → значення», до 30 пар) для
  фактів з етикетки без власної колонки: сорт і калібр яблук, клас, походження, виробник, умови
  зберігання, сертифікації. Імпорт приймає необов’язкове поле `attributes` (до 15 пар; відсутнє,
  `null` і `{}` — нічого).
- **Імпорт.** Запит для ШІ описує поле й перелік звичних назв; перегляд імпорту показує пари перед
  збереженням. У наявну картку додаються лише **нові назви**, значення, що вже є, ніколи не
  перезаписуються (їх могла виправити людина). Понад 30 пар зупиняє збереження, нічого не змінивши.
- **Картка.** Блок «Інше» під «Товар»: змінити, видалити, додати пункт; стара колонка `notes`, яку
  досі ніхто не показував, виводиться там лише для читання як «Примітка». Пошук в каталозі
  знаходить картку й за значенням «Інше».
- **Що ще не зроблено:**
  - міграція `20261030110000_packaged_product_attributes.sql` **не застосована** до production
    (її застосовує CI після схвалення `production`). **Бекенд розгортається до фронтенду**: новий
    фронтенд читає колонку `attributes`, без неї каталог впаде;
  - `database.types.ts` оновлено вручну (колонка й `is_valid_packaged_product_attributes`), після
    `db push` його треба перегенерувати `supabase gen types typescript --linked`;
  - 49 наявних карток отримають `{}`; пари для них з’являться або вручну в картці, або повторним
    імпортом того самого PDF (він додасть нові назви до наявної картки);
  - візуальної перевірки в браузері не було (лише компонентні тести jsdom та PGlite для SQL);
  - гілка `claude/loose-produce-queue-rule` теж чіпає `database.types.ts`, `data-model.md` і
    `project-status.md`: при зливанні очікуються тривіальні конфлікти.

## Канонічні назви магазинів, злиття дублікатів, «Без упаковки» масово (2026-10-27)

Гілка `claude/canonical-stores-merge-73501e`, **стоїть на гілці
`worktree-packaged-queue-pfand-window-receipt`** (її міграція `20261027090000` має бути розгорнута
першою), [ADR-0033](decisions/0033-canonical-store-names-and-product-merge.md) і
[ADR-0034](decisions/0034-bulk-no-packaging-and-other-store-hint.md).

- **Причина.** `products.store` / `receipts.store` порівнюються побайтно в унікальних індексах,
  пошуках імпортерів і перевірці дубліката чека, тож `ALDI SÜD` і `Aldi Süd`, `Netto` і
  `Netto Marken-Discount`, оператори REWE дають двійників у черзі, розбиту статистику й невпізнані
  дублі чеків.
- **Назви.** Реєстр `store_name_registry` (перше написання перемагає) + шаблони мереж
  `store_name_patterns` (дані), `canonical_store_name` (читає) / `register_store_name` (пише).
  Запис двошаровий: фіналайзери імпорту канонізують `p_receipt` першими (`canonicalize_receipt_json`),
  BEFORE-тригери на `products` і `receipts` — страховка для решти; браузер питає
  `canonical_store_name` перед розв’язанням товарів і в пошуку дубліката. `receipts.store_printed`
  зберігає введене написання.
- **Злиття.** `merge_products` (сухий прогін за замовчуванням, журнал, `unmerge_product`) і правило
  `merge_duplicate_products`: рівень 1 (код) і рівень 2 (назва без коду). Пари з розбіжною карткою,
  сімейством/варіантом чи категорією пропускаються й лишаються власнику. Рівень 3 не чіпали.
- **«Без упаковки».** `apply_packaging_exclusion_rule` ставить позначку за правилом (послуги,
  не-їжа, пакети, вагові) з причиною в `packaging_not_applicable_reason`; вкладка «Без упаковки» на
  `/packaged-products` повертає рядки в чергу по одному або всі, позначені правилом.
- **Підказка черги.** «Купувався і в інших магазинах» тепер спрацьовує за
  `other_store_purchases_count` (інші **канонічні** магазини), а не за будь-яким двійником кластера.

**Розгортання (порядок).** CI (`deploy-backend`) застосовує всі нові міграції одним `db push`; паузи між
схемою й міграцією даних нема, тож перегляд робимо **до** merge.

1. `20261027090000_packaging_queue_deposits_and_recency.sql` (з гілки-основи, якщо ще не застосована);
2. `20261027120000_store_name_registry.sql` — реєстр, шаблони, функції, `receipts.store_printed`;
3. `20261027120100_packaging_not_applicable_reason.sql` — колонка причини, `CHECK`, тригер;
4. `20261027120200_merge_products.sql` — журнал, `merge_products`, `unmerge_product`,
   `merge_duplicate_products`;
5. `20261027120300_canonicalize_stores_and_merge_duplicates.sql` — **змінює дані**: злиття рівнів
   1–2, `products.store`, `receipts.store`, ключі правил;
6. `20261027120400_canonical_store_write_path.sql` — тригери й канонізація фіналайзерів;
7. `20261027120500_packaging_exclusion_rule.sql` — **змінює дані**: ставить «Без упаковки»;
8. `20261027120600_packaging_queue_other_store_hint.sql` — нова колонка черги;
9. фронтенд, потім `supabase gen types typescript --linked` (типи оновлено вручну).

**Pre-flight (до merge)** — повний набір запитів у [deploy.md](deploy.md#перед-деплоєм-канонічних-назв-і-злиття-adr-0033).
Коротко: зняти `pg_dump` `products`, `items`, `product_prices`, `product_match_rules`, `receipts`;
порахувати правила й знімки цін на рядках, які буде злито (у дампі для аналізу цих таблиць не було);
перевірити `lower('ALDI SÜD') = lower('Aldi Süd')`; перевірити зіткнення `merchant_order_id`;
прогнати всі міграції у Studio чи `psql` між `begin;` і `rollback;`.

**Що перевірити в NOTICE:**

- `MERGED` — кожна пара (рівень, ключ ідентичності, скільки покупок перенесено);
- `SKIPPED` — пари з конфліктом, **їх вирішує власник** (`merge_products(keep, drop, false, '{"prefer": …}')`);
- `STAYS` — товар, чек чи правило, що лишились на старому написанні через зіткнення;
- підсумок `canonical stores:` (кількості до/після; `items`, `product_prices`, `receipts` незмінні) і
  `packaging exclusion:` (скільки рядків за якою причиною, `FLAGGED` перелічує кожен).

**Рішення, які лишаються власнику (не прийняті в цій гілці):**

- ~~як поводитись із лежачими овочами й фруктами цілою кількістю~~ — вирішено 2026-10-30: ціла кількість це фасування, див. нижче;
- пари з розбіжними картками чи категорією, якщо правило такі пропустило (розбіжне сімейство/варіант — вирішено, див. нижче);
- злиття рівня 3 (схожі назви, перекодований артикул) — потребує таблиці псевдонімів кодів;
- чи лишати `Aldi` без уточнення як `ALDI SÜD` та `Netto` як канонічну назву мережі Netto.

**Вирішено власником 2026-10-28, виконано після деплою 2026-10-30:**

- пари з однаковим кодом і назвою, але різним сімейством/варіантом, — той самий товар, їх зливаємо.
  Яке сімейство лишити, обирається для кожної пари:
  `merge_products(keep, drop, false, '{"taxonomy": "keep"}')` або `"drop"`, перед цим сухий прогін
  `merge_products(keep, drop)`. Ідентифікатори пар:
  `select * from public.merge_duplicate_products(true) where status = 'skipped_conflict'`. Знімки таксономії покупок не змінюються.
  **Виконано** для трьох пар ALDI SÜD (коди 187165, 188682 — `sandwich_bread`, 203644 — `cured_ham`/`serrano`),
  `product_merge_log` 33–35; залишок `merge_duplicate_products(true)` — 0, товарів 1008;
- чек, імпортований двічі під двома написаннями мережі, — видалити той, у якому менше даних (старіший,
  без PDF і часу: `01KRRH23W8NJ1HTSBP6G63KT6M`; у пізнішого `01M1F0B3VT03DKNKF997N4ZE84` є PDF і час).
  Видалення чека каскадно прибирає його покупки й знімки цін, товари лишаються. Видаляє власник у застосунку.

## Розсипні овочі й фрукти (2026-10-30)

Рішення власника: розсипний овоч у чеку це кількість, помножена на некруглу (вагове: правило `weighed`,
м'ясо й риба виняток); ціла кількість або без множення означає фасування і лишається в черзі. Фото
цінника збираємо, але не вимагаємо (корисне воно повною назвою). Окремого правила «розсипне» немає.
Щоб картку з цінника можна було привʼязати до вже позначеного вагового рядка, перегляд імпорту тепер бачить
і позначені рядки, а привʼязка картки сама знімає позначку: міграція
`20261030120000_flagged_packaging_rows_linkable.sql`, ADR-0034 «Доповнення». `OuG Beutel` тепер `bag`.
**Не перевірено** в браузері: перегляд імпорту з позначеним рядком (перевірено лише SQL-тестами й юніт-тестом хука).

**Не перевірено:** вкладку «Без упаковки» й підказку в браузері; поведінку `RAISE NOTICE` у Studio
(якщо не видно — `psql`); живі дані `product_prices` і `product_match_rules`. SQL-тести виконують
весь деплой на синтетичному наборі (PGlite), а не на production.

## Черга «Без картки» і чек із PDF (2026-10-27)

Гілка `worktree-packaged-queue-pfand-window-receipt`, [ADR-0031](decisions/0031-packaging-queue-deposits-and-recency.md)
і [ADR-0032](decisions/0032-receipt-from-packaging-pdf.md).

- **Pfand у черзі.** Рядки Pfand (за категорією чи за іменем `pfand`/`leergut`) і рядки, що були
  лише від’ємними (повернення, купон), більше не показуються й не рахуються. Виправлено в БД
  (view `v_packaging_queue_products`), тож список, його підрахунок і значок на головній узгоджені.
- **Порядок і вікно.** Черга впорядкована за датою останньої покупки (найновіші зверху);
  за замовчуванням видно лише останні 30 днів, над списком — скільки приховано, кнопки
  «Показати всі» / «Лише останні 30 днів» (`?all=true`). Пошук іде по всіх рядках і вікно ігнорує.
  Підказка «купувався і в інших магазинах» лишилась.
- **Чек із PDF.** Якщо в JSON є `receipt_pages`, їх можна додати чеком: сторінки вирізаються
  (`pdf-lib` 1.17.1) у власний PDF і ставляться в новий батч `/imports`, платник — на екрані
  перегляду (за замовчуванням користувач, що увійшов). Позначка увімкнена за замовчуванням.
  Попередження про вже наявний чек (дата + магазин + сума з необов’язкового `receipt` у JSON) не
  блокує. Якщо чек не вдалось поставити в чергу чи вирізати, картки все одно зберігаються, а
  помилка видна в діалозі з повтором.
- **Підказки `receipt_matches`** лишаються підказками. Картка показує блок «Підказки з імпорту» з
  посиланням на пошук у черзі; нічого не прив’язується автоматично.
- **Що ще не зроблено:**
  - міграція `20261027090000_packaging_queue_deposits_and_recency.sql` **не застосована** до
    production. Розгортати **міграцію перед фронтендом**: новий фронтенд викликає
    `packaging_queue_summary`, якої без міграції немає;
  - `database.types.ts` оновлено вручну (view, `is_deposit_product`, `packaging_queue_summary`,
    новий параметр), після `db push` його треба перегенерувати;
  - візуальної перевірки в браузері не було; не перевірено на справжньому PDF зі сканів телефона,
    реальне завантаження в Storage й обробка воркером;
  - підказки `receipt_matches` для **повторно використаної** картки не зберігаються (її
    `raw_import_json` не перезаписується), їх видно лише на екрані перегляду.

## Позначка «Потрібна перевірка» для карток упаковок (2026-10-26)

Гілка `claude/packaged-product-review-notes-07ce86`, [ADR-0030](decisions/0030-packaged-product-review-notes.md).

- **Що це.** Необов’язкове поле `review_notes` (до 10 рядків, 1..300 символів) у JSON-імпорті
  товару зберігається в новій колонці `packaged_products.review_notes text[]`. Картка лишається
  придатною, але в каталозі має плашку «Потрібна перевірка», а на сторінці картки — блок із
  причинами, де кожну можна позначити перевіреною, змінити або додати свою.
- **Каталог.** Прапорець «Лише потрібна перевірка (N)» (`?review=true`) разом із текстовим
  пошуком. Перегляд імпорту показує примітки перед збереженням; кнопка «Скопіювати запит»
  описує поле для ШІ.
- **Повторне використання картки.** Нові примітки об’єднуються з наявними без дублікатів, назва
  й харчові дані не перезаписуються (ADR-0028). Понад 50 приміток зупиняє збереження з поясненням.
- **Що ще не зроблено:**
  - міграція `20261026190000_packaged_product_review_notes.sql` **не застосована** до
    production: потрібен `supabase db push`;
  - `database.types.ts` оновлено вручну (колонка й `is_valid_review_notes`), після `db push` його
    треба перегенерувати `supabase gen types typescript --linked`;
  - до `db push` новий код читає неіснуючу колонку `review_notes`, тож каталог упаде: не
    деплоїти фронтенд раніше за міграцію;
  - візуальної перевірки в браузері не було (лише компонентні тести jsdom).

## Автоімпорт з Gmail (2026-10-26)

Гілка `feat/gmail-receipt-import`, [ADR-0029](decisions/0029-gmail-receipts-via-owner-apps-script.md),
інструкція [gmail-import.md](gmail-import.md).

- **Як працює.** Apps Script у Google-акаунті власника надсилає листи мітки в нову Edge
  Function `ingest-email-receipts`. Кожен PDF або текст листа стає файлом стійкого
  імпорту. Воркер і провайдери читають `text/plain`.
- **Захист.** Ingest-токен зберігається лише як SHA-256. Пропускаються листи від доменів
  поза списком власника і без DMARC/DKIM pass. Ліміт: 30 листів на добу.
- **Що ще не зроблено:**
  - міграція і деплой функцій не застосовані до production;
  - `database.types.ts` оновлено вручну за міграцією, після `db push` його треба
    перегенерувати;
  - CSP у `web/public/_headers` працює в режимі report-only (див. [deploy.md](deploy.md)).

## Порядок у React-шарі (2026-10-26)

Гілка `chore/react-ui`.

- **Модальні вікна.** Один хук `useModalDialog(open)` (`web/src/shared/hooks/`) замість
  дубльованого `showModal()`/`close()` ефекту; `PurchaseCorrectionDialog` викликає його з
  `true`. `ManualJsonImportDialog` і `DeleteConfirmDialog` ще на старому ефекті.
- **Графіки статистики.** `aria-label` і текст-запасник у `<canvas>`; статичні `options`
  винесено в константи, тож react-chartjs-2 більше не викликає `chart.update()` на кожен
  рендер.
- **Заголовки сторінок.** `<PageTitle>` (`shared/ui`) рендерить `<title>` React 19 для кожного
  роуту; статичний `index.html` лишається запасним.
- **Налаштування статистики.** `stats-preferences.ts` став підписним стором
  (`useSyncExternalStore`, подія `storage` між вкладками, пам'ять на випадок заблокованого
  сховища). Роут і обидва пікери читають один знімок, ефектів «знизу вгору» й `onChange`
  більше немає (це замінило `useEffectEvent` у `StatsPeriodPicker`).
- **Інше.** `z.number().finite()` і `z.string().url()` замінено на zod 4; `preconnect` до
  Supabase в `index.html`; `require-trusted-types-for 'script'` у Report-Only CSP;
  `@tanstack/eslint-plugin-query` і `-router` у `web/eslint.config.js`.

## Рефакторинг 2026-09

Гілка `refactor/2026-09`, план —
[refactoring-plan-2026-09.md](refactoring-plan-2026-09.md). Виконані кроки:

- **6.1 / 6.4 / 6.7 / 6.8** — retry у `query-client.ts` тепер розпізнає auth-помилки
  PostgREST (`isAuthError`), прибрано дублі стилів, один Supabase-клієнт на запит у
  `parse-receipt/config.ts`, уніфіковано ключ запиту `useStatsByStore`.
- **Крок 4** — pathless layout `web/src/routes/_authed.tsx` монтує
  `<RequireAuth>` один раз замість обгортки в кожному роуті.
- **Крок 2** — спільний код Edge Functions у `supabase/functions/_shared/`
  (`receipt-ai/` + згенерована копія `domain/`), `receipt-evidence.ts` у
  `packages/domain`, скрипт `scripts/sync-edge-domain.mjs`.
- **Крок 3** — воркер `process-receipt-imports` розрізано на модулі з
  інʼєкцією залежностей (`job-processor`, `attempts`, `job-context`,
  `job-failure`, `constants` тощо).
- **6.2 / 6.3** — спільний хук `useDebouncedUrlDraft` для фільтрів `/recent`
  і `/waste`; `StatsPeriodPicker` без `eslint-disable` (виклик на mount
  лишився через `useEffectEvent`, бо на нього спираються тести; у 2026-10 замінено
  на `useSyncExternalStore`).
- **6.5** — класифікаційні колонки в схемах мають `default(null)`, тож фабрики
  повертають звичайні `Item`/`Product`/`PackagedProduct` без widening.
- **6.9** — видалено архівний `legacy/apps-script/`.
- **Крок 1** — атомарне збереження чека: `useSaveReceiptMutation` і
  `useUpdateReceiptMutation` пишуть чек, позиції, нові/оновлені products і
  знімки цін одним викликом RPC `save_receipt_bundle` в одній транзакції
  (контракт — [data-model.md](data-model.md), «RPC `save_receipt_bundle`»).
- **6.6** — тригер `apply_product_match_rule()` шукає правило одним запитом
  замість двох.
- **Крок 5** — CI (`pr-checks.yml`, `deploy.yml`) запускає `deno check` для
  обох функцій, `deno lint supabase/functions` і `npm run check:edge-domain`;
  `CLAUDE.md` звірено з кодом.

### Deploy (2026-09-23) — завершено

`refactor/2026-09` (PR #77) і виправлення деплою `fix/deploy-without-link`
(PR #80) змерджено в `main`. Обидві міграції застосовано до linked Supabase,
обидві Edge Functions задеплоєно, фронтенд оновлено на Cloudflare Pages.

Перший запуск `deploy-backend` падав на `supabase link`: CLI 2.98.2 читає
розкриті API-ключі проєкту (включно з `service_role`), а токен CI мав лише
project-scoped права без «API Key Secrets». Виправлення — прибрати `link` і
підключати `db push` напряму через session pooler
(`SUPABASE_POOLER_HOST` у [deploy.yml](../.github/workflows/deploy.yml)) з
паролем БД; `functions deploy` і так не потребував `link`. Токену CI тепер
досить одного права — **Edge Functions: Read-write**.

`database.types.ts` регенеровано з linked-проєкту; тимчасовий тип-каст
`TODO(types)` у `receipt-bundle.ts` прибрано — виклик
`supabase.rpc('save_receipt_bundle', ...)` типізується напряму згенерованим
`Database['public']['Functions']`. Усі гейти (lint, typecheck, 894 тести,
3 SQL-скрипти на PGlite, `check:edge-domain`) зелені після цього.

Лишається опційно: токен CI було згенеровано з ширшими правами (Database,
Migrations, Connection Pooling, Organizations, Project Settings, API Keys),
ніж зрештою знадобилось після виправлення. Можна перевипустити його лише з
Edge Functions: Read-write і оновити секрет `SUPABASE_ACCESS_TOKEN` — не
терміново, поточний токен працює й спливає сам за розкладом.

---

**JSON + PDF упаковок (локальні зміни 2026-09-13):** імпорт приймає номери
сторінок для кожного товару, показує JPEG і вимагає підтвердження відповідностей
із назвами в чеках. Порядок масиву більше не визначає прив’язку. Наявні картки
повторно використовуються за точною ідентичністю; фото зі сторінок додаються
окремо від даних картки. Черга «Без картки» не стверджує, що всі товари мають фото.
Контракт, ліміти, повтор після помилки та обмеження дат —
[ADR-0028](decisions/0028-packaging-pdf-evidence-import.md).
Нових міграцій немає. Ці зміни ще не задеплоєні.

**Пакований товар (2026-09-12):** новий store-agnostic каталог реальних товарів
із харчовою цінністю, штрихкодом, складом і фото упаковки. Міграції
`20260912072149_packaged_products.sql`, `20260912072150_packaging_photos_bucket.sql`
та `20260912072151_packaging_queue_functions.sql` застосовано до linked Supabase.
Рішення — [ADR-0027](decisions/0027-packaged-product-catalogue.md).

Мапінг «як цей товар називається в чеку Aldi/Rewe/…» реалізовано як nullable FK
`products.packaged_product_id`, а не окремою junction-таблицею: `products` уже
задає одну надруковану ідентичність на магазин своїми партіальними унікальними
індексами. Наслідок, заради якого це й обрано: тригер `apply_product_match_rule()`
уже проставляє `items.product_id` на вставці, тож щойно магазинний рядок
привʼязано, кожен майбутній чек цього магазину успадковує картку без коду.

Штрихкод nullable і не є ключем — наявні товари дозаповнюються поступово.
Контрольна цифра GTIN лишається дорадчою (вагові внутрішньомагазинні коди
легітимно не проходять mod-10). Значення харчової цінності ніколи не
перераховуються з колонки «на порцію»: `nutrition_basis` фіксує, з якої саме
надрукованої колонки їх узято.

Початкове внесення даних — вставка JSON від зовнішнього AI на `/packaged-products`. Контракт
`PackagedProductImportSchema` навмисно спільний із майбутньою Edge Function
(`import_source = 'edge-function'`), тож автопарсинг фото не потребуватиме нової
схеми. Черга «Без картки» (раніше «Сфотографувати») групує той самий товар із різних магазинів в
одну задачу; `products.packaging_not_applicable` прибирає з неї вагові товари та послуги. Порядок
спершу був за частотою купівлі, з 2026-10-27 — за датою останньої покупки (ADR-0031).
`node scripts/test-packaged-products-sql.mjs` перевіряє constraints, RLS,
ранжування черги та розлінкування при видаленні картки на PGlite.

Аналітика БЖВ свідомо поза цією ітерацією: вона потребує окремого рішення про
snapshot нутрієнтів на рядок покупки.

**Таксономія товарів (2026-09-08):** schema migration
`20260907202419_multilingual_product_taxonomy.sql` відновлено локально з точним
версійним номером, який уже є в історії linked Supabase. Вона додає багатомовні
family/variant довідники, catalog attributes `brand`/`is_organic`, purchase
snapshot на `items` і RPC пошуку списань. Деталі рішення —
[ADR-0025](decisions/0025-multilingual-product-taxonomy.md).

Migration `20260908083827_product_taxonomy_historical_backfill.sql` застосовано
до linked Supabase 2026-09-08. Після зупиненого першого запуску її
recovery-версія зафіксувала fresh snapshot: 622 Product і 1 112 Item, що
належать 591 approved класифікації. Вона оновила лише ці ID, перевіривши весь
очікуваний стан до запису. Це вузький виняток із правила незмінності migration:
попередній SQL не ввійшов у remote history і його транзакція повністю
відкотилася.

Після застосування підтверджено 278 families, 406 variants, 622 класифіковані
Products і 1 112 класифіковані Items. Кількість чеків і позицій, їхні кількості
та суми не змінилися. `node scripts/product-taxonomy/verify-historical-backfill.mjs`
перевіряє frozen scope статично; `node scripts/product-taxonomy/test-backfill-rollback.mjs`
перевіряє migration, intentional drift і неправильний variant лише в
rollback-транзакціях. 42 позиції для ручного рішення та 19 виключених службових
рядків не входять до frozen scope.

**Уточнення щодо статистики (2026-09-07):** `/stats` має вибір усього часу,
останніх 3 місяців (типово), місяця, тижня та власного включного діапазону дат
чека. Категорії й магазини вибираються чекбоксами з діями «Вибрати всі» / «Зняти
всі». Усі графіки, знижки й списання використовують спільні фільтри. Період,
власні дати та вибір зберігаються в `localStorage` поточного браузера й
відновлюються до першого запиту. «Вибрати всі» включає також майбутні нові
категорії/магазини; порожній вибір означає нічого не враховувати. Якщо браузер
блокує збереження, вибір працює протягом поточного відкриття сторінки.
Поточні запити використовують RPC `stats_*` з міграції
`20260907132451_stats_period_filters.sql`; згадки нижче й у старих архітектурних
схемах про запити до `v_stats_*` описують попередню реалізацію. Ця локальна
доробка не підтверджує стан production.

Деталізація статистики: група (наприклад, «Продукти») → категорія
(«Овочі/фрукти») → розподіл за сімействами («Помідори», «Огірки»). Групу можна
відкрити з таблиці, категорію — з таблиці або натисканням на стовпчик графіка.
Вибраний рівень зберігається в URL (`group`, `category`); період і фільтри
зберігаються під час переходів та повернення назад. Деталі показують підсумок,
динаміку по місяцях, усі магазини та сімейства із сумами й частками витрат.
Частки рахуються від загальної суми поточного рівня у EUR із поверненнями;
за нульового або від’ємного підсумку відсотки не показуються. Позиції без
сімейства включені як «Без визначеного сімейства».
Деталі читають наявні `items`, `receipts` і `product_families` сторінками за
`items.id` у контексті поточного користувача; нова міграція не потрібна.
Для сімейств потрібна міграція `20260907202419_multilingual_product_taxonomy.sql`
та заповнена класифікація позицій. Historical backfill застосовано; окремий
Cloudflare deployment не був частиною цього release.

**Останнє оновлення:** 2026-08-31 (реалізовано окремий `/imports` для до 200 фото/PDF: resumable upload, PGMQ/Cron worker, автоматичне збереження валідних чеків і persisted exception queue. Production deployment ще потребує застосування міграції, deploy worker-функції та Vault secrets; live поведінка не верифікована. Деталі — ADR-0016.)

**Попереднє:** 2026-06-04 (Failed-parse queue — нова таблиця `pending_parses` + роут `/pending`. `paid_by` обирається per-photo при завантаженні (`PhotoUploadAssign`); коли AI-парсинг падає і вичерпано retry, фото + payer + помилка зберігаються в чергу; на `/pending` чек можна розпарсити заново, не вводячи payer. Фото переюзовується при re-parse, без дублікатів у Storage. Деталі — [data-model.md](data-model.md) «Таблиця pending_parses».)

**Production URL:** https://<your-app>.pages.dev (stable production alias; `<hash>.<your-app>.pages.dev` — preview-deployment URLs з кожного pushed коміту)

---

## TL;DR

- **Старий стек (Apps Script + Sheets + Alpine.js)** видалено з репо у вересні 2026 після завершення 90-денного вікна відкату (останній коміт, що його містить: `875bb9b`).
- **Новий стек:** React 19 + Vite 8 + Tailwind 4 + TanStack Query 5 + TanStack Router + Supabase (Postgres + Auth + Storage + Edge Functions) + Cloudflare Pages. $0/місяць.
- **Архітектура:** Ports & Adapters lite — vendor-coupled код тільки у `web/src/shared/lib/<area>/` адаптерах і `supabase/functions/_shared/receipt-ai/providers/` (спільні для обох Edge Functions). Domain-логіка — окремий vendor-free TS пакет `packages/domain/` (порт `Domain.js`).
- **Стан:** live на Cloudflare Pages (`<your-app>.pages.dev`), CI/CD через GitHub Actions (`pr-checks.yml` на PR, `deploy.yml` на push у `main`; обидва включають Deno-перевірки Edge Functions). Сторінки: `/photo`, `/imports` (фоновий імпорт до 200 файлів), `/pending`, `/manual`, `/recent`, `/edit/$id`, `/stats`, `/waste`, `/reconcile`, `/packaged-products`. Дві Edge Functions: `parse-receipt` (синхронний OCR) і `process-receipt-imports` (PGMQ + pg_cron воркер). Міграції та функції деплояться вручну (`npx supabase db push`, `npx supabase functions deploy`).
- **Наступне:** опційна ротація токена CI на мінімальні права (Edge Functions: Read-write), розділ «Deploy (2026-09-23)» у «Рефакторинг 2026-09» вище. Сам деплой (рефакторинг, обидві міграції, обидві функції, фронтенд, регенерація типів) завершено.

Повний план з SOLID/GRASP/DRY обґрунтуванням, версіями і фазами — `~/.claude/plans/modular-swinging-blossom.md` (на машині розробника).

**Operational runbook:** [deploy.md](deploy.md) — як деплоїти, додавати env vars, ротувати ключі, troubleshooting. Цей файл (project-status.md) — про "що зроблено і де ми зараз"; deploy.md — про "як підтримувати працююче".

**Інші актуальні docs під новий стек** (всі переписані у Phase 10): [architecture.md](architecture.md) — layers + 5 потоків даних + ports; [data-model.md](data-model.md) — Postgres DDL + RLS + views; [extending.md](extending.md) — 10 рецептів; [setup.md](setup.md) — bootstrap нової машини; [decisions/](decisions/) — 28 ADR.

---

## Стек (актуальні версії, October 2026)

### Frontend (`web/`)

| Пакет                                                  | Версія                  | Роль                                                           |
| ------------------------------------------------------ | ----------------------- | -------------------------------------------------------------- |
| react / react-dom                                      | 19.3.1                  | UI                                                             |
| vite                                                   | 8.3.5                   | dev server + build (Rolldown bundler)                          |
| @tailwindcss/vite + tailwindcss                        | 4.3.3                   | CSS-first без `tailwind.config.js`                             |
| @tanstack/react-query                                  | 5.105.0                 | server state                                                   |
| @tanstack/react-router                                 | 1.170.46                | type-safe routing, file-based                                  |
| @tanstack/router-plugin / -cli                         | 1.168.x / 1.167.x       | route generation                                               |
| @supabase/supabase-js                                  | 2.118.0                 | Auth + DB + Storage клієнт                                     |
| zod                                                    | 4.6.7                   | runtime validation + TS types                                  |
| react-hook-form + @hookform/resolvers                  | 7.91.0 / 6.0.0          | форми                                                          |
| chart.js + react-chartjs-2                             | 4.6.1 / 5.3.1           | дашборди (Phase 9)                                             |
| typescript                                             | 6.0.3                   | strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes |
| vitest + @testing-library/react + jsdom                | 5.0.5 / 16.3.3 / 30.1.3 | тести                                                          |
| eslint + typescript-eslint + react/react-hooks plugins | 10.13.0 / 8.72.0 / ...  | lint                                                           |
| prettier + lint-staged + husky                         | 3.9.10 / 17.6.0 / 9.1.7 | format + pre-commit                                            |

ESLint 10 з обгорткою `fixupPluginRules` (`@eslint/compat`) для `eslint-plugin-react@7.37.5`, який ще не заявляє підтримку ESLint 10. Коли плагін оновиться — прибрати обгортку та `overrides` у кореневому `package.json`.

### Backend / платформа

| Сервіс           | Налаштування                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Supabase project | `<your-project-ref>` (eu-west-2 за замовчуванням; перевірити у Settings → Infrastructure)                                            |
| Supabase CLI     | 2.98.x як devDep, для `db push` / `gen types` / `functions deploy`                                                                   |
| AI               | Gemini 3.8 Flash primary + Claude Sonnet 5.5 fallback (ADR-0020, ADR-0003 changelog)                                                 |
| FX               | NBU live rates для UAH — клієнт-сайд (CORS-open public API) — Phase 5                                                                |
| Hosting          | Cloudflare Pages: `<your-app>.pages.dev`. Edge Function `parse-receipt` задеплоєно у Supabase. CI/CD: `.github/workflows/deploy.yml` |

---

## Структура репо

```
finance-tracker/
├── docs/                       ← ADR-и + цей файл
├── web/                        ← React + Vite + Tailwind app
│   ├── src/
│   │   ├── routes/             ← TanStack Router file-based (__root, index, manual, recent, edit.$id, photo, stats, auth.callback)
│   │   ├── features/           ← vertical slices (auth, receipts, categories, products, photo, stats)
│   │   │   ├── auth/{api,components,guards,index.ts}
│   │   │   ├── receipts/{api,components,hooks,schemas,utils,index.ts}
│   │   │   ├── categories/{api,index.ts}
│   │   │   ├── products/{api,index.ts}
│   │   │   ├── photo/{api,components,utils,index.ts}
│   │   │   └── stats/{api,components,index.ts}
│   │   ├── shared/
│   │   │   ├── lib/            ← порти + адаптери (auth/, fx-rate/, parse-receipt/, photo-storage/, supabase-client, dependencies, query-client, env)
│   │   │   ├── ui/             ← design system (Button, Input, cn)
│   │   │   ├── utils/          ← format-money, format-date
│   │   │   └── types/          ← згенеровані Supabase types
│   │   ├── styles/tailwind.css ← @import "tailwindcss";
│   │   ├── main.tsx            ← QueryClientProvider + RouterProvider
│   │   └── router.ts
│   ├── .env.example            ← committed, шаблон
│   ├── .env.local              ← gitignored, реальні URL+anon-key
│   ├── eslint.config.js        ← flat, з no-restricted-imports для supabase-client
│   ├── tsconfig.{json,app,node} ← project references
│   └── vite.config.ts          ← + tanstackRouter() + tailwindcss() + react()
├── packages/domain/            ← @finance-tracker/domain workspace (vendor-free)
│   ├── src/                    ← {money,ulid,time,consumed-by,schemas,factories,pair-detector}.ts + tests
│   ├── eslint.config.js        ← блокує imports react/supabase/vite
│   └── tsconfig.json
├── supabase/
│   ├── config.toml             ← supabase init defaults; edge_runtime deno_version=2
│   ├── migrations/
│   │   ├── 20260507000001_initial_schema.sql
│   │   ├── 20260507000002_storage_bucket.sql ← Phase 8: бакет `receipts` + RLS
│   │   └── 20260507000003_stats_views.sql    ← Phase 9: 4 v_stats_* views (security_invoker)
│   ├── seed.sql                ← 20 категорій
│   ├── functions/parse-receipt/ ← Phase 7: AI OCR Edge Function (Deno)
│   │   ├── index.ts            ← Deno entry (3 рядки)
│   │   ├── handler.ts          ← portable (Request) => Response
│   │   ├── config.ts           ← Deno-only: env + Supabase client + isAllowed
│   │   ├── types.ts            ← ParsedReceipt mirror (vendored ~25 LOC)
│   │   ├── providers/{ai-provider,gemini-provider,anthropic-provider}.ts
│   │   ├── prompts/receipt-prompt.ts ← buildPrompt + buildSchema (verbatim port)
│   │   ├── deno.json           ← imports map: @supabase/supabase-js → npm:
│   │   └── README.md           ← deploy, auth model, drift discipline
│   └── README.md               ← інструкції local + remote
├── package.json                ← npm workspaces root, scripts
├── tsconfig.base.json          ← shared compiler options
└── .husky/pre-commit           ← lint-staged
```

---

## Що зроблено (Phases 0–9)

### ✅ Phase 0 — Archive (2026-05-07)

- Перенесено `src/`, `tests/`, `.clasp.json`, `eslint.config.mjs`, `package*.json`, `tsconfig.json` у `legacy/apps-script/` через `git mv` (історія збережена як `R` rename). Папку видалено у вересні 2026 (останній коміт, що її містить: `875bb9b`).
- Старий `node_modules` видалено з кореня.
- Legacy досі білдиться: `npm --prefix legacy/apps-script run lint && typecheck && test` → 164/164 зелені.
- Створено `legacy/apps-script/README.md` з інструкцією, як reactivate.

### ✅ Phase 1 — Scaffold (2026-05-07)

- Корінь: `package.json` з `"workspaces": ["web", "packages/*"]`, root scripts (`dev`, `build`, `lint`, `typecheck`, `test`, `format`).
- `tsconfig.base.json` з strict + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` + `verbatimModuleSyntax`.
- `web/`: Vite 8 + React 19 + Tailwind 4 + TS strict.
- `packages/domain/`: workspace package, source-as-package (`main: ./src/index.ts`), без build step.
- Prettier + lint-staged + husky pre-commit.
- ESLint flat config з port discipline (`no-restricted-imports` блокує `supabase-client` за межами адаптерів і `features/**/api/**`).
- **Verified:** `npm run lint`, `typecheck`, `test`, `build` зелені; `npm run dev` стартує за 343ms.

### ✅ Phase 2 — Domain port (2026-05-07)

- Перенесено `legacy/apps-script/src/Domain.js` → `packages/domain/src/{money,ulid,time,consumed-by,schemas,factories,pair-detector}.ts`.
- Zod schemas заміняють імперативні validate-функції; `z.infer` дає TS-типи: `Receipt`, `Item`, `Product`, `ParsedReceipt`, `ParsedItem`, `ReceiptInput`, `ItemInput`, `ProductInput`.
- Cross-field invariants (`wasted_qty <= qty`, `discount_orig <= unit_price_orig` коли positive) через `superRefine`.
- Factories (`makeReceipt`, `makeItem`, `makeProduct`) — єдине sanctioned API для створення entities. Patch helpers (`applyReceiptPatch`, `applyItemPatch`).
- Pair detector (ADR-0012) — повний порт `pairDetector.html`.
- **Tests:** 69 (port усіх 33 Domain unit + 16 pair-detector + додаткові).
- **Verified:** workspace-import з `web/` (`import { ulid } from '@finance-tracker/domain'`) працює end-to-end через Vite resolution.

### ✅ Phase 3 — Supabase schema (2026-05-07)

- `supabase/migrations/20260507000001_initial_schema.sql`:
  - 4 таблиці (`categories`, `products`, `receipts`, `items`) з ULID-text PK, `numeric(12,2)` гроші, `numeric(10,3)` qty, `numeric(14,6)` fx_rate.
  - Enums `receipt_source`, `product_unit`.
  - FK + `on delete cascade` (items → receipts), `on delete set null` (items → products).
  - Indexes: `receipts(date desc)`, `receipts(paid_by, date desc)`, `items(receipt_id)`, `items(category)`, `items(product_id)`.
  - Triggers `set_updated_at()` на 3 таблицях.
  - **RLS allowlist** через `public.app_users` + `public.is_allowed_user()` helper. Policies для `receipts/items/products` — повний доступ allowlisted users; `categories` — read-only; `app_users` — self-read.
- `supabase/seed.sql` — 20 категорій з [`docs/data-model.md`](data-model.md).
- **Applied to remote project** `<your-project-ref>` через `npx supabase db push`.
- `web/src/shared/types/database.types.ts` згенеровано з `npx supabase gen types typescript --linked` (UTF-8, no-BOM).
- `web/src/shared/lib/env.ts` — Zod-validated reader для `import.meta.env.VITE_SUPABASE_*`.
- `web/src/shared/lib/supabase-client.ts` — typed Supabase client singleton (приватний; ESLint блокує імпорт за межами адаптерів).
- **Verified:** REST `GET /rest/v1/categories` з anon key → `200 []` (RLS блокує не-allowlisted user як очікується).

### ✅ Phase 4 — Auth shell (2026-05-07)

- TanStack Router file-based роути: `__root.tsx` (header + outlet), `index.tsx` (`/` через `<RequireAuth>`), `auth.callback.tsx` (magic link landing).
- `web/src/router.ts` — router instance + module augmentation для type safety.
- `web/src/main.tsx` — `<QueryClientProvider>` + `<RouterProvider>`.
- `web/src/shared/lib/query-client.ts` — QueryClient з staleTime 60s, retry-skip на 401/403.
- **Auth port** (плану §0.3): `auth.types.ts` (`IAuthService`), `supabase-auth-service.ts` (адаптер), `auth/index.ts` (export `authService`). Swap до Clerk = одна змінена строка.
- `web/src/shared/lib/dependencies.ts` — barrel для всіх портів.
- Hooks: `useCurrentUser` (subscribed на `onAuthStateChange`), `useSignInMutation` (magic link), `useSignOutMutation`, `useAllowlistCheck` (читає `app_users` per RLS).
- `<SignInForm>` — react-hook-form + zod email validator + success state.
- `<Header>` — email + "Вийти".
- `<RequireAuth>` guard — 4 стани: loading / unauth / unauth-but-not-allowlisted / authed-and-allowlisted.
- Design primitives: `<Button>` (primary/secondary/ghost/danger), `<Input>`, `cn()` (clsx + tailwind-merge).
- **Tests:** 4 web (cn helper) + 69 domain = 73 зелені. Build 285ms (248KB main + 380KB auth chunk gzipped 78KB + 107KB).
- **Verified end-to-end (manually):** sign-in → magic link → `/auth/callback` → redirect → "Готово до роботи" → "Вийти" → форма входу. RLS правильно блокує не-allowlisted users.

### ✅ Phase 5 — `/manual` page (2026-05-07)

- **FX port** (`web/src/shared/lib/fx-rate/`): `IFxRateProvider` interface + `nbu-fx-rate-provider.ts` (порт `legacy/Fx.js` — fetch до `bank.gov.ua`, інверсія EUR-to-UAH → UAH-to-EUR через `roundFxRate`, 7-day walk-back для weekends/свят). Викликається напряму з браузера (NBU CORS-open). Drift contract test проти pinned fixture у `__fixtures__/nbu-uah-sample.json`.
- **Categories + Products read hooks** (`features/categories/`, `features/products/`): `useCategories()` / `useProducts()` через Supabase REST з `staleTime: 5 хв`. RLS-aware (повертають `[]` поки користувач не у `app_users`).
- **`useSaveReceiptMutation`** (`features/receipts/api/use-save-receipt-mutation.ts`):
  1. `fxRateProvider.getRateLive(currency, date)` → `fx_rate_eur`.
  2. `total_orig` обчислюється з items на льоту (DRY: одна формула, не дрейфить між UI і mutation).
  3. `makeReceipt({ ...input, fx_rate_eur, total_orig })` — domain factory генерує id, округляє, валідує.
  4. `items.map(it => makeItem({ ...it, receipt_id, fx_rate_eur }))`.
  5. `supabase.from('receipts').insert(receipt)` → throw on error.
  6. `supabase.from('items').insert(items)` → on error: best-effort `delete from receipts where id = ?` (RLS дозволяє користувачу видаляти свій рядок) → throw з оригінальним повідомленням. Минімізує орфани без транзакції.
  7. `qc.invalidateQueries({ queryKey: ['receipts'] })`.
- **Form schema + hook** (`features/receipts/schemas/manual-form.ts`, `hooks/use-receipt-form.ts`): Zod схема дзеркалить mutation input (без `fx_rate_eur` і `total_orig` — derived). Currency narrowed до `['EUR', 'UAH']` enum на UI шарі. Defaults: `todayIso()`, EUR, paid_by = current user email, single empty row, `consumed_by: 'shared'`. RHF + `zodResolver` + `useFieldArray` для items.
- **Pure utils** (`features/receipts/utils/totals.ts`): `computeRowTotal`, `computeGrandTotal`, `computeCategoryBreakdown` — спільні для UI display і майбутніх pre-save валідаторів. Використовують `roundMoney` з `@finance-tracker/domain` — той же формула як у factory.
- **UI components** (`features/receipts/components/`):
  - `<ItemRow>` — editable row через `useFormContext`. Колонки: товар (datalist autocomplete), категорія (select), к-сть (number step 0.001 min 0), ціна (number step 0.01 **без min** — негативи дозволені per ADR-0012, поле підсвічується червоним якщо < 0). Extras: consumed_by select (6 пресетів — shared/his/hers/custom:30/70/custom:70/30), знижка, зіпсовано, нотатка. Per-row total (червоний якщо negative).
  - `<ItemsList>` — рендерить рядки через `useFieldArray`, datalist `<option>` для product autocomplete, кнопка "+ Додати товар".
  - `<SummaryFooter>` — grand total + per-category breakdown через `useWatch({ compute })`. Сортування категорій per `localeCompare('uk')`.
  - `<ManualReceiptForm>` — обгортає форму у `<FormProvider>`, рендерить header card (дата, магазин, валюта, paid_by, нотатка) + ItemsList + SummaryFooter + submit.
- **Page** (`routes/manual.tsx`): `<RequireAuth>` + `<ManualReceiptForm>`. На save success — `navigate({ to: '/', search: { saved: receipt_id } })`.
- **`routes/index.tsx`** оновлено: success-banner для `?saved=<id>` + кнопка "Додати чек вручну" → `/manual`.
- **Tests:** 24 web (cn helper + FX provider + drift fixture + totals utils) + 69 domain = **93 тести зелені**. Build 358ms; manual chunk 11KB (3.6KB gzip) завдяки TanStack Router auto-code-splitting.
- **Verified автоматично:** lint + typecheck + test + build чисті. `/manual` page-load smoke у браузері — рендериться.
- **НЕ верифіковано вручну** (deferred до першого реального чека): EUR і UAH save flow з реальною вставкою у Supabase. Якщо при першому реальному використанні щось зламається — найімовірніше місце: form values → mutation input mapping (ManualReceiptForm.onSubmit), Supabase insert RLS, або NBU walk-back на свято.

### ✅ Phase 6 — `/recent` + `/edit/$id` + delete (2026-05-07)

- **Read hooks** (`features/receipts/api/`): `useReceipts(limit=30)` сортує `date desc, created_at desc`, `staleTime: 30s`. `useReceipt(id)` робить дві паралельні запити (receipt + items) через `Promise.all`, повертає `null` якщо чек не знайдено / RLS приховує (для клієнта це одне і те ж).
- **`useUpdateReceiptMutation`**: re-fetch FX тільки якщо `currency` або `date` змінилися (інакше зберігається оригінальний `fx_rate_eur` для аудиту); `applyReceiptPatch` форсує `source: 'edit'`; items wholesale-replace (`UPDATE receipts → DELETE items → INSERT items`). Без транзакцій — Supabase JS їх не підтримує; failure після DELETE залишає видимий пустий чек, документується у README як Studio-cleanup path. RLS-allowed users можуть видаляти власні рядки, тому самовідновлення не потрібне для delete-mutation.
- **`useDeleteReceiptMutation`**: один `delete from receipts where id = ?`; FK `on delete cascade` забирає items.
- **Refactor** (`<ReceiptFormFields>`): з `<ManualReceiptForm>` витягнуто внутрішній JSX (header card + items + summary + error block + actions slot) у спільний компонент. `<ManualReceiptForm>` і `<EditReceiptForm>` тепер тонкі обгортки що володіють FormProvider + submit handler + actions. Save mutation перевикористовує `computeGrandTotal` (DRY: формула для grand total одна — для display і для mutation).
- **`<EditReceiptForm>`**: ініціалізується з `Receipt + Item[]`, мапить через `toFormCurrency` і `toFormRow`. Save / Cancel / Delete actions; Delete відкриває `<DeleteConfirmDialog>`. На success — `navigate({ to: '/recent', search: { saved: id } })`.
- **`<DeleteConfirmDialog>`**: native `<dialog>` + `showModal`/`close` через `useRef` + `useEffect`. Backdrop через `::backdrop` Tailwind selector.
- **`<ReceiptCard>`** + **`<EmptyReceiptsState>`**: list-view tile (store, EUR total, secondary line: date + non-EUR original + note); empty card з кнопкою → `/manual`. Negatives червоніють.
- **Routes**: `routes/recent.tsx` (loading / error / empty / list states + `?saved=<id>` banner) і `routes/edit.$id.tsx` (loading / error / not-found / form). Save flow тепер навігує на `/recent?saved=<id>` (раніше було `/`).
- **Util** (`shared/utils/format-date.ts`): `formatDate(iso, locale)` через cached `Intl.DateTimeFormat`. UTC parsing; ніколи не кидає помилку — повертає оригінальний рядок при невдачі.
- **Index page**: додано кнопку "Останні чеки" → `/recent`.
- **Tests:** 37 web (cn + FX + dates + totals + DeleteConfirmDialog + ReceiptCard) + 69 domain = **106 тести зелені**. Mutation glue не покрито Vitest — TS catches API misuse, manual smoke catches behavior. Domain-level логіка (factories, schemas) перекривається через 69 domain тестів.
- **Verified автоматично:** lint + typecheck + test + build чисті.
- **НЕ верифіковано вручну**: edit / delete flow у браузері з реальною Supabase інстансом.

### ✅ Phase 7 — `parse-receipt` Edge Function (2026-05-07)

- **Структура** (`supabase/functions/parse-receipt/`):
  - `index.ts` — Deno entry, 3 рядки. Swap до Cloudflare Worker = переписати тільки цей файл + `config.ts`.
  - `handler.ts` — pure `(Request) => Promise<Response>`, deps DI через `HandlerDeps`. CORS, 401/403/400/502 paths, primary→fallback orchestration.
  - `config.ts` — Deno-only: env loading через `Deno.env.get`, конструювання Supabase client, `isAllowed` callback (виклик `is_allowed_user()` RPC під JWT користувача — RLS робить роботу).
  - `types.ts` — `ParsedReceipt` + `AiContext` (mirror з `@finance-tracker/domain`, vendored-inline, ~25 LOC).
  - `providers/ai-provider.ts` — `IAiProvider { name, parse(image, ctx): Promise<ParsedReceipt> }` strategy interface.
  - `providers/gemini-provider.ts` — `gemini-3.8-flash` через `responseJsonSchema`; без sampling parameters (історично: `gemini-3-flash-preview`, Temperature 0.1).
  - `providers/anthropic-provider.ts` — `claude-sonnet-5-5` через `record_receipt` tool (schema той самий що у Gemini) з `tool_choice: auto`, `thinking: between_tools` і без sampling parameters (історично: forced `tool_use` + `thinking: disabled` на `claude-sonnet-5`; див. changelog в ADR-0020). Файли тепер у `_shared/receipt-ai/providers/`.
  - `prompts/receipt-prompt.ts` — `buildPrompt(ctx)` + `buildSchema(ctx)`. **Verbatim port** з legacy `Gemini._buildPrompt` / `_buildSchema` — драйф ловиться вручну при майбутніх змінах (документовано у README → "Drift discipline").
  - `deno.json` — imports map (тільки `@supabase/supabase-js` через `npm:`).
  - `README.md` — local serve, deploy, auth model, drift discipline.
- **AI fallback contract** (ADR-0020): `primary.parse` → catch → log → `fallback.parse` → catch → throw combined message. Fallback rate видно у Supabase function logs через `console.warn`.
- **Auth model**: `verify_jwt = true` (Supabase platform default) блокує un-authed callers перед нашим кодом. Далі `is_allowed_user()` RPC під JWT користувача → ~10ms перевірка через RLS-protected select. Якщо JWT валідний але email не у `app_users` → 403.
- **Client port** (`web/src/shared/lib/parse-receipt/`): `IParseReceiptService { parse(input): Promise<ParsedReceipt> }` interface; `edgeFunctionParseReceiptService` адаптер викликає `supabase.functions.invoke('parse-receipt', { body })` і валідує відповідь через `ParsedReceiptSchema` (Zod з `@finance-tracker/domain`). Re-export через `shared/lib/dependencies.ts`.
- **Архітектурні рішення**:
  1. **Edge Function НЕ імпортує `@finance-tracker/domain`.** Vite-style workspace package не cleanly resolves з Deno; вендоринг 25 LOC `ParsedReceipt` types — pragmatic. Client side валідує через canonical `ParsedReceiptSchema` (Zod). Drift discipline у README.
  2. **NO server-side Zod.** Both providers enforce JSON schema natively (Gemini: `responseJsonSchema`; Claude: `tool_use input_schema`). Client validates on receipt — single source of truth.
  3. **Allowlist через існуючий `is_allowed_user()` RPC** замість service-role keys у функції.
- **Tests:** 42 web (+5: edge-fn-parse-receipt: invoke shape, valid response, error path, Zod-fail path, default products) + 69 domain = **111 тести зелені**.
- **Server-side checks:** `deno check` (7 файлів) + `deno lint` (8 файлів) — обидва зелені. Handler unit тести у Deno deferred — логіка shallow, prompt+schema це byte-equal copies legacy коду.
- **НЕ зроблено**: `supabase secrets set GEMINI_API_KEY=... ANTHROPIC_API_KEY=...` + `supabase functions deploy parse-receipt`. Інтеграційний smoke з реальним JPEG → реальною Gemini call deferred до Phase 10 deploy.

### ✅ Phase 8 — `/photo` page (2026-05-07)

- **Storage migration** (`supabase/migrations/20260507000002_storage_bucket.sql`): private bucket `receipts` + 4 RLS-policies на `storage.objects` (SELECT/INSERT/UPDATE/DELETE) gated by `bucket_id = 'receipts' AND public.is_allowed_user()`. Той самий allowlist що і таблиці. **НЕ задеплоєно у live** — Phase 10 запушить разом з функцією.
- **Photo storage port** (`web/src/shared/lib/photo-storage/`): `IPhotoStorage` interface — `upload(blob)` повертає `{ path, signedUrl }`, `getSignedUrl(path, ttl?)`, `remove(path)`. Адаптер `supabase-photo-storage.ts` будує path як `{user_email}/{yyyy}/{mm}/{ulid}.jpg`, MIME type drives extension (jpg/png/webp/heic). Якщо signing впав після успішного upload — best-effort cleanup orphan blob перед throw. Re-export через `dependencies.ts`.
- **Image resize util** (`web/src/features/photo/utils/resize-image.ts`): браузер-only `resizeImage(file, opts?)` — `<img>` + `<canvas>` + `canvas.toBlob`, defaults 1600px max edge, JPEG q=0.8. `URL.createObjectURL` + revoke у `finally`. **Не покрито Vitest** — jsdom не реалізує canvas; manual smoke + майбутня Playwright. Допоміжна `blobToBase64(blob)` для Edge Function payload.
- **`useParseReceiptMutation`** (`features/photo/api/`): тонкий wrapper — читає blob через `FileReader.readAsDataURL` → strip `data:...;base64,` prefix → викликає `parseReceiptService.parse({ imageBase64, mimeType, categories, products })`.
- **`useSavePhotoReceiptMutation`** wrapper hook: composes `photoStorage.upload(blob)` → delegates до `useSaveReceiptMutation.mutateAsync({ receipt: { ...receipt, photo_url }, items })`. На failure після успішного upload — `photoStorage.remove(path).catch(noop)` cleanup (best-effort; network drop між upload-OK і remove все ще лишає orphan, periodic Storage sweep deferred до Phase 12). Photo-first ordering — receipt з broken `photo_url` був би гірший за orphan blob.
- **`<CancellationCard>`** (`features/photo/components/`): readonly amber-themed карточка з checkbox "Включити до чеку". Default unchecked = pair не зберігається (per ADR-0012). Strikethrough на product_name + total коли `!included`. Локальний state cancellation-toggles живе у parent (`<PhotoReviewForm>`), тому RHF `useFieldArray` не лізе у append/remove churn.
- **`<PhotoPicker>`**: `<input type="file" accept="image/*" capture="environment">` (mobile rear camera) + image preview через `URL.createObjectURL` (revoke на unmount + reset). "Вибрати інше" reset.
- **`<PhotoReviewForm>`** (orchestrator): pre-populates `useReceiptForm({ source: 'photo', store/date/currency from parsed, items: pairResult.items.map(toFormRow), raw_ocr_json: stringified parsed if ≤45KB })`. Cancellations renderяться окремою секцією над `<ReceiptFormFields>`. Local `Set<number>` для increased cancellations. На submit — merge form items + included cancellations → `useSavePhotoReceiptMutation.mutateAsync` → `navigate({ to: '/recent', search: { saved: id } })`. Pair-detection (16-test legacy port) уже у `@finance-tracker/domain`.
- **`/photo` route** (`routes/photo.tsx`): state machine `'pick' | 'parsing' | 'review' | 'parse-error'`. На pick → `resizeImage` → `useParseReceiptMutation.mutateAsync` → `detectPairs(parsed.items)` → state `'review'`. Error → "Спробувати ще" повертає до `'pick'`. `<RequireAuth>` guard.
- **Home page**: додано `Link to="/photo"` як primary action; `/manual` і `/recent` як secondary.
- **Архітектурні рішення**:
  1. **Wrapper mutation** не extension. Existing `useSaveReceiptMutation` лишається vendor-photo-free; `useSavePhotoReceiptMutation` — окремий hook що делегує. SRP без дублювання FX/factory логіки.
  2. **Submit-time merge** для cancellations замість bidirectional sync з RHF `useFieldArray`. RHF v7 `append` не повертає id; tracking за signature/index fragile під StrictMode + потенційний reorder. Cards живуть поза form, parent merge'ає on submit. Cost: cancellation row не редагується inline — за ~5% incidence acceptable.
  3. **Signed URL stored as `photo_url`**, expires 1h. Display logic поки що не реалізовано (edit page не показує фото). Якщо у Phase 11+ доведеться — re-sign через `photoStorage.getSignedUrl(path)`; path extract з URL regex (вмикається on-demand). Уникає schema change.
- **Tests:** 61 web (+19: photoStorage adapter 10, useSavePhotoReceiptMutation 4, CancellationCard 5) + 69 domain = **130 тестів зелені**. PhotoReviewForm + photo route smoke не покрито Vitest — багато mocking-поверхні (FormProvider + 4 hooks); manual smoke + типи покривають. Image resize має `.ts` без тестів — задокументовано у файлі.
- **Verified автоматично:** lint + typecheck + test + build (505ms; `/photo` chunk 8.18kB / 3.36kB gzip) чисті. Deno checks на функцію зелені.
- **НЕ верифіковано вручну**: реальний JPEG end-to-end. Потребує (а) задеплоєну `parse-receipt` функцію + secrets — Phase 10, **або** (б) `supabase functions serve parse-receipt --env-file ...` локально + `npm run dev`. Перший real-receipt risk: `category` в parsed items не входить у `useCategories` seed → user мусить вручну поправити; FX walk-back на свято; raw_ocr_json >45kB → null (graceful).

### ✅ Phase 9 — `/stats` page (2026-05-07)

- **SQL migration** (`supabase/migrations/20260507000003_stats_views.sql`): чотири view'и `v_stats_by_month` / `_category` / `_user` / `_store`. Кожен з `with (security_invoker = on)` — RLS тягнеться з базових таблиць (Postgres 15+), тому allowlisted users бачать всі дані, інші — нічого. Без окремих policies на view'и. Усі суми у EUR (audit-канонік на receipt-row); original-currency агрегати — YAGNI для EUR/UAH-only app.
- **Stats query hooks** (`features/stats/api/use-stats.ts`): `useStatsByMonth(limit=12)` / `useStatsByCategory()` / `useStatsByUser()` / `useStatsByStore(limit=10)`. `staleTime: 5 хв` — дашборд не second-by-second update. Numerics приходять як `string` через PostgREST JSON wire — coerce у hook (`asNumber` хелпер). Окремий `stats.types.ts` для row-shape типів. **Manually patched** `database.types.ts` додав 4 view'и під `Views` slot — Phase 10 deploy + `supabase gen types` повторно перепише з canonical джерела.
- **Chart components** (`features/stats/components/`): `chart-setup.ts` реєструє Chart.js scales + elements (CategoryScale, LinearScale, BarElement, ArcElement, Tooltip, Legend, Title) — імпортується top-of-file з кожного chart-компонента. `<ByMonthChart>` — vertical bars (slate), reverse'ить rows для left-to-right хронології. `<ByCategoryChart>` — horizontal bars (teal), top-down rank. `<ByUserChart>` — pie, palette з 4 кольорів rotating. `<ByStoreChart>` — horizontal bars (pink), top-10. Усі чарти `responsive: true, maintainAspectRatio: false` — вписуються у фіксовану висоту контейнера.
- **`/stats` route** (`routes/stats.tsx`): `<RequireAuth>` + `<StatsDashboard>` з 2-колонковим CSS grid (`lg:grid-cols-2`). 4 секції: by-month + by-user (h-72), by-category + by-store (h-96 — більше місця для багатьох рядків). Загальний `<Section>` wrapper для consistent header card; `<ChartState>` обгортка показує loading / error / empty state.
- **Home page**: додано четверту кнопку "Статистика" → `/stats`.
- **Архітектурні рішення**:
  1. **Postgres views, не RPC functions.** PostgREST `from('view_name')` працює нативно з Supabase JS client — простіше за `rpc('fn_name')`. Views виглядають як read-only tables у TypeScript types.
  2. **`security_invoker = on`** замість окремих RLS policies на view'и. Інакше view'и за замовчуванням бігають з прав owner (postgres) і обходять RLS базових таблиць.
  3. **Тести чартів пропущено.** Chart.js потребує canvas; jsdom не реалізує його повністю — тести б вимагали `jest-canvas-mock` polyfill і все одно перевіряли мало (компоненти тонкі: useMemo + props). Hooks (де живе логіка coercion і query shape) покриті через 5 Vitest тестів. Manual smoke в браузері покриває візуальну частину.
- **Tests:** 66 web (+5: useStatsByMonth happy + error, useStatsByCategory, useStatsByUser, useStatsByStore) + 69 domain = **135 тестів зелені**. Build 464ms; `/stats` chunk 177kB (60.9kB gzip — chart.js + react-chartjs-2 lazy-loaded).
- **Verified автоматично:** lint + typecheck + test + build чисті.
- **НЕ верифіковано вручну**: дашборд проти live даних. Live deploy у Phase 10 застосує міграцію `20260507000003_stats_views.sql` + регенерує `database.types.ts`, після чого можна збирати реальні чеки і перевіряти візуалізацію.

### ✅ Phase 10 — Live (2026-05-08)

**Production URL:** https://<your-app>.pages.dev

- **Документація** (commits `971ec36`, `37b1c90`, `15515b1`):
  - ADR-0013 для міграції; cross-link superseded ADRs (0001, 0002, 0005, 0006, 0010); ADR index оновлено з ADR-0013.
  - `web/public/_redirects` (`/* /index.html 200`) — SPA fallback щоб direct-link на `/recent`/`/edit/...`/`/photo`/`/stats` не дав 404.
  - Legacy `legacy/apps-script/README.md` — cutover дата + 90-day rollback window + step-by-step rollback procedure.
  - Покриття тестами: handler.test.ts через Vitest у Node (handler runtime-portable; sub-workspace vitest.config.ts), domain time + factories edge cases, save-receipt mutation.
  - Повний rewrite CLAUDE.md, architecture.md, data-model.md, extending.md, setup.md під новий стек.
  - Новий `docs/deploy.md` як operational runbook (топологія, secrets, build-time vs runtime env vars, troubleshooting).
- **CI/CD** (commit `8f340da`): `.github/workflows/deploy.yml` — push to main → npm ci → lint → typecheck → test → build (з Vite-inline-ом VITE\_\*) → `wrangler pages deploy`. Bypass'ить broken Cloudflare GitHub-app UI; CI gate з усіма checks перед deploy.
- **Cloudflare Pages**: bootstrap через локальний `wrangler pages deploy dist --project-name=finance-tracker --branch=main`, потім CI/CD підхоплює. 4 GitHub secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) налаштовані. Project name отримав `-e89` суфікс через unique-naming у CF account.
- **Supabase production setup**:
  - `npx supabase db push` — застосовано міграції `20260507000002_storage_bucket.sql` (bucket `receipts` + 4 RLS policies на `storage.objects`) + `20260507000003_stats_views.sql` (4 v*stats*\* views з `security_invoker = on`).
  - `npx supabase gen types typescript --linked` — regenerated `database.types.ts` з canonical джерела; manual-patch замінено на canonical.
  - `npx supabase functions deploy parse-receipt` — Edge Function задеплоєно.
  - `npx supabase secrets set GEMINI_API_KEY=... ANTHROPIC_API_KEY=...` — обидва secrets налаштовані.
  - Authentication → URL Configuration: Site URL = `https://<your-app>.pages.dev`, Redirect URLs включає `/auth/callback`.
  - `app_users` allowlist оновлено (developer + fiancée emails).
- **Tests:** 72 web + 76 domain + 7 edge-fn = **155 тестів зелені**. Build 455ms; усі chunks lazy-loaded окрім main + auth (Supabase JS — найважчий).
- **Verified автоматично:** lint + typecheck + test + build чисті у CI на кожному push.
- **Manual smoke триває.** Все готове end-to-end. Якщо щось виявиться — фікси у наступній PR.

---

## Що далі

Core MVP завершено. Опційне у backlog:

| Фаза          | Скоуп                                                                                                                             | Естімейт   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **11** (опц.) | Playwright E2E: 2 потоки (photo-save + manual-save) проти `supabase start` локально + у CI                                        | ~3h        |
| **12** (опц.) | Periodic Storage sweep для orphan photos (через pg_cron + Edge Function); daily DB backup → Storage `backups/` bucket             | ~2h        |
| **Тех борг**  | Loading skeletons для `/recent` і `/stats` (зараз text-only "Завантажую..."); product-management UI; settlements (хто кому винен) | open-ended |

---

## Критичні нюанси для нової сесії

### Якщо плануєш правити схему БД

- Додавай колонки **тільки в кінець** таблиці. Не переставляй / не видаляй / не перейменовуй.
- Кожна зміна = нова міграція у `supabase/migrations/<timestamp>_<name>.sql`. `npx supabase db push` застосує.
- Після зміни схеми: `npm --workspace web run` + `npx supabase gen types typescript --linked > web/src/shared/types/database.types.ts` (через PowerShell з `[System.IO.File]::WriteAllText` бо `>` дає UTF-16 на Windows).

### Якщо плануєш додати vendor-залежний код

- Не імпортуй `supabase` напряму у component / route / hook. Іди через порт у `shared/lib/<area>/`.
- ESLint правило `no-restricted-imports` зловить порушення мобільно. Виключення — `**/api/**` папки фіч (їм можна).
- `packages/domain/` має ZERO vendor-imports. ESLint блокує react/supabase/vite там.

### Якщо плануєш використовувати money / qty / fx

- ВСЕ йде через `roundMoney` / `roundQty` / `roundFxRate` з `@finance-tracker/domain`. Storage / API не округлюють.
- Decimals: money 2dp, qty 3dp, fx 6dp.
- Receipts/Items конструюються тільки через factories (`makeReceipt`, `makeItem`).

### Allowlist

- Будь-який email що пройде magic link → отримає JWT, але дані з БД побачить ТІЛЬКИ якщо є в `public.app_users`.
- Додавання — через Studio SQL editor:
  ```sql
  insert into public.app_users (email) values ('user@example.com');
  ```
- `<RequireAuth>` показує "Доступ заборонено" якщо JWT-email не у `app_users`.

### Тестова матриця

```
npm run lint           # ESLint flat config обох workspaces
npm run typecheck      # tsr generate + tsc -b у обох workspaces
npm run test           # vitest у обох workspaces (зараз 135 тестів — 66 web + 69 domain)
npm run build          # tsr generate + tsc -b + vite build
npm run dev            # vite dev server :5173

# Edge Function (окремий toolchain — Deno)
deno check supabase/functions/parse-receipt/index.ts handler.ts config.ts ...   # type check
deno lint  supabase/functions/parse-receipt                                     # lint
supabase functions serve parse-receipt --env-file supabase/.env.local           # local serve
```

`tsr generate` потрібен перед тестами/typecheck/build бо `routeTree.gen.ts` gitignored.

### Supabase project

- **Ref:** `<your-project-ref>`
- **URL:** `https://<your-project-ref>.supabase.co`
- **anon key:** у `web/.env.local` (gitignored)
- **service_role key:** ніде не зберігати; для майбутніх Edge Function secrets використовувати `npx supabase secrets set ...`
- **Studio:** https://supabase.com/dashboard/project/<your-project-ref>

---

## Знайдені нюанси (lessons learned)

1. **PowerShell `>` редірект → UTF-16 LE з BOM.** Tools (TS / Vite / ESLint) хочуть UTF-8. Для `supabase gen types`: `[System.IO.File]::WriteAllText(path, ($output -join "`n"), [System.Text.UTF8Encoding]::new($false))` — UTF-8 без BOM.
2. **TanStack Router `routeTree.gen.ts` — generated, gitignored.** Будь-який скрипт що тригерить tsc (typecheck, build) має спочатку викликати `tsr generate`. Реалізовано у `web/package.json` scripts.
3. **`eslint-plugin-react@7.37.5` ще не підтримує ESLint 10** — працюємо через `fixupPluginRules` + `overrides` у кореневому `package.json` (див. коментар у `web/eslint.config.js`).
4. **TypeScript `baseUrl` deprecated у v6, видалиться у v7.** Для path mapping використовуємо лише `paths` (relatively resolved by tsconfig location).
5. **Module augmentation вимагає `interface`, не `type`.** У `router.ts` додаємо `// eslint-disable-next-line @typescript-eslint/consistent-type-definitions`.
6. **Supabase JS `auth.onAuthStateChange` callback може спрацювати кілька разів.** Наша обгортка у `supabase-auth-service.ts` бере початковий стан з `getSession()` і повторного `INITIAL_SESSION` (без мережевого `getUser()`), а підписка спільна для всіх споживачів.
7. **Allowlist check ≠ auth check.** Можна бути signed-in, але не allowed. `<RequireAuth>` має 4 стани, не 2.
8. **`exactOptionalPropertyTypes: true` + `Partial<T>` стрімкий gotcha.** `Partial<{items: T[]}>` НЕ еквівалентно `{items?: T[] | undefined}` — exact-mode не дозволяє `undefined` у властивості якщо тип не містить `undefined` явно. Фікс: завжди передавати масив (порожній або не-порожній), не `undefined`.
9. **`jsdom` не реалізує native `<dialog>`.** Тести `<DeleteConfirmDialog>` стабають `HTMLDialogElement.prototype.showModal/close` у `beforeAll` — інакше `dialog.showModal()` кидає TypeError.
10. **TanStack Router `<Link>` потребує router context.** Render-only тести (наприклад `<ReceiptCard>`) мокають Link через `vi.mock('@tanstack/react-router')` що повертає plain `<a>` з `href` сформованим з `params.id`.
11. **Deno НЕ резолвить Vite-style workspace packages.** `@finance-tracker/domain` має `"main": "./src/index.ts"` + extensionless internal imports, що Deno без додаткового конфігу не розуміє. Phase 7 рішення — vendor 25 LOC `ParsedReceipt` types у функцію + покладатися на client-side Zod validation. Альтернатива (`allowImportingTsExtensions: true` у tsconfig) має занадто великий blast radius.
12. **Supabase Edge Function: одна tooling-інстанція.** Vitest НЕ запускає файли з `.ts`-extensioned imports без додаткового config; Deno вимагає їх. Тому handler unit-тести у Vitest skipped — залишається `deno check` + `deno lint` для server-side, і клієнтський адаптер тестується через Vitest. (Phase 10 update: handler.test.ts таки додано через окремий `supabase/functions/parse-receipt/vitest.config.ts` як sub-workspace — runtime-portable handler тестується у Node.)
13. **Cloudflare Pages «Connect GitHub» loop.** CF GitHub-app має відомий баг: іноді натискання «Connect GitHub» закидає у нескінченний loop redirect-у на GitHub permissions сторінку де немає чого клацати. Uninstall + re-install GitHub app не допомагає, інший браузер не допомагає. Workaround: повний обхід через wrangler CLI + GitHub Actions замість CF auto-build. Documented у [`deploy.md`](deploy.md) разом з усією deploy-топологією.
14. **Vite `VITE_*` env vars — build-time, не runtime.** `import.meta.env.VITE_X` буквально замінюється на string у згенерованому JS під час `vite build`. Після цього бандл — статичні файли, ніяких env-lookup-ів. Тому у direct-upload deploy-моделі (як у нас) Cloudflare Pages dashboard env vars **ігноруються** — vars мають бути у середовищі того, хто білдить (`web/.env.local` локально, GitHub secrets у CI). У CF dashboard — нічого. Часта плутанина бо більшість hosting-платформ працює інакше.
15. **Supabase anon key — public by design.** Префікс `VITE_` означає public-by-design (Vite inline'ить у клієнтський бандл). Anon key самий по собі = роль `anon` → RLS блокує все. Справжня авторизація — через JWT після magic link login + RLS policies. service_role key (який обходить RLS) — ніколи не у frontend; живе тільки у Supabase Edge Function secrets через `Deno.env.get`.
16. **`react-hooks/set-state-in-effect` (ESLint) забороняє `setState` синхронно в тілі ефекту.** Виринуло у `PhotoUploadAssign` коли заповнювали дефолтні значення payer через `useEffect` після завантаження allowlist. Фікс — не зберігати дефолти у стані: тримати лише явні overrides (`Record<number,string>`), а ефективне значення рахувати на рендері як `override ?? defaultPayer`. Менше стану, нуль cascading renders, лінт зелений.
17. **React Compiler увімкнений у `web/vite.config.ts`** (`@rolldown/plugin-babel` + `babel-plugin-react-compiler`, версії зафіксовані точно; `@babel/core` 7.x, бо компілятор залежить від `@babel/types` 7). Працює у build, dev і Vitest, тож весь тестовий набір проходить на скомпільованому коді. Тести, згенероване дерево маршрутів і пакети `packages/*` з компіляції виключені. Станом на 2026-10-26 компілятор пропускає 8 функцій (`useImportBatch`, `useCreateImportBatch`, `useResumeImportUploads`, `useUploadPackagingPhotosMutation`, `ImportFilePreview`, `PackagedProductJsonImportDialog`, `PackagingPhotoUploader`, `ManualJsonImportDialog`) через `try/finally` без `catch`, `??=` і `throw` усередині `try/catch`. Це «Todo» компілятора, а не порушення правил React, і такі функції лишаються без автомемоізації, як було раніше. Перевірити охоплення можна, пропустивши `logger: { logEvent }` через `reactCompilerPreset({...})`.
18. **Фільтри `@rolldown/plugin-babel` Rolldown звіряє з рідними шляхами.** На Windows регулярка з абсолютним шляхом проєкту (зі скісними рисками `/`) не спрацьовує, і компілятор мовчки не працює. Усі `include`/`exclude` пишемо з класами роздільників `[/\\]` і без шляхів, побудованих з `import.meta.dirname`. Перевірка: `vite build --minify false` і пошук `memo_cache_sentinel` у чанках застосунку.
19. **Тестам маршрутів потрібен більший `asyncUtilTimeout`.** `-index.test.tsx` і `-stats.test.tsx` рендерять справжній `routeTree`, де ліниві чанки маршрутів трансформуються на вимогу (з Babel і компілятором). Під паралельним навантаженням `npm run test` це перевищувало типові 1000 мс `findBy*`/`waitFor`, тому у `web/src/test/setup.ts` стоїть `configure({ asyncUtilTimeout: 4000 })`.
20. **`URL.createObjectURL` не викликаємо під час рендеру.** `useMemo(() => URL.createObjectURL(file))` тече під StrictMode (подвійний виклик) і ламається під компілятором. Хук `useObjectUrl` (`shared/hooks/use-object-url.ts`) створює URL після mount і відкликає при зміні blob або unmount. Це лічильник посилань на зовнішнє сховище (`useSyncExternalStore`), бо `react-hooks/set-state-in-effect` забороняє варіант «створити в ефекті й записати у стан».
21. **`<Activity>` у `BatchReviewCarousel`.** Відвідані картки лишаються змонтованими й сховані (`display: none`), тож правки форми не губляться, коли гортаєш пачку. Невідвідані картки не монтуються. Усі колбеки слайда прив'язані до його власного `item.id`, а id елементів форми й `<datalist>` будуються через `useId`, бо одночасно змонтовано кілька форм.
22. **Тригер, що переписує колонку, не виправляє пошуки, які вже відбулись.** `BEFORE`-тригер на `products.store` спрацьовує після того, як автор запису шукав товар за сирим написанням: пошук промахується, вставка падає на унікальному індексі (або `ON CONFLICT DO NOTHING` + `select` повертає `null`). Нормалізувати треба на вході (`canonicalize_receipt_json` у фіналайзерах, `canonical_store_name` у браузері), а тригер лишати страховкою (ADR-0033).
23. **Три FK на `products.id` мають три різні `ON DELETE`.** `items` — `SET NULL` (покупки тихо втрачають товар), `product_prices` — `RESTRICT`, `product_match_rules` — `CASCADE` (навчені правила тихо зникають). Перед видаленням рядка: правила, ціни, покупки на survivor, потім перевірка, що посилань нема. Дії FK обходять RLS, тож перевірку роблять явним запитом (ADR-0033).
24. **`trg_items_inherit_product_taxonomy` переписує знімок покупки при `UPDATE OF product_id`.** Для незмінного знімка він обнуляє family/variant і успадковує нові від товару. Перепризначення покупок на іншу позицію потребує другого `UPDATE`, що повертає точний знімок і не чіпає `product_id`; вимикати тригер не можна, бо потрібні права власника таблиці.
25. **Тригер чека обнуляє `receipts.store_printed`, коли нове значення `store` збігається з канонічним.** Ручне перейменування магазину чеків (рецепт у [deploy.md](deploy.md)) треба виконувати з вимкненим `trg_receipts_canonical_store`, інакше введене написання буде втрачено.

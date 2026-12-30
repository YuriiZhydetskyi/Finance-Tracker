-- Who owes whom in the household (ADR-0040).
--
-- Which allowlisted account is "his" and which is "hers", and the day counting
-- starts, are data and never code: the repository is public. Both are set once
-- after the deploy (docs/deploy.md).

alter table public.app_users
  add column household_side text check (household_side in ('his', 'hers'));

create unique index uq_app_users_household_side
  on public.app_users (household_side)
  where household_side is not null;

comment on column public.app_users.household_side is
  'Which side of items.consumed_by this account is. Set by hand, see ADR-0040.';

-- One row. Without it every receipt counts.
create table public.settlement_settings (
  id          boolean primary key default true check (id),
  start_date  date not null
);

alter table public.settlement_settings enable row level security;

create policy "allowlist_read_settlement_settings" on public.settlement_settings
  for select using ((select public.is_allowed_user()));

-- Money one of the two handed back to the other, typed in by them.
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

alter table public.settlement_payments enable row level security;

create policy "allowlist_all_settlement_payments" on public.settlement_payments
  for all using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

-- What each side paid for, by month and by whose purchase it was.
-- `his_share_eur` is the part of `total_eur` that is his; the rest is hers.
-- `payer_side` is null for a receipt paid by an account that is neither side.
-- A custom mark whose numbers do not add up to 100 is split in their proportion.
create function public.settlement_breakdown(p_date_from date default null)
returns table(
  month text,
  payer_side text,
  kind text,
  total_eur numeric,
  his_share_eur numeric,
  items_count integer
)
language sql stable security invoker set search_path = ''
as $$
  select
    to_char(r.date, 'YYYY-MM'),
    u.household_side,
    case when i.consumed_by like 'custom:%' then 'custom' else i.consumed_by end,
    sum(i.total_eur)::numeric(14,2),
    sum(i.total_eur * case i.consumed_by
      when 'his' then 1
      when 'hers' then 0
      when 'shared' then 0.5
      else coalesce(
        split_part(substr(i.consumed_by, 8), '/', 1)::numeric
          / nullif(
              split_part(substr(i.consumed_by, 8), '/', 1)::numeric
                + split_part(substr(i.consumed_by, 8), '/', 2)::numeric,
              0
            ),
        0.5
      )
    end)::numeric(14,2),
    count(*)::integer
  from public.items i
  join public.receipts r on r.id = i.receipt_id
  left join public.app_users u on u.email = r.paid_by
  where p_date_from is null or r.date >= p_date_from
  group by 1, 2, 3
  order by 1, 2, 3;
$$;

revoke execute on function public.settlement_breakdown(date) from public, anon;
grant execute on function public.settlement_breakdown(date) to authenticated;

-- Changes made to several shops at once, and what a new shop still has to do (docs/PLATFORM-PLAN.md, workstreams F and G).

-- One row per bulk change; one row per shop it reached, with what that shop was before, so one shop can be put back without touching the others.
create table bulk_batches (
  id         text primary key default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  actor      text not null,
  selector   jsonb not null,
  change     jsonb not null
);

create table bulk_results (
  batch_id       text not null references bulk_batches (id) on delete cascade,
  shop_id        text not null references shops (id),
  status         text not null check (status in ('applied', 'unchanged', 'refused', 'rolled_back')),
  message        text not null default '',
  before         jsonb,
  after          jsonb,
  rolled_back_at timestamptz,
  primary key (batch_id, shop_id)
);
create index bulk_results_shop on bulk_results (shop_id, batch_id);

-- Things a person marked done on a shop's checklist ("I have checked the menu").
alter table shops add column onboarding jsonb not null default '{}'::jsonb;

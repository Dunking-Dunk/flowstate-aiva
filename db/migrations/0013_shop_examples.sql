-- A shop's example conversations (what a customer says and what must be true of the answer) and how the last run of each went.
-- `examples` is null until the shop saves its own: until then the starters of its counter types are used.
create table if not exists shop_examples (
  shop_id    text primary key references shops(id) on delete cascade,
  examples   jsonb,
  results    jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

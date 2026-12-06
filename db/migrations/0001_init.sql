-- First schema: everything the app keeps in files today (data/*.jsonl, packs catalogs, the settings override), plus a table for live sessions.
-- Plain SQL, applied in file order by `npm run db:migrate --prefix apps/web` (or by the app at start-up when DATABASE_URL is set).
-- Not here yet, on purpose: orgs, stores, kiosks, users, memberships (accounts), the knowledge base and the station and place lists. They come with their own migrations.

-- What a pack sells, and its price. Prices are whole rupees. A pack's note, currency and demo flag live in catalog_packs so the file can be rebuilt.
create table catalog_packs (
  pack       text primary key,
  demo       boolean not null default true,
  note       text not null default '',
  currency   text not null default 'INR'
);

create table catalog_items (
  pack       text not null references catalog_packs (pack) on delete cascade,
  id         text not null,
  label      text not null,
  price      integer not null check (price >= 0),
  attrs      jsonb not null default '{}'::jsonb,
  position   integer not null default 0,      -- the order of the file, so lists keep their order
  updated_at timestamptz not null default now(),
  primary key (pack, id)
);

-- Every change to an item: who, when, what it was and what it became.
create table catalog_history (
  id         bigserial primary key,
  pack       text not null,
  item_id    text not null,
  change     text not null check (change in ('added', 'changed', 'deleted')),
  old_price  integer,
  new_price  integer,
  before     jsonb,
  after      jsonb,
  changed_by text not null default 'admin',
  changed_at timestamptz not null default now()
);
create index catalog_history_item on catalog_history (pack, item_id, changed_at desc);

-- A customer's live conversation state. The app keeps the hot copy in memory and writes here behind it, so a restart does not drop customers.
create table sessions (
  id         text primary key,
  pack       text not null,
  data       jsonb not null,
  saved_at   timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_expires on sessions (expires_at);

-- One row per customer turn (what data/conversations.jsonl holds). Text is masked before it is written, as in the file.
create table turns (
  id          bigserial primary key,
  ts          timestamptz not null,
  session_id  text not null,
  pack        text not null,
  lang        text not null,
  kind        text not null,
  said        text,
  confidence  real,
  tap         text,
  reply       text not null default '',
  state       text not null,
  chips       jsonb not null default '[]'::jsonb,
  cards       jsonb not null default '[]'::jsonb,
  options     jsonb not null default '[]'::jsonb,
  cart        jsonb not null default '[]'::jsonb,
  total       integer not null default 0,
  events      jsonb not null default '[]'::jsonb,
  banner      text
);
create index turns_session on turns (session_id, ts);
create index turns_ts on turns (ts);

-- One row per bus event (what data/events.jsonl holds): the funnel and the dashboard read these.
create table events (
  id          bigserial primary key,
  ts          timestamptz not null,
  session_id  text not null,
  pack        text not null,
  lang        text not null,
  type        text not null,
  payload     jsonb not null default '{}'::jsonb
);
create index events_ts on events (ts);
create index events_type on events (type, ts);
create index events_session on events (session_id);

-- Orders and what was in them, written when the order is created; paid_at when the payment succeeds.
create table orders (
  order_id    text primary key,
  session_id  text not null,
  pack        text not null,
  total       integer not null,
  created_at  timestamptz not null default now(),
  paid_at     timestamptz
);
create table order_lines (
  order_id    text not null references orders (order_id) on delete cascade,
  position    integer not null,
  item_label  text not null,
  qty         integer not null,
  unit_price  integer not null,
  primary key (order_id, position)
);

-- Staff calls: waiting until somebody claims and resolves them.
create table handoffs (
  id           bigserial primary key,
  session_id   text not null,
  pack         text not null,
  lang         text not null,
  requested_at timestamptz not null default now(),
  claimed_by   text,
  claimed_at   timestamptz,
  resolved_at  timestamptz
);
create index handoffs_open on handoffs (requested_at) where resolved_at is null;

-- Every settings change: the override as it became, and which settings the change touched (names, never values).
create table settings_versions (
  id           bigserial primary key,
  created_at   timestamptz not null default now(),
  what         text not null,
  changed_keys text[] not null default '{}',
  override     jsonb not null default '{}'::jsonb,
  changed_by   text not null default 'admin'
);

-- The admin's change log (what data/config.audit.jsonl and data/pack.audit.jsonl hold).
create table audit_log (
  id         bigserial primary key,
  ts         timestamptz not null default now(),
  source     text not null,            -- 'config' or 'pack'
  what       text not null,
  pack       text,
  detail     jsonb not null default '{}'::jsonb
);
create index audit_log_ts on audit_log (ts);

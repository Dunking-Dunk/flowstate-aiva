-- Shops: the second level of the platform (docs/PLATFORM-PLAN.md). The platform admin (us) sees every shop; a shop is the business and its outlet in one record.
-- A shop has kiosks (one counter each, which pack it runs), and users (managers). Everything the app records now carries the shop it happened in.
--
-- Nothing changes for a single-shop install: every existing row, and every write that does not name a shop, belongs to the shop 'demo' (created here).
-- A shop is never deleted while it has history (the references are plain): it is set to 'suspended' instead.

create table shops (
  id               text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name             text not null check (length(trim(name)) > 0),
  vertical         text not null,                       -- the template it started from (a folder in packs/vertical)
  status           text not null default 'active' check (status in ('active', 'suspended')),
  languages        text[] not null default '{en}',
  timezone         text not null default 'Asia/Kolkata',
  currency         text not null default 'INR',
  settings         jsonb not null default '{}'::jsonb,  -- the shop's own choices, inside what its manager may edit
  template_version integer not null default 1,          -- the template version it started from, to offer updates later
  group_id         text,                                -- reserved: a chain with a head office, not used yet
  created_at       timestamptz not null default now()
);
insert into shops (id, name, vertical, languages) values ('demo', 'Demo shop', 'ticketing', '{en,hinglish,hi}');

-- One physical counter. It runs one pack (a cinema has a tickets kiosk and a snacks kiosk). The device token is kept only as a hash.
create table kiosks (
  id           text primary key,
  shop_id      text not null references shops (id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  pack         text not null,
  token_hash   text,
  paired_at    timestamptz,
  last_seen_at timestamptz,
  created_at   timestamptz not null default now()
);
create index kiosks_shop on kiosks (shop_id);
create unique index kiosks_token on kiosks (token_hash) where token_hash is not null;

-- People who sign in to the admin. The platform admin belongs to no shop; a shop manager belongs to exactly one.
create table users (
  id            text primary key default gen_random_uuid()::text,
  email         text not null check (email = lower(trim(email)) and position('@' in email) > 1),
  password_hash text not null,
  role          text not null check (role in ('platform_admin', 'shop_manager')),
  shop_id       text references shops (id),
  disabled      boolean not null default false,
  created_at    timestamptz not null default now(),
  check ((role = 'platform_admin' and shop_id is null) or (role = 'shop_manager' and shop_id is not null))
);
create unique index users_email on users (email);
create index users_shop on users (shop_id);

-- What the app records, by shop. The default keeps every old row, and every caller that does not say, in the demo shop.
alter table sessions          add column shop_id text not null default 'demo' references shops (id), add column kiosk_id text;
alter table turns             add column shop_id text not null default 'demo' references shops (id), add column kiosk_id text;
alter table events            add column shop_id text not null default 'demo' references shops (id), add column kiosk_id text;
alter table orders            add column shop_id text not null default 'demo' references shops (id), add column kiosk_id text;
alter table handoffs          add column shop_id text not null default 'demo' references shops (id), add column kiosk_id text;
alter table settings_versions add column shop_id text not null default 'demo' references shops (id);
alter table audit_log         add column shop_id text not null default 'demo' references shops (id);

create index sessions_shop on sessions (shop_id);
create index turns_shop_ts on turns (shop_id, ts);
create index events_shop_ts on events (shop_id, ts);
create index orders_shop on orders (shop_id, created_at);
create index handoffs_shop_open on handoffs (shop_id, requested_at) where resolved_at is null;
create index settings_versions_shop on settings_versions (shop_id, created_at);
create index audit_log_shop_ts on audit_log (shop_id, ts);

-- The catalog is now a shop's: keyed by (shop, pack). A cinema's snacks pack in one shop is a different thing from the same pack in another.
alter table catalog_items drop constraint catalog_items_pack_fkey;
alter table catalog_items drop constraint catalog_items_pkey;
alter table catalog_packs drop constraint catalog_packs_pkey;
alter table catalog_packs   add column shop_id text not null default 'demo' references shops (id);
alter table catalog_items   add column shop_id text not null default 'demo';
alter table catalog_history add column shop_id text not null default 'demo' references shops (id);
alter table catalog_packs   add primary key (shop_id, pack);
alter table catalog_items   add primary key (shop_id, pack, id);
alter table catalog_items   add foreign key (shop_id, pack) references catalog_packs (shop_id, pack) on delete cascade;
drop index catalog_history_item;
create index catalog_history_item on catalog_history (shop_id, pack, item_id, changed_at desc);

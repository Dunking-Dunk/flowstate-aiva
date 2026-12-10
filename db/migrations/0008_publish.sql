-- Draft and publish: a counter's (or shop's) changes can wait as a draft, and every published set of settings is kept as a numbered version that can be put back.
alter table shops add column if not exists draft jsonb;
alter table kiosks add column if not exists draft jsonb;

create table if not exists config_versions (
  id           bigserial primary key,
  shop_id      text not null,
  kiosk_id     text, -- null: the shop's own settings
  version      int not null,
  settings     jsonb not null,
  published_at timestamptz not null default now(),
  published_by text not null default 'admin'
);
create index if not exists config_versions_target on config_versions (shop_id, kiosk_id, version desc);

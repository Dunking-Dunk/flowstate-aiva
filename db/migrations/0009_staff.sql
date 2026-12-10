-- Counter staff: a login that can only do the counter's work (answer a call, take cash, hand over), and what that work needs.
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('platform_admin', 'shop_manager', 'staff'));
alter table users drop constraint users_check;
alter table users add constraint users_check check ((role = 'platform_admin') = (shop_id is null));

alter table orders add column if not exists handed_at timestamptz;
alter table orders add column if not exists handed_by text;

-- Receipts sent or waiting to be sent. Never a phone number or an email address: for a phone, its last two digits.
create table if not exists messages (
  id         text primary key,
  shop_id    text not null default 'demo',
  kiosk_id   text,
  order_id   text not null,
  channel    text not null,
  state      text not null check (state in ('sent', 'queued', 'failed')),
  attempts   int not null,
  last2      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists messages_shop on messages (shop_id, updated_at);

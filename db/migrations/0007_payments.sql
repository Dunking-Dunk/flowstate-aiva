-- How an order was paid, and receipts a customer can open from the code on the screen. No phone number or email address is kept anywhere.
alter table orders add column if not exists pay_method text;
alter table orders add column if not exists paid_by text; -- who marked a counter payment

create table if not exists receipts (
  token      text primary key, -- long and random: knowing it is the only way to open the receipt
  order_id   text not null,
  shop_id    text,
  data       jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists receipts_created on receipts (created_at);

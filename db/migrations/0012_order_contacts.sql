-- A customer's name and phone number for one order, only when a shop asks for them (admin > Data) and the customer types them in. Personal data: kept apart from
-- the order itself so it can be deleted on its own, after the shop's retention (30 days when none is set), without losing what was sold.
create table order_contacts (
  shop_id    text not null references shops (id),
  order_id   text not null,
  name       text,
  phone      text,
  created_at timestamptz not null default now(),
  primary key (shop_id, order_id)
);

-- Phase 3 (docs/MARKET-KIOSK-PLAN.md): seats of shows. One row per taken seat of one screening: the primary key is what stops two counters selling it twice.
-- expires_at null means sold. A held or unpaid seat whose time has passed is free again.
create table seat_holds (
  shop_id    text not null,
  show_key   text not null,
  seat       text not null,
  session_id text not null,
  order_id   text,
  expires_at timestamptz,
  primary key (shop_id, show_key, seat)
);
create index seat_holds_session on seat_holds (shop_id, session_id);
create index seat_holds_order on seat_holds (shop_id, order_id);

-- An order for seats says how many, so it is not marked paid after they were given to somebody else.
alter table orders add column seat_count integer;

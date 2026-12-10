-- Product pictures a shop uploaded (docs/PRODUCT-CONTEXT-PLAN.md section 3.3). The name is a hash of the bytes, so the same picture is stored once and
-- a name never changes what it shows. The demo shop keeps its pictures in the data folder instead.
create table catalog_pictures (
  name       text primary key,
  shop_id    text not null references shops (id),
  bytes      bytea not null,
  created_at timestamptz not null default now()
);

-- Phase 4 (docs/MARKET-KIOSK-PLAN.md): a shop keeps the version of each preset it chose, so a newer one is offered to it and does not change it by surprise.
alter table shops add column presets jsonb not null default '{}'::jsonb;

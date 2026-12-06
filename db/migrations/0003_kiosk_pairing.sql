-- Pairing a kiosk (docs/PLATFORM-PLAN.md, workstream C). A manager adds a kiosk and gets a one-time code; the device enters it and receives a token
-- that it keeps in a cookie. Only hashes are stored: the code (single use, short life) and the token.
-- Settings: what a shop and a kiosk may choose for themselves (checked by the app against an allowed list before they are saved).

alter table kiosks add column settings         jsonb not null default '{}'::jsonb;
alter table kiosks add column pair_code_hash   text;
alter table kiosks add column pair_expires_at  timestamptz;
create unique index kiosks_pair_code on kiosks (pair_code_hash) where pair_code_hash is not null;

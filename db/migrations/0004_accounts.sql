-- Accounts and the admin's trail (docs/PLATFORM-PLAN.md, workstream D). The users table came with 0002; this adds who did what, and a way to group shops.

-- Who made a change: "platform:pin", "platform:<email>" or "manager:<email>". Old rows have none.
alter table audit_log add column actor text;
alter table catalog_history alter column changed_by set default 'admin';

-- Free-form labels the platform admin puts on shops, so a bulk change can pick shops by tag as well as by vertical.
alter table shops add column tags text[] not null default '{}';

-- When a person last signed in, for the team page.
alter table users add column last_login_at timestamptz;

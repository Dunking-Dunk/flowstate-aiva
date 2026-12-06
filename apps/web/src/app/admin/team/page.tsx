import { adminContext } from "@/core/adminPage";
import TeamConsole from "@/modules/admin/TeamConsole";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getShop, listUsers } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export default async function TeamPage() {
  const ctx = await adminContext("users.manage");
  if (!ctx) return <Empty>You are not allowed to manage people.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>People belong to a shop. {ctx.actor.role === "platform_admin" ? "Open a shop first." : ""}</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  const people = await listUsers(pool, ctx.shop);
  return (
    <>
      <PageHeader scope="shop" title="Team" subtitle="Who can sign in to this shop's admin. Switching someone off signs them out at once." />
      <TeamConsole
        shopName={shop?.name ?? ctx.shop}
        you={ctx.actor.email}
        people={people.map((p) => ({ id: p.id, email: p.email, role: p.role, disabled: p.disabled, lastLoginAt: p.lastLoginAt ? new Date(p.lastLoginAt).toISOString() : null }))}
      />
    </>
  );
}

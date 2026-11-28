import type { AppConfig } from "@/core/config";
import { checkConfig } from "@/core/platform";
import AdminDashboard from "@/modules/admin/AdminDashboard";
import { computeStats } from "@/modules/admin/stats";
import { readRecords } from "@/modules/analytics/logger";

// Read the log on every visit; without this Next.js would freeze the page at build time.
export const dynamic = "force-dynamic";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ pack?: string | string[] }>;
}) {
  const asked = (await searchParams).pack;
  const pack = asked === "ticketing" || asked === "tv-retail" ? asked : undefined;

  let config: AppConfig | undefined;
  let configError: string | undefined;
  try {
    config = checkConfig();
  } catch (err) {
    console.error(err);
    configError = "the settings file is not valid. See the server log.";
  }

  const stats = computeStats(readRecords(), { pack, activeMs: config?.thresholds.resetMs });
  return <AdminDashboard stats={stats} config={config} configError={configError} pack={pack} />;
}

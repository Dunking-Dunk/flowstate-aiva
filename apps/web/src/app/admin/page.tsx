import type { AppConfig } from "@/core/config";
import { resolveModes } from "@/core/modes";
import { checkConfig, getPlatform } from "@/core/platform";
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
    config = checkConfig(() => {
      configError = "data/config.override.json is not valid, so it is being ignored. See the server log.";
    });
  } catch (err) {
    console.error(err);
    configError = "the settings file is not valid. See the server log.";
  }

  const stats = computeStats(readRecords(), { pack });
  const modes = config && resolveModes(process.env, config);
  // Counts only (calls, tokens), never what a customer said.
  const modelUsage = modes?.capabilities.nlu.status === "ok" ? getPlatform().llm.stats() : undefined;
  return <AdminDashboard stats={stats} modes={modes} modelUsage={modelUsage} config={config} configError={configError} pack={pack} />;
}

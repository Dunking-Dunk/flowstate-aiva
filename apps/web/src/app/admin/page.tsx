import { cookies } from "next/headers";
import { ADMIN_COOKIE, adminAllowed, adminProtected } from "@/core/adminAuth";
import type { AppConfig } from "@/core/config";
import { currentConfig } from "@/core/configStore";
import { resolveModes } from "@/core/modes";
import { checkConfig, getPlatform } from "@/core/platform";
import AdminDashboard from "@/modules/admin/AdminDashboard";
import ConfigEditor from "@/modules/admin/ConfigEditor";
import LoginForm from "@/modules/admin/LoginForm";
import { computeStats } from "@/modules/admin/stats";
import { readRecords } from "@/modules/analytics/logger";

// Read the log on every visit; without this Next.js would freeze the page at build time.
export const dynamic = "force-dynamic";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ pack?: string | string[] }>;
}) {
  // With ADMIN_PIN set, nothing below this line is shown without signing in.
  const cookie = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!adminAllowed(cookie)) return <LoginForm />;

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

  let overridden = false;
  try {
    overridden = currentConfig().overridden;
  } catch {
    // already reported above
  }

  const stats = computeStats(readRecords(), { pack });
  const modes = config && resolveModes(process.env, config);
  // Counts only (calls, tokens), never what a customer said.
  const modelUsage = modes?.capabilities.nlu.status === "ok" ? getPlatform().llm.stats() : undefined;
  return (
    <AdminDashboard
      stats={stats}
      modes={modes}
      modelUsage={modelUsage}
      config={config}
      configError={configError}
      pack={pack}
      signedIn={adminProtected()}
      open={!adminProtected()}
      editor={config && <ConfigEditor initial={config} overridden={overridden} />}
    />
  );
}

import { agentAlive } from "./agentLink";
import { RUNTIME, type Runtime } from "./modes";

/** What this server can really do right now: the build's fixed abilities plus whether the voice agent has reported in. */
export const liveRuntime = (): Runtime => ({ ...RUNTIME, agentReachable: agentAlive() });

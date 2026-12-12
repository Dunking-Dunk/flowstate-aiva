import { notFound } from "next/navigation";
import { SimRoom } from "./SimRoom";

export const dynamic = "force-dynamic";

/** Developer-only simulated counter (see SimRoom.tsx). Not in a production run unless AIVA_SIM_ROOM=1 is set on purpose. */
export default function Page() {
  if (process.env.NODE_ENV === "production" && process.env.AIVA_SIM_ROOM !== "1") notFound();
  return <SimRoom />;
}

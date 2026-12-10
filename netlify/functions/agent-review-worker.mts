import type { Config } from "@netlify/functions";
import { runBenefactorReview } from "../../src/lib/agent/reviewCycle";

/**
 * Background Function (hasta 15 min reales en Netlify). Hace el trabajo
 * pesado de una revision: leer fuentes, hashear, llamar a Haiku/Sonnet,
 * generar propuestas. La dispara agent-review-scheduler.mts (cron) o
 * directamente el boton "Probar revision" del panel admin (triggeredBy
 * "manual", via fetch a esta misma ruta desde el Server Action).
 */
export default async (req: Request) => {
  const { programId, triggeredBy } = (await req.json()) as {
    programId: string;
    triggeredBy: "programada" | "manual";
  };
  await runBenefactorReview(programId, triggeredBy);
};

export const config: Config = {
  background: true,
  path: "/.netlify/functions/agent-review-worker",
};

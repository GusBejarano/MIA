import type { Config } from "@netlify/functions";
import { supabase } from "../../src/lib/mia/supabaseClient";

/**
 * Scheduled Function (cron, limite real de 30s en Netlify - DI-TECH-002 v2
 * seccion 3). Solo decide QUE benefactores ya cumplieron su review_frequency
 * desde last_reviewed_at; el trabajo pesado (leer fuentes, llamar a la IA)
 * lo hace agent-review-worker.mts (Background Function, hasta 15 min), que
 * esta funcion dispara por HTTP y no espera.
 */
export default async () => {
  const { data: programs } = await supabase
    .from("programs")
    .select("id, review_frequency, last_reviewed_at")
    .eq("review_active", true);

  const now = Date.now();
  const due = (programs ?? []).filter((p) => {
    if (!p.last_reviewed_at) return true;
    const elapsedMs = now - new Date(p.last_reviewed_at as string).getTime();
    const thresholdMs = p.review_frequency === "mensual" ? 30 * 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
    return elapsedMs >= thresholdMs;
  });

  // Ver nota en src/app/admin/vigilante/actions.ts: DEPLOY_PRIME_URL primero,
  // porque URL sola siempre apunta a produccion sin importar el contexto.
  const baseUrl = process.env.DEPLOY_PRIME_URL ?? process.env.URL ?? process.env.DEPLOY_URL;
  if (!baseUrl) {
    console.error("agent-review-scheduler: no hay URL de despliegue disponible para disparar el worker.");
    return new Response("sin URL de despliegue", { status: 500 });
  }

  for (const program of due) {
    await fetch(`${baseUrl}/.netlify/functions/agent-review-worker`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ programId: program.id, triggeredBy: "programada" }),
    }).catch((err) => console.error(`agent-review-scheduler: fallo al disparar worker para ${program.id}`, err));
  }

  return new Response(JSON.stringify({ disparados: due.length }), { status: 200 });
};

export const config: Config = {
  schedule: "@daily",
};

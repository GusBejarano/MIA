// Corre la reconciliacion completa de USB Cali (DI-TECH-002 v5, seccion 11.6 / correccion
// prompt seccion 7.3) - aprobada por el CEO tras la prueba de 10 beneficios. Reintenta
// hasta que ya no queden beneficios activos sin source_identity_key (un benefactor grande
// no reconcilia en una sola corrida, tope de 13 min por corrida - ver BD 1.2.3) o hasta el
// tope de seguridad de intentos.
import { supabase } from "../src/lib/mia/supabaseClient";
import { runBenefactorReview } from "../src/lib/agent/reviewCycle";

const USB_CALI_PROGRAM_ID = "86a07289-2bd3-4ca2-8e1f-8f9ff8f52322";
const MAX_ATTEMPTS = 8;

async function hasUnreconciledBenefits(): Promise<boolean> {
  const { count } = await supabase
    .from("benefits")
    .select("id", { count: "exact", head: true })
    .eq("source_program_id", USB_CALI_PROGRAM_ID)
    .eq("status", "activo")
    .is("source_identity_key", null);
  return (count ?? 0) > 0;
}

async function main() {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (!(await hasUnreconciledBenefits())) {
      console.log(`Ya no quedan beneficios sin reconciliar - terminado despues de ${attempt - 1} corrida(s).`);
      return;
    }
    console.log(`\n=== Corrida ${attempt} ===`);
    const runId = await runBenefactorReview(USB_CALI_PROGRAM_ID, "manual");
    const { data: run } = await supabase
      .from("agent_runs")
      .select("status, sources_reviewed, changes_detected, proposals_created, cost_usd, input_tokens, output_tokens, error_detail")
      .eq("id", runId)
      .single();
    console.log(`run_id=${runId}`, run);
  }
  console.log(`Tope de ${MAX_ATTEMPTS} intentos alcanzado - puede que queden beneficios sin reconciliar.`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});

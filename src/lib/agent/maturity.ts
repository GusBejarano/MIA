import { supabase } from "../mia/supabaseClient";
import { consolidateGlobalManualFromBenefactor } from "./globalManual";
import { loadBenefactorProfile } from "./profile";

const MATURITY_THRESHOLD_PCT = 90;
const RUNS_TO_CHECK = 2;

export type ReviewMaturity = { runId: string; approved: number; corrected: number; pct: number };

/** % de propuestas aprobadas SIN correccion, por las ultimas revisiones con contenido revisado (seccion 4). */
export async function getReviewMaturityHistory(programId: string): Promise<ReviewMaturity[]> {
  const { data: runs } = await supabase
    .from("agent_runs")
    .select("id, finished_at")
    .eq("program_id", programId)
    .not("finished_at", "is", null)
    .order("finished_at", { ascending: false })
    .limit(20);

  const history: ReviewMaturity[] = [];
  for (const run of runs ?? []) {
    const { data: proposals } = await supabase
      .from("agent_proposals")
      .select("status")
      .eq("run_id", run.id)
      .in("status", ["aprobada", "corregida_y_aprobada"]);
    const approved = (proposals ?? []).filter((p) => p.status === "aprobada").length;
    const corrected = (proposals ?? []).filter((p) => p.status === "corregida_y_aprobada").length;
    const reviewed = approved + corrected;
    if (reviewed === 0) continue;
    history.push({ runId: run.id as string, approved, corrected, pct: (approved / reviewed) * 100 });
    if (history.length >= RUNS_TO_CHECK) break;
  }
  return history;
}

/** El boton "Marcar como maduro" aparece cuando las ultimas 2 revisiones con contenido llegan a 90%. */
export async function shouldSuggestMature(programId: string): Promise<boolean> {
  const history = await getReviewMaturityHistory(programId);
  return history.length >= RUNS_TO_CHECK && history.every((h) => h.pct >= MATURITY_THRESHOLD_PCT);
}

export async function isBenefactorMature(programId: string): Promise<boolean> {
  const { data } = await supabase.from("benefactor_profile").select("is_mature").eq("program_id", programId).maybeSingle();
  return data?.is_mature === true;
}

/**
 * Decision del CEO (seccion 4) - marca el benefactor como maduro y consolida sus lecciones
 * GLOBALES en una nueva version del manual global. Nunca se dispara automaticamente.
 */
export async function markBenefactorMature(
  programId: string,
  programName: string,
  adminUserId: string
): Promise<{ costUsd: number }> {
  const profile = await loadBenefactorProfile(programId);
  const globalCorrections = profile.correction_examples.filter((c) => c.scope === "global");

  const { costUsd } = await consolidateGlobalManualFromBenefactor(programId, programName, globalCorrections, adminUserId);

  await supabase.from("benefactor_profile").upsert(
    {
      program_id: programId,
      profile,
      is_mature: true,
      marked_mature_at: new Date().toISOString(),
      marked_mature_by: adminUserId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "program_id" }
  );

  return { costUsd };
}

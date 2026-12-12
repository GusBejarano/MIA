import { supabase } from "../mia/supabaseClient";
import { resummarizeProfile } from "./claudeAgentClient";
import { CORRECTION_EXAMPLES_MAX, type BenefactorProfileData, type CorrectionScope, type SiteMap } from "./types";

const EMPTY_PROFILE: BenefactorProfileData = { extraction_notes: "", known_patterns: {}, correction_examples: [] };
const RESUMMARIZE_EVERY_N_CORRECTIONS = 5;

export async function loadBenefactorProfile(programId: string): Promise<BenefactorProfileData> {
  const { data } = await supabase
    .from("benefactor_profile")
    .select("profile")
    .eq("program_id", programId)
    .maybeSingle();
  if (!data) return EMPTY_PROFILE;
  const profile = data.profile as Partial<BenefactorProfileData>;
  return {
    extraction_notes: profile.extraction_notes ?? "",
    known_patterns: profile.known_patterns ?? {},
    correction_examples: profile.correction_examples ?? [],
    site_map: profile.site_map,
  };
}

/** Lee site_map (seccion 9.3) sin pasar por el tipo angosto de loadBenefactorProfile. */
export async function loadSiteMap(programId: string): Promise<SiteMap | null> {
  const profile = await loadBenefactorProfile(programId);
  return profile.site_map ?? null;
}

/** Guarda site_map preservando el resto del perfil (extraction_notes, correction_examples, etc.). */
export async function saveSiteMap(programId: string, siteMap: SiteMap): Promise<void> {
  const current = await loadBenefactorProfile(programId);
  const updated: BenefactorProfileData = { ...current, site_map: siteMap };
  const version = await currentVersion(programId);
  await supabase.from("benefactor_profile").upsert(
    { program_id: programId, profile: updated, version: Math.max(version, 1), updated_at: new Date().toISOString() },
    { onConflict: "program_id" }
  );
}

async function currentVersion(programId: string): Promise<number> {
  const { data } = await supabase
    .from("benefactor_profile")
    .select("version")
    .eq("program_id", programId)
    .maybeSingle();
  return data?.version ?? 0;
}

/**
 * Sugerencia de alcance para una correccion (DI-TECH-002 v5, seccion 4) - el humano que
 * corrige confirma o cambia esta sugerencia, nunca se aplica sin su confirmacion. Regla
 * simple sin IA: una correccion de "title" casi siempre es del contrato general (GLOBAL,
 * ej. "no pongas el texto del descuento como titulo"); el resto suele ser una particularidad
 * de como ESTE benefactor presenta su informacion.
 */
export function suggestCorrectionScope(campo: string): CorrectionScope {
  return campo === "title" || campo === "merchantName" ? "global" : "benefactor";
}

/**
 * Guarda una correccion puntual de "Corregir y aprobar" y, cada N correcciones,
 * dispara una sola llamada a Sonnet 5.5 para reescribir extraction_notes
 * (no se le va agregando texto sin control - ver DI-TECH-002 v2 seccion 2.9).
 */
export async function recordCorrection(
  programId: string,
  correction: { campo: string; antes: string; despues: string; scope: CorrectionScope }
): Promise<{ costUsd: number }> {
  const current = await loadBenefactorProfile(programId);
  const examples = [...current.correction_examples, correction].slice(-CORRECTION_EXAMPLES_MAX);

  let notes = current.extraction_notes;
  let costUsd = 0;
  let version = await currentVersion(programId);
  const shouldResummarize = examples.length % RESUMMARIZE_EVERY_N_CORRECTIONS === 0;
  if (shouldResummarize) {
    const result = await resummarizeProfile({ currentNotes: current.extraction_notes, newCorrections: examples });
    notes = result.notes;
    costUsd = result.costUsd;
    version += 1;
  }

  const updated: BenefactorProfileData = { ...current, extraction_notes: notes, correction_examples: examples };

  await supabase.from("benefactor_profile").upsert(
    {
      program_id: programId,
      profile: updated,
      version: Math.max(version, 1),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "program_id" }
  );

  return { costUsd };
}

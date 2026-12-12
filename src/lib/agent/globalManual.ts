import { supabase } from "../mia/supabaseClient";
import { consolidateGlobalManual } from "./claudeAgentClient";
import type { CorrectionScope, GlobalManualVersion } from "./types";

type GlobalManualRow = {
  id: string;
  version: number;
  rules: string;
  examples: GlobalManualVersion["examples"];
  contributed_by_program_id: string | null;
  contributed_by_program_name: string | null;
  changelog: string;
  created_at: string;
};

function toVersion(row: GlobalManualRow): GlobalManualVersion {
  return {
    id: row.id,
    version: row.version,
    rules: row.rules,
    examples: row.examples ?? [],
    contributedByProgramId: row.contributed_by_program_id,
    contributedByProgramName: row.contributed_by_program_name,
    changelog: row.changelog,
    createdAt: row.created_at,
  };
}

/** La version vigente es siempre la de mayor "version" - usada en cada extraccion (seccion 4). */
export async function loadCurrentGlobalManual(): Promise<GlobalManualVersion | null> {
  const { data } = await supabase
    .from("agent_global_manual")
    .select("*")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? toVersion(data as GlobalManualRow) : null;
}

export async function listGlobalManualVersions(): Promise<GlobalManualVersion[]> {
  const { data } = await supabase.from("agent_global_manual").select("*").order("version", { ascending: false });
  return (data ?? []).map((row) => toVersion(row as GlobalManualRow));
}

/**
 * Revertir (seccion 4) - nunca se borra una version, se inserta una nueva que COPIA el
 * contenido de la elegida, dejando registro en el changelog.
 */
export async function revertGlobalManualTo(versionId: string, adminUserId: string): Promise<void> {
  const { data: target } = await supabase.from("agent_global_manual").select("*").eq("id", versionId).single();
  if (!target) throw new Error("Version del manual global no encontrada.");

  const current = await loadCurrentGlobalManual();
  const nextVersion = (current?.version ?? 0) + 1;

  await supabase.from("agent_global_manual").insert({
    version: nextVersion,
    rules: target.rules,
    examples: target.examples,
    contributed_by_program_id: target.contributed_by_program_id,
    contributed_by_program_name: target.contributed_by_program_name,
    changelog: `Revertido a v${target.version} por decision del CEO.`,
    created_by: adminUserId,
  });
}

/**
 * Al marcar un benefactor como maduro (boton del CEO), consolida sus lecciones GLOBALES
 * en una nueva version del manual (seccion 4) - solo entonces, nunca automaticamente.
 */
export async function consolidateGlobalManualFromBenefactor(
  programId: string,
  programName: string,
  globalCorrections: { campo: string; antes: string; despues: string; scope: CorrectionScope }[],
  adminUserId: string
): Promise<{ costUsd: number }> {
  const current = await loadCurrentGlobalManual();
  const currentRules = current?.rules ?? "";
  const currentExamples = current?.examples ?? [];

  const { data: approvedWithoutCorrection } = await supabase
    .from("agent_proposals")
    .select("proposed_data")
    .eq("program_id", programId)
    .eq("status", "aprobada")
    .in("proposal_type", ["nuevo", "cambio", "confirmar"])
    .order("reviewed_at", { ascending: false })
    .limit(20);

  const candidateExamples: GlobalManualVersion["examples"] = [
    ...currentExamples,
    ...(approvedWithoutCorrection ?? []).map((p) => {
      const d = p.proposed_data as Record<string, unknown>;
      return {
        merchantName: String(d.merchantName ?? ""),
        title: String(d.title ?? ""),
        category: (d.category as string) ?? null,
        conditions: (d.conditions as string) ?? null,
        redemptionInstructions: (d.redemptionInstructions as string) ?? null,
        city: (d.city as string) ?? null,
      };
    }),
  ];

  const result = await consolidateGlobalManual({
    currentRules,
    globalLessons: globalCorrections.filter((c) => c.scope === "global"),
    candidateExamples,
    programName,
  });

  const nextVersion = (current?.version ?? 0) + 1;
  await supabase.from("agent_global_manual").insert({
    version: nextVersion,
    rules: result.rules,
    examples: result.examples,
    contributed_by_program_id: programId,
    contributed_by_program_name: programName,
    changelog: `Consolidado al marcar "${programName}" como maduro.`,
    created_by: adminUserId,
  });

  return { costUsd: result.costUsd };
}

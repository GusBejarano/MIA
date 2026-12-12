import { supabase } from "../mia/supabaseClient";
import { otrosCategoryId, findCategoryEquivalence } from "./categories";
import { recordCorrection } from "./profile";

type ProposalRow = {
  id: string;
  program_id: string;
  proposal_type: "nuevo" | "cambio" | "por_vencer" | "inactivar" | "confirmar";
  benefit_id: string | null;
  merchant_id: string | null;
  proposed_data: Record<string, unknown>;
  previous_data: Record<string, unknown> | null;
  source_snapshot_id: string;
  status: string;
};

async function loadProposal(proposalId: string): Promise<ProposalRow> {
  const { data, error } = await supabase.from("agent_proposals").select("*").eq("id", proposalId).single();
  if (error || !data) throw new Error(`Propuesta no encontrada: ${error?.message}`);
  return data as ProposalRow;
}

async function resolveOriginalSourceUrl(benefitId: string, sourceSnapshotId: string): Promise<string | null> {
  const { data: snapshot } = await supabase
    .from("benefactor_source_snapshots")
    .select("source_id")
    .eq("id", sourceSnapshotId)
    .single();
  if (!snapshot) return null;

  const { data: source } = await supabase
    .from("benefactor_sources")
    .select("mechanism, url, is_public")
    .eq("id", snapshot.source_id)
    .single();
  if (!source) return null;

  if (source.mechanism === "pagina_publica") return source.url as string | null;
  if (source.mechanism === "documento_cargado" && source.is_public) {
    // Ruta interna de la app - resuelve una URL firmada de Storage al visitarse
    // (ver src/app/beneficios/[benefitId]/condiciones-oficiales/route.ts). Nunca
    // se expone storage_path directo, el bucket es privado.
    return `/beneficios/${benefitId}/condiciones-oficiales`;
  }
  return null;
}

async function resolveMerchantId(programId: string, data: Record<string, unknown>): Promise<string> {
  if (data.merchant_id) return data.merchant_id as string;
  const merchantName = (data.merchantName as string) ?? (data.title as string);
  const { data: existing } = await supabase
    .from("merchants")
    .select("id")
    .ilike("name", merchantName)
    .is("merged_into", null)
    .maybeSingle();
  if (existing) return existing.id as string;

  const categoryMatch = (await findCategoryEquivalence(programId, (data.category as string) ?? null)) ?? (await otrosCategoryId());
  const { data: created, error } = await supabase
    .from("merchants")
    .insert({ name: merchantName, mia_category_id: categoryMatch })
    .select("id")
    .single();
  if (error || !created) throw new Error(`No se pudo crear el comercio: ${error?.message}`);
  return created.id as string;
}

async function applyBenefitUpsert(
  proposal: ProposalRow,
  finalData: Record<string, unknown>,
  sourceId: string
): Promise<string> {
  // La reconciliacion inicial (DI-TECH-002 v4) ya resolvio el comercio correcto por pg_trgm -
  // puede no coincidir textualmente con proposed_data.merchantName (esa es justo la razon por
  // la que hizo falta matching difuso), asi que si la propuesta ya trae merchant_id no se
  // vuelve a derivar por nombre exacto (resolveMerchantId podria no encontrarlo y crear un
  // comercio duplicado).
  const merchantId = proposal.merchant_id ?? (await resolveMerchantId(proposal.program_id, finalData));

  // Un "cambio"/"confirmar" puede venir de una fuente mas acotada que la que origino el dato
  // actual (ej. el flyer de un solo comercio no repite categoria/direccion que si tenia la
  // pagina general) - un campo que la extraccion no trajo (null) NUNCA borra lo que ya habia
  // en el catalogo (regla "nunca borres informacion", DI-TECH-002 v5 seccion 1). Solo "nuevo"
  // no tiene fila previa de la cual conservar nada.
  let existing: Record<string, unknown> | null = null;
  if (proposal.proposal_type !== "nuevo" && proposal.benefit_id) {
    const { data } = await supabase
      .from("benefits")
      .select("title, category, conditions, redemption_instructions, valid_until, address, city, image_url")
      .eq("id", proposal.benefit_id)
      .maybeSingle();
    existing = data ?? null;
  }

  const payload = {
    source_program_id: proposal.program_id,
    merchant_id: merchantId,
    title: (finalData.title as string) ?? (existing?.title as string),
    category: (finalData.category as string) ?? (existing?.category as string) ?? "",
    conditions: (finalData.conditions as string) ?? (existing?.conditions as string) ?? null,
    redemption_instructions: (finalData.redemptionInstructions as string) ?? (existing?.redemption_instructions as string) ?? null,
    valid_until: (finalData.valid_until as string) ?? (existing?.valid_until as string) ?? null,
    address: (finalData.address as string) ?? (existing?.address as string) ?? null,
    city: (finalData.city as string) ?? (existing?.city as string) ?? null,
    image_url: (finalData.merchantImageUrl as string) ?? (existing?.image_url as string) ?? undefined,
    source_identity_key: (finalData.source_identity_key as string) ?? null,
    verified_at: new Date().toISOString(),
    consecutive_absences: 0,
    last_confirmed_source_id: sourceId,
    status: "activo",
  };

  if (proposal.proposal_type === "nuevo") {
    const { data: created, error } = await supabase.from("benefits").insert(payload).select("id").single();
    if (error || !created) throw new Error(`No se pudo crear el beneficio: ${error?.message}`);
    return created.id as string;
  }

  if (!proposal.benefit_id) throw new Error("Propuesta de cambio sin benefit_id.");
  const { error } = await supabase.from("benefits").update(payload).eq("id", proposal.benefit_id);
  if (error) throw new Error(`No se pudo actualizar el beneficio: ${error.message}`);
  return proposal.benefit_id;
}

export async function approveProposal(proposalId: string, adminUserId: string): Promise<void> {
  const proposal = await loadProposal(proposalId);
  await applyProposal(proposal, proposal.proposed_data, "aprobada", adminUserId);
}

/** corrections: lista de {campo, antes, despues, scope} - lo que el humano cambio respecto a proposed_data, y si la leccion es global o solo de este benefactor (confirmado por el humano, DI-TECH-002 v5 seccion 4). */
export async function correctAndApproveProposal(
  proposalId: string,
  adminUserId: string,
  correctedData: Record<string, unknown>,
  corrections: { campo: string; antes: string; despues: string; scope: "global" | "benefactor" }[]
): Promise<void> {
  const proposal = await loadProposal(proposalId);
  await applyProposal(proposal, correctedData, "corregida_y_aprobada", adminUserId);
  for (const correction of corrections) {
    await recordCorrection(proposal.program_id, correction);
  }
}

/** "Aprobar seleccionados" (vista previa, grupo confirmar) - una propuesta que falle no bloquea las demas. */
export async function approveProposalsInBulk(
  proposalIds: string[],
  adminUserId: string
): Promise<{ id: string; ok: boolean; error?: string }[]> {
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const id of proposalIds) {
    try {
      await approveProposal(id, adminUserId);
      results.push({ id, ok: true });
    } catch (err) {
      results.push({ id, ok: false, error: err instanceof Error ? err.message : "Error desconocido" });
    }
  }
  return results;
}

export async function rejectProposal(proposalId: string, adminUserId: string): Promise<void> {
  await supabase
    .from("agent_proposals")
    .update({ status: "rechazada", reviewed_by: adminUserId, reviewed_at: new Date().toISOString() })
    .eq("id", proposalId);
}

async function applyProposal(
  proposal: ProposalRow,
  finalData: Record<string, unknown>,
  finalStatus: "aprobada" | "corregida_y_aprobada",
  adminUserId: string
): Promise<void> {
  if (proposal.status !== "pendiente") throw new Error("Esta propuesta ya fue revisada.");

  const { data: snapshot } = await supabase
    .from("benefactor_source_snapshots")
    .select("source_id")
    .eq("id", proposal.source_snapshot_id)
    .single();
  const sourceId = snapshot?.source_id as string;

  if (proposal.proposal_type === "nuevo" || proposal.proposal_type === "cambio" || proposal.proposal_type === "confirmar") {
    const benefitId = await applyBenefitUpsert(proposal, finalData, sourceId);
    const originalSourceUrl = await resolveOriginalSourceUrl(benefitId, proposal.source_snapshot_id);
    await supabase.from("benefits").update({ original_source_url: originalSourceUrl }).eq("id", benefitId);
  } else if (proposal.proposal_type === "inactivar") {
    if (!proposal.benefit_id) throw new Error("Propuesta de inactivar sin benefit_id.");
    await supabase.from("benefits").update({ status: "inactivo" }).eq("id", proposal.benefit_id);
  } else if (proposal.proposal_type === "por_vencer") {
    // No modifica el beneficio - crea una tarea de seguimiento (admin_tasks/admin_task_benefits ya existentes).
    // city es NOT NULL en admin_tasks - se toma la del propio beneficio. assigned_to tambien es NOT NULL -
    // se asigna a quien aprobo la propuesta, reasignable despues desde /admin/tasks como cualquier otra tarea.
    if (!proposal.benefit_id) throw new Error("Propuesta por_vencer sin benefit_id.");
    const { data: benefit } = await supabase.from("benefits").select("city").eq("id", proposal.benefit_id).single();

    const { data: task, error } = await supabase
      .from("admin_tasks")
      .insert({
        program_id: proposal.program_id,
        city: benefit?.city ?? "nacional",
        category: "seguimiento_vencimiento",
        status: "activa",
        created_by: adminUserId,
        assigned_to: adminUserId,
      })
      .select("id")
      .single();
    if (error || !task) throw new Error(`No se pudo crear la tarea de seguimiento: ${error?.message}`);
    await supabase.from("admin_task_benefits").insert({ task_id: task.id, benefit_id: proposal.benefit_id });
  }

  await supabase
    .from("agent_proposals")
    .update({ status: finalStatus, reviewed_by: adminUserId, reviewed_at: new Date().toISOString() })
    .eq("id", proposal.id);
}

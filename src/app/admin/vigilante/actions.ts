"use server";

import { revalidatePath } from "next/cache";
import { requireAdminRole } from "@/lib/admin/guards";
import { supabase } from "@/lib/mia/supabaseClient";
import { approveProposal, approveProposalsInBulk, correctAndApproveProposal, rejectProposal } from "@/lib/agent/proposalActions";
import { runBenefactorReview } from "@/lib/agent/reviewCycle";
import { listGlobalManualVersions, revertGlobalManualTo } from "@/lib/agent/globalManual";
import { getReviewMaturityHistory, markBenefactorMature, shouldSuggestMature } from "@/lib/agent/maturity";

async function triggerBackgroundWorker(
  programId: string,
  triggeredBy: "programada" | "manual"
): Promise<{ ok: true } | { ok: false; error: string }> {
  // DEPLOY_PRIME_URL respeta el subdominio de branch (dev.descuentosinteligentes.com)
  // y en produccion es igual a URL. `URL` por si sola SIEMPRE apunta al dominio de
  // produccion sin importar el contexto, asi que no puede ir primero: en un branch
  // deploy terminaria llamando a produccion (donde esta funcion no existe aun).
  const baseUrl = process.env.DEPLOY_PRIME_URL ?? process.env.URL ?? process.env.DEPLOY_URL;
  if (!baseUrl) {
    // Sin entorno de Netlify (dev local, npm run dev) - corre en el mismo
    // proceso. En produccion/Netlify, esto siempre dispara la Background
    // Function real (hasta 15 min) en vez de bloquear la respuesta.
    await runBenefactorReview(programId, triggeredBy);
    return { ok: true };
  }
  try {
    const res = await fetch(`${baseUrl}/.netlify/functions/agent-review-worker`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ programId, triggeredBy }),
    });
    if (!res.ok) {
      return { ok: false, error: `No se pudo disparar la revisión (${baseUrl}): HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `No se pudo contactar al worker (${baseUrl}): ${message}` };
  }
}

export async function triggerManualReviewAction(
  programId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdminRole();
  const result = await triggerBackgroundWorker(programId, "manual");
  revalidatePath("/admin/vigilante");
  return result;
}

export async function approveProposalAction(proposalId: string): Promise<void> {
  const admin = await requireAdminRole();
  await approveProposal(proposalId, admin.id);
  revalidatePath("/admin/vigilante");
}

export async function approveProposalsBulkAction(
  proposalIds: string[]
): Promise<{ id: string; ok: boolean; error?: string }[]> {
  const admin = await requireAdminRole();
  const results = await approveProposalsInBulk(proposalIds, admin.id);
  revalidatePath("/admin/vigilante");
  return results;
}

export async function correctAndApproveProposalAction(
  proposalId: string,
  correctedData: Record<string, unknown>,
  corrections: { campo: string; antes: string; despues: string; scope: "global" | "benefactor" }[]
): Promise<void> {
  const admin = await requireAdminRole();
  await correctAndApproveProposal(proposalId, admin.id, correctedData, corrections);
  revalidatePath("/admin/vigilante");
}

/** DI-TECH-002 v5, seccion 4 - % de aprobadas sin correccion en las ultimas revisiones, y si ya se puede sugerir "Marcar como maduro". */
export async function getBenefactorMaturityAction(
  programId: string
): Promise<{ history: { runId: string; approved: number; corrected: number; pct: number }[]; suggestMature: boolean }> {
  await requireAdminRole();
  const [history, suggestMature] = await Promise.all([getReviewMaturityHistory(programId), shouldSuggestMature(programId)]);
  return { history, suggestMature };
}

/** Boton "Marcar como maduro" - decision del CEO, consolida las lecciones globales del benefactor en una nueva version del manual. */
export async function markBenefactorMatureAction(programId: string, programName: string): Promise<void> {
  const admin = await requireAdminRole();
  await markBenefactorMature(programId, programName, admin.id);
  revalidatePath("/admin/vigilante");
}

export async function listGlobalManualVersionsAction() {
  await requireAdminRole();
  return listGlobalManualVersions();
}

export async function revertGlobalManualAction(versionId: string): Promise<void> {
  const admin = await requireAdminRole();
  await revertGlobalManualTo(versionId, admin.id);
  revalidatePath("/admin/vigilante");
}

export async function rejectProposalAction(proposalId: string): Promise<void> {
  const admin = await requireAdminRole();
  await rejectProposal(proposalId, admin.id);
  revalidatePath("/admin/vigilante");
}

export async function createBenefactorSourceAction(input: {
  programId: string;
  mechanism: "pagina_publica" | "documento_cargado";
  url: string | null;
  storagePath: string | null;
  isPublic: boolean;
  label: string | null;
  explore?: boolean;
}): Promise<void> {
  await requireAdminRole();
  const { error } = await supabase.from("benefactor_sources").insert({
    program_id: input.programId,
    mechanism: input.mechanism,
    url: input.url,
    storage_path: input.storagePath,
    is_public: input.isPublic,
    label: input.label,
    explore: input.mechanism === "pagina_publica" ? Boolean(input.explore) : false,
  });
  if (error) throw new Error(`No se pudo crear la fuente: ${error.message}`);
  revalidatePath("/admin/vigilante");
}

export async function updateExploreSettingsAction(
  sourceId: string,
  settings: {
    explore: boolean;
    exploreMaxPages: number;
    exploreMaxPdfMb: number;
    explorePauseMs: number;
    exploreCostCapUsd: number;
    exploreFrequency: "semanal" | "mensual";
  }
): Promise<void> {
  await requireAdminRole();
  await supabase
    .from("benefactor_sources")
    .update({
      explore: settings.explore,
      explore_max_pages: settings.exploreMaxPages,
      explore_max_pdf_mb: settings.exploreMaxPdfMb,
      explore_pause_ms: settings.explorePauseMs,
      explore_cost_cap_usd: settings.exploreCostCapUsd,
      explore_frequency: settings.exploreFrequency,
    })
    .eq("id", sourceId);
  revalidatePath("/admin/vigilante");
}

/** Fuerza una re-exploracion completa (seccion 9.4), ignorando explore_frequency/last_explored_at. */
export async function explorarDeNuevoAction(
  sourceId: string,
  programId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdminRole();
  await supabase.from("benefactor_sources").update({ last_explored_at: null }).eq("id", sourceId);
  const result = await triggerBackgroundWorker(programId, "manual");
  revalidatePath("/admin/vigilante");
  return result;
}

export async function toggleSourceActiveAction(sourceId: string, isActive: boolean): Promise<void> {
  await requireAdminRole();
  await supabase.from("benefactor_sources").update({ is_active: isActive }).eq("id", sourceId);
  revalidatePath("/admin/vigilante");
}

export async function updateReviewFrequencyAction(
  programId: string,
  frequency: "semanal" | "mensual",
  reviewActive: boolean
): Promise<void> {
  await requireAdminRole();
  await supabase
    .from("programs")
    .update({ review_frequency: frequency, review_active: reviewActive })
    .eq("id", programId);
  revalidatePath("/admin/vigilante");
}

export async function reclassifyMerchantCategoryAction(merchantId: string, miaCategoryId: string): Promise<void> {
  const admin = await requireAdminRole();
  await supabase
    .from("merchants")
    .update({
      mia_category_id: miaCategoryId,
      mia_category_set_by: admin.id,
      mia_category_set_at: new Date().toISOString(),
    })
    .eq("id", merchantId);
  revalidatePath("/admin/vigilante");
}

export async function uploadDocumentoCargadoAction(formData: FormData): Promise<{ storagePath: string }> {
  await requireAdminRole();
  const file = formData.get("file") as File;
  const programId = formData.get("programId") as string;
  if (!file) throw new Error("Falta el archivo.");

  const storagePath = `${programId}/${Date.now()}-${file.name}`;
  const { error } = await supabase.storage
    .from("benefactor-sources")
    .upload(storagePath, await file.arrayBuffer(), { contentType: file.type });
  if (error) throw new Error(`No se pudo subir el documento: ${error.message}`);
  return { storagePath };
}

import { supabase } from "@/lib/mia/supabaseClient";
import { loadSiteMap as loadSiteMapFromProfile } from "@/lib/agent/profile";
import type { SiteMap } from "@/lib/agent/types";
import { getBenefitFull } from "@/lib/admin/catalog";
import { toPreviewMessage } from "../previewMessage";
import type { DetailSheetMessage } from "@/lib/mia/uiMessages";

export type ProgramRow = {
  id: string;
  name: string;
  review_frequency: "semanal" | "mensual";
  review_active: boolean;
  last_reviewed_at: string | null;
};

export type SourceRow = {
  id: string;
  program_id: string;
  mechanism: "pagina_publica" | "documento_cargado";
  url: string | null;
  storage_path: string | null;
  is_public: boolean;
  label: string | null;
  is_active: boolean;
  explore: boolean;
  parent_source_id: string | null;
  discovered_via_url: string | null;
  is_pdf: boolean;
  explore_max_pages: number;
  explore_max_pdf_mb: number;
  explore_pause_ms: number;
  explore_cost_cap_usd: number;
  explore_frequency: "semanal" | "mensual";
  last_explored_at: string | null;
};

export type RunRow = {
  id: string;
  program_id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  triggered_by: string;
  sources_reviewed: number;
  changes_detected: number;
  proposals_created: number;
  // Postgres "numeric" vuelve como string via PostgREST (evita perder precision
  // en JS); se convierte con Number() en el punto de uso, nunca aqui.
  cost_usd: string | number;
  error_detail: string | null;
};

export type ProposalRow = {
  id: string;
  program_id: string;
  proposal_type: "nuevo" | "cambio" | "por_vencer" | "inactivar" | "confirmar";
  benefit_id: string | null;
  merchant_id: string | null;
  proposed_data: Record<string, unknown>;
  previous_data: Record<string, unknown> | null;
  confidence: "alto" | "medio" | "bajo";
  confidence_reason: string;
  source_snapshot_id: string;
  status: string;
  created_at: string;
};

export type MiaCategoryRow = { id: string; name: string; slug: string; sort_order: number };

export type MerchantEnOtrosRow = {
  id: string;
  name: string;
  mia_category_set_by: string | null;
  mia_category_set_at: string | null;
};

export async function loadPrograms(): Promise<ProgramRow[]> {
  const { data } = await supabase
    .from("programs")
    .select("id, name, review_frequency, review_active, last_reviewed_at")
    .order("name");
  return (data ?? []) as ProgramRow[];
}

export async function loadSources(): Promise<SourceRow[]> {
  const { data } = await supabase.from("benefactor_sources").select("*").order("created_at", { ascending: false });
  return (data ?? []) as SourceRow[];
}

export async function loadRuns(): Promise<RunRow[]> {
  const { data } = await supabase
    .from("agent_runs")
    .select("id, program_id, started_at, finished_at, status, triggered_by, sources_reviewed, changes_detected, proposals_created, cost_usd, error_detail")
    .order("started_at", { ascending: false })
    .limit(50);
  return (data ?? []) as RunRow[];
}

export async function loadPendingProposals(): Promise<ProposalRow[]> {
  const { data } = await supabase
    .from("agent_proposals")
    .select("*")
    .eq("status", "pendiente")
    .order("created_at", { ascending: false });
  return (data ?? []) as ProposalRow[];
}

export async function loadMiaCategories(): Promise<MiaCategoryRow[]> {
  const { data } = await supabase.from("mia_categories").select("id, name, slug, sort_order").order("sort_order");
  return (data ?? []) as MiaCategoryRow[];
}

export async function loadMerchantsEnOtros(): Promise<MerchantEnOtrosRow[]> {
  const { data: otros } = await supabase.from("mia_categories").select("id").eq("slug", "otros").single();
  if (!otros) return [];
  const { data } = await supabase
    .from("merchants")
    .select("id, name, mia_category_set_by, mia_category_set_at")
    .eq("mia_category_id", otros.id)
    .is("merged_into", null)
    .order("name");
  return (data ?? []) as MerchantEnOtrosRow[];
}

export async function loadSiteMap(programId: string): Promise<SiteMap | null> {
  return loadSiteMapFromProfile(programId);
}

/**
 * Foto para la vista previa con tarjetas (DI-TECH-002 v5, seccion 5.1): primero
 * merchants.image_url (el comercio ya puede tener logo cargado de antes), si no
 * benefits.image_url del beneficio existente (propuestas "cambio"/"confirmar").
 */
export async function loadProposalPhotoMap(proposals: ProposalRow[]): Promise<Record<string, string | null>> {
  const merchantIds = [...new Set(proposals.map((p) => p.merchant_id).filter((id): id is string => Boolean(id)))];
  const benefitIds = [...new Set(proposals.map((p) => p.benefit_id).filter((id): id is string => Boolean(id)))];

  const [{ data: merchants }, { data: benefits }] = await Promise.all([
    merchantIds.length > 0
      ? supabase.from("merchants").select("id, image_url").in("id", merchantIds)
      : Promise.resolve({ data: [] as { id: string; image_url: string | null }[] }),
    benefitIds.length > 0
      ? supabase.from("benefits").select("id, image_url").in("id", benefitIds)
      : Promise.resolve({ data: [] as { id: string; image_url: string | null }[] }),
  ]);

  const merchantImageById = new Map((merchants ?? []).map((m) => [m.id, m.image_url]));
  const benefitImageById = new Map((benefits ?? []).map((b) => [b.id, b.image_url]));

  const map: Record<string, string | null> = {};
  for (const p of proposals) {
    const fromMerchant = p.merchant_id ? merchantImageById.get(p.merchant_id) : null;
    const fromBenefit = p.benefit_id ? benefitImageById.get(p.benefit_id) : null;
    map[p.id] = fromMerchant ?? fromBenefit ?? null;
  }
  return map;
}

/**
 * Tarjeta "actual" real (DI-TECH-002 v5, seccion 5.1) para propuestas con benefit_id
 * (cambio/confirmar/inactivar) - reusa el adaptador YA aprobado (toPreviewMessage, el
 * mismo que usa el "preview Usuario Final" de CatalogExplorer), nunca una copia.
 */
export async function loadCurrentBenefitMessages(proposals: ProposalRow[]): Promise<Record<string, DetailSheetMessage | null>> {
  const benefitIds = [...new Set(proposals.map((p) => p.benefit_id).filter((id): id is string => Boolean(id)))];
  const entries = await Promise.all(
    benefitIds.map(async (id) => {
      const benefit = await getBenefitFull(id);
      return [id, benefit ? toPreviewMessage(benefit, []) : null] as const;
    })
  );
  return Object.fromEntries(entries);
}

export type UnreconciledBenefitRow = { id: string; title: string; category: string | null; program_id: string };

/**
 * "No encontrado en la fuente" (correccion DI-TECH-S1.2, 2026-12-11, seccion 1): beneficios
 * activos que la reconciliacion inicial todavia no pudo emparejar con ningun hallazgo -
 * PROHIBIDO generar una propuesta "inactivar" para esto (ver reviewCycle.ts). Es solo
 * informativo (nunca se persiste como propuesta): se calcula en vivo contra benefits, nunca
 * se vuelve accionable aqui - si alguna vez amerita inactivarse, es la regla de ausencias
 * normal (applyAbsenceRules) la que lo propone, despues de que el beneficio ya este
 * reconciliado.
 */
export async function loadUnreconciledBenefits(): Promise<UnreconciledBenefitRow[]> {
  // source_identity_key solo se escribe en benefits cuando un humano APRUEBA una propuesta
  // (el agente nunca cambia el catalogo solo) - asi que un beneficio con una propuesta
  // "cambio"/"confirmar" pendiente TODAVIA tiene source_identity_key null, igual que uno
  // genuinamente no encontrado. Hay que excluir los que ya tienen una propuesta pendiente
  // (de cualquier tipo) para no mostrarlos dos veces como si no se hubieran encontrado.
  const { data: pending } = await supabase.from("agent_proposals").select("benefit_id").eq("status", "pendiente").not("benefit_id", "is", null);
  const pendingBenefitIds = [...new Set((pending ?? []).map((p) => p.benefit_id as string))];

  let query = supabase.from("benefits").select("id, title, category, source_program_id").eq("status", "activo").is("source_identity_key", null);
  if (pendingBenefitIds.length > 0) query = query.not("id", "in", `(${pendingBenefitIds.join(",")})`);
  const { data } = await query.order("title");

  return ((data ?? []) as { id: string; title: string; category: string | null; source_program_id: string }[]).map((b) => ({
    id: b.id,
    title: b.title,
    category: b.category,
    program_id: b.source_program_id,
  }));
}

export async function resolveSourceUrlForSnapshot(sourceSnapshotId: string): Promise<string | null> {
  const { data: snapshot } = await supabase
    .from("benefactor_source_snapshots")
    .select("source_id")
    .eq("id", sourceSnapshotId)
    .maybeSingle();
  if (!snapshot) return null;
  const { data: source } = await supabase
    .from("benefactor_sources")
    .select("mechanism, url, label")
    .eq("id", snapshot.source_id)
    .maybeSingle();
  if (!source) return null;
  return source.mechanism === "pagina_publica" ? (source.url as string | null) : (source.label as string | null);
}

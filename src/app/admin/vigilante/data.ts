import { supabase } from "@/lib/mia/supabaseClient";
import { loadSiteMap as loadSiteMapFromProfile } from "@/lib/agent/profile";
import type { SiteMap } from "@/lib/agent/types";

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

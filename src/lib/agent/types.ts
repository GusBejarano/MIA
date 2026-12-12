export type SourceMechanism = "pagina_publica" | "documento_cargado";

export type BenefactorSource = {
  id: string;
  program_id: string;
  mechanism: SourceMechanism;
  url: string | null;
  storage_path: string | null;
  is_public: boolean;
  label: string | null;
  is_active: boolean;
  // Agente explorador (DI-TECH-002 v3, seccion 9) - solo aplican a pagina_publica.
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

export type FetchedSource =
  | {
      ok: true;
      /** Texto limpio (pagina_publica HTML) o null (PDF - documento_cargado o pagina_publica que resulto ser un PDF). */
      cleanedText: string | null;
      /** Bytes del documento, para documento_cargado o una pagina_publica que resulto ser un PDF. */
      documentBytes: Buffer | null;
      /** Lo que se hashea: cleanedText si hay, si no documentBytes. */
      hashInput: Buffer;
      /** Para guardar en benefactor_source_snapshots.raw_content (recortado). */
      rawContentForSnapshot: string | null;
      /** Enlaces al mismo dominio encontrados en la pagina (solo HTML, [] en PDF). */
      links: { url: string; anchorText: string }[];
    }
  | { ok: false; error: string };

/** Clasificacion de una pagina durante una exploracion guiada por IA (seccion 9.2). */
export type PageClassification = "tiene_beneficios" | "lleva_a_beneficios" | "descartar";

export type ExplorationClassificationResult = {
  classification: PageClassification;
  discardReason: string | null;
  linksToFollow: { url: string; reason: string }[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

export type SiteMapPageEntry = { source_id: string; url: string; discovered_via_url: string };
export type SiteMapPdfEntry = { source_id: string; url: string; discovered_via_url: string; tamano_mb: number };
export type SiteMapDiscardedEntry = { url: string; motivo: string };

/** Mapa del benefactor (seccion 9.3) - vive en benefactor_profile.profile.site_map. */
export type SiteMap = {
  seed_source_id: string;
  last_explored_at: string | null;
  paginas_con_beneficios: SiteMapPageEntry[];
  pdf_encontrados: SiteMapPdfEntry[];
  descartadas: SiteMapDiscardedEntry[];
  paginas_visitadas_total: number;
  detenida_por: "tiempo" | "limite_de_paginas" | "costo" | null;
};

/** Lo que Haiku 5.5 devuelve por beneficio extraido de una fuente. */
export type ExtractedBenefit = {
  title: string;
  merchantName: string;
  categoryText: string | null;
  conditions: string | null;
  redemptionInstructions: string | null;
  validUntil: string | null; // YYYY-MM-DD o null
  address: string | null;
  city: string | null;
  merchantImageUrl: string | null;
};

export type ProposalType = "nuevo" | "cambio" | "por_vencer" | "inactivar" | "confirmar";
export type Confidence = "alto" | "medio" | "bajo";

export type ProposalDraft = {
  proposalType: ProposalType;
  benefitId: string | null;
  merchantId: string | null;
  proposedData: Record<string, unknown>;
  previousData: Record<string, unknown> | null;
  confidence: Confidence;
  confidenceReason: string;
  sourceSnapshotId: string;
};

export type CorrectionScope = "global" | "benefactor";

export type BenefactorProfileData = {
  extraction_notes: string;
  known_patterns: Record<string, unknown>;
  correction_examples: { campo: string; antes: string; despues: string; scope: CorrectionScope }[];
  site_map?: SiteMap;
};

/** DI-TECH-002 v5, seccion 4 - una version completa del manual global (fila de agent_global_manual). */
export type GlobalManualExample = {
  merchantName: string;
  title: string;
  category: string | null;
  conditions: string | null;
  redemptionInstructions: string | null;
  city: string | null;
};

export type GlobalManualVersion = {
  id: string;
  version: number;
  rules: string;
  examples: GlobalManualExample[];
  contributedByProgramId: string | null;
  contributedByProgramName: string | null;
  changelog: string;
  createdAt: string;
};

export const EXTRACTION_NOTES_MAX_CHARS = 2000;
export const CORRECTION_EXAMPLES_MAX = 10;
export const GLOBAL_MANUAL_EXAMPLES_MAX = 30;

/** Tope de gasto por revision de un benefactor (DI-TECH-002 v2, seccion 6). */
export const COST_CAP_USD = 0.5;

/** Margen de seguridad antes del limite real de 15 min de una Background Function de Netlify. */
export const TIME_BUDGET_MS = 13 * 60 * 1000;

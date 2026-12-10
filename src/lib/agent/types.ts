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
};

export type FetchedSource =
  | {
      ok: true;
      /** Texto limpio (pagina_publica) o null (documento_cargado, se manda el PDF directo a Claude). */
      cleanedText: string | null;
      /** Bytes del documento, solo para documento_cargado. */
      documentBytes: Buffer | null;
      /** Lo que se hashea: cleanedText para pagina_publica, documentBytes para documento_cargado. */
      hashInput: Buffer;
      /** Para guardar en benefactor_source_snapshots.raw_content (recortado). */
      rawContentForSnapshot: string | null;
    }
  | { ok: false; error: string };

/** Lo que Haiku 5.5 devuelve por beneficio extraido de una fuente. */
export type ExtractedBenefit = {
  title: string;
  merchantName: string;
  categoryText: string | null;
  conditions: string | null;
  validUntil: string | null; // YYYY-MM-DD o null
  address: string | null;
  city: string | null;
  merchantImageUrl: string | null;
};

export type ProposalType = "nuevo" | "cambio" | "por_vencer" | "inactivar";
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

export type BenefactorProfileData = {
  extraction_notes: string;
  known_patterns: Record<string, unknown>;
  correction_examples: { campo: string; antes: string; despues: string }[];
};

export const EXTRACTION_NOTES_MAX_CHARS = 2000;
export const CORRECTION_EXAMPLES_MAX = 10;

/** Tope de gasto por revision de un benefactor (DI-TECH-002 v2, seccion 6). */
export const COST_CAP_USD = 0.5;

/** Margen de seguridad antes del limite real de 15 min de una Background Function de Netlify. */
export const TIME_BUDGET_MS = 13 * 60 * 1000;

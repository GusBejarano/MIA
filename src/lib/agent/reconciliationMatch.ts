import { supabase } from "../mia/supabaseClient";
import { reconciliationTieBreak } from "./claudeAgentClient";
import { findMerchantByName } from "./matching";
import type { ExtractedBenefit } from "./types";

export type MerchantBenefitCandidate = { id: string; title: string; title_similarity: number };

/** Minimo de similitud para aceptar un comercio por pg_trgm cuando no hay match exacto. */
const MIN_MERCHANT_TRGM_SIMILARITY = 0.5;
/** Dentro de los candidatos de un mismo comercio: con esto o mas de diferencia de similitud de titulo contra el segundo, se acepta sin gastar IA. */
const CLEAR_TITLE_GAP = 0.15;
/** O si el titulo ya es muy parecido de por si, tampoco hace falta preguntarle a Haiku. */
const HIGH_TITLE_SIMILARITY = 0.6;

export type ResolvedMerchant = { id: string; name: string; exact: boolean };

/**
 * Resuelve el comercio real detras de un hallazgo - primero exacto (ILIKE, como ya hace el
 * flujo normal), despues difuso (pg_trgm) contra toda la tabla de comercios (comercio
 * compartido entre benefactores). Null si de verdad no existe ese comercio en el catalogo.
 */
export async function resolveMerchantForReconciliation(merchantName: string): Promise<ResolvedMerchant | null> {
  const exact = await findMerchantByName(merchantName);
  if (exact) return { id: exact.id, name: merchantName, exact: true };

  const { data } = await supabase.rpc("find_merchant_by_trgm", {
    p_name: merchantName,
    p_min_similarity: MIN_MERCHANT_TRGM_SIMILARITY,
  });
  const row = Array.isArray(data) ? data[0] : null;
  return row ? { id: row.id, name: row.name, exact: false } : null;
}

/** Todos los beneficios activos de ese comercio en este benefactor, sin source_identity_key, ordenados por similitud de titulo. */
export async function findMerchantBenefitCandidates(
  programId: string,
  merchantId: string,
  title: string
): Promise<MerchantBenefitCandidate[]> {
  const { data } = await supabase.rpc("find_benefit_candidates_for_merchant", {
    p_program_id: programId,
    p_merchant_id: merchantId,
    p_title: title,
  });
  return (data ?? []) as MerchantBenefitCandidate[];
}

export type ReconciliationResolution = {
  matched: MerchantBenefitCandidate | null;
  merchant: ResolvedMerchant | null;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  aiReason: string | null;
};

/**
 * Emparejamiento por comercio primero (DI-TECH-002 v5, seccion 3): si el comercio existe y
 * tiene al menos un beneficio disponible (no reclamado todavia en esta corrida) en este
 * benefactor, SIEMPRE se empareja con el mejor candidato - nunca "nuevo". "nuevo" solo
 * cuando el comercio no existe en el catalogo o ya no le queda ningun beneficio disponible
 * (los demas hallazgos de ese mismo comercio en esta corrida ya los reclamaron).
 */
export async function resolveReconciliationMatch(
  extracted: ExtractedBenefit,
  claimedBenefitIds: Set<string>,
  programId: string
): Promise<ReconciliationResolution> {
  const merchant = await resolveMerchantForReconciliation(extracted.merchantName);
  if (!merchant) {
    return { matched: null, merchant: null, costUsd: 0, inputTokens: 0, outputTokens: 0, aiReason: null };
  }

  const candidates = (await findMerchantBenefitCandidates(programId, merchant.id, extracted.title)).filter(
    (c) => !claimedBenefitIds.has(c.id)
  );
  if (candidates.length === 0) {
    return { matched: null, merchant, costUsd: 0, inputTokens: 0, outputTokens: 0, aiReason: null };
  }

  const [top, second] = candidates;
  const merchantIsAmbiguous = !merchant.exact;
  const titleGapIsClear = !second || top.title_similarity - second.title_similarity >= CLEAR_TITLE_GAP;
  const titleIsClear = top.title_similarity >= HIGH_TITLE_SIMILARITY;

  // Un solo candidato disponible: el comercio ya coincidio, es ese - "nunca nuevo" (seccion 3.1).
  // Con varios candidatos, solo se gasta IA cuando ni el comercio es exacto ni el titulo es
  // claramente el mejor (seccion 3.4, "los casos dudosos los decide Haiku comparando el par").
  const needsTieBreak = candidates.length > 1 && merchantIsAmbiguous && !titleGapIsClear && !titleIsClear;

  if (!needsTieBreak) {
    return { matched: top, merchant, costUsd: 0, inputTokens: 0, outputTokens: 0, aiReason: null };
  }

  const tieBreak = await reconciliationTieBreak({
    extractedMerchant: extracted.merchantName,
    extractedTitle: extracted.title,
    extractedConditions: extracted.conditions,
    candidateMerchant: merchant.name,
    candidateTitle: top.title,
  });

  return {
    matched: tieBreak.isMatch ? top : null,
    merchant,
    costUsd: tieBreak.costUsd,
    inputTokens: tieBreak.inputTokens,
    outputTokens: tieBreak.outputTokens,
    aiReason: tieBreak.reason,
  };
}

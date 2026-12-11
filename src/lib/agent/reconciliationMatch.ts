import { supabase } from "../mia/supabaseClient";
import { reconciliationTieBreak } from "./claudeAgentClient";
import type { ExtractedBenefit } from "./types";

export type ReconciliationCandidate = {
  id: string;
  merchant_id: string;
  title: string;
  merchant_name: string;
  merchant_similarity: number;
  title_similarity: number;
  combined_score: number;
};

/** Por encima de esto en AMBOS campos, se acepta sin gastar IA. */
const HIGH_MERCHANT_SIMILARITY = 0.7;
const HIGH_TITLE_SIMILARITY = 0.5;
/** Minimo de similitud de comercio para que la funcion SQL ni se moleste en traer el candidato. */
const MIN_MERCHANT_SIMILARITY = 0.3;

export async function findReconciliationCandidates(
  programId: string,
  merchantName: string,
  title: string
): Promise<ReconciliationCandidate[]> {
  const { data } = await supabase.rpc("find_reconciliation_match", {
    p_program_id: programId,
    p_merchant_name: merchantName,
    p_title: title,
    p_min_similarity: MIN_MERCHANT_SIMILARITY,
  });
  return (data ?? []) as ReconciliationCandidate[];
}

export type ReconciliationResolution = {
  matched: ReconciliationCandidate | null;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  aiReason: string | null;
};

/**
 * Decide si el candidato con mejor puntaje es realmente el mismo beneficio. Similitud alta
 * en comercio Y titulo se acepta sola; el resto (ambiguo, pero por encima del minimo) se le
 * pregunta a Haiku (DI-TECH-002 v4, "Reconciliacion inicial" - "los casos dudosos los decide
 * Haiku comparando el par"). `claimedBenefitIds` evita que dos hallazgos de la misma corrida
 * reclamen el mismo beneficio existente.
 */
export async function resolveReconciliationMatch(
  extracted: ExtractedBenefit,
  candidates: ReconciliationCandidate[],
  claimedBenefitIds: Set<string>
): Promise<ReconciliationResolution> {
  const available = candidates.filter((c) => !claimedBenefitIds.has(c.id));
  if (available.length === 0) {
    return { matched: null, costUsd: 0, inputTokens: 0, outputTokens: 0, aiReason: null };
  }

  const top = available[0];
  if (top.merchant_similarity >= HIGH_MERCHANT_SIMILARITY && top.title_similarity >= HIGH_TITLE_SIMILARITY) {
    return { matched: top, costUsd: 0, inputTokens: 0, outputTokens: 0, aiReason: null };
  }

  const tieBreak = await reconciliationTieBreak({
    extractedMerchant: extracted.merchantName,
    extractedTitle: extracted.title,
    candidateMerchant: top.merchant_name,
    candidateTitle: top.title,
  });

  return {
    matched: tieBreak.isMatch ? top : null,
    costUsd: tieBreak.costUsd,
    inputTokens: tieBreak.inputTokens,
    outputTokens: tieBreak.outputTokens,
    aiReason: tieBreak.reason,
  };
}

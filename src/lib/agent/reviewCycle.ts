import { supabase } from "../mia/supabaseClient";
import { findCategoryEquivalence } from "./categories";
import { extractBenefits, secondOpinionOnLowConfidence } from "./claudeAgentClient";
import { fetchSeed, handleExplorableSeed } from "./exploration";
import { sha256Hex } from "./hashing";
import { computeIdentityKey, findExactIdentityMatch, findFuzzyAbsentMatch, findMerchantByName } from "./matching";
import { loadBenefactorProfile } from "./profile";
import { findReconciliationCandidates, resolveReconciliationMatch } from "./reconciliationMatch";
import { fetchBenefactorSource } from "./sourceFetch";
import {
  COST_CAP_USD,
  TIME_BUDGET_MS,
  type BenefactorSource,
  type Confidence,
  type ExtractedBenefit,
  type ProposalDraft,
  type ProposalType,
} from "./types";

const ABSENCES_BEFORE_INACTIVATION_PROPOSAL = 2;
const POR_VENCER_WINDOW_DAYS = 30;

export type RunTotals = {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  sourcesReviewed: number;
  changesDetected: number;
  proposalsCreated: number;
  errors: string[];
  // Reconciliacion inicial (DI-TECH-002 v4) - activo cuando el benefactor tiene
  // beneficios activos sin source_identity_key al empezar la corrida. claimedBenefitIds
  // evita que dos hallazgos de la misma corrida reclamen el mismo beneficio existente.
  reconciliation?: { active: boolean; claimedBenefitIds: Set<string> };
};

export async function runBenefactorReview(programId: string, triggeredBy: "programada" | "manual"): Promise<string> {
  const { data: run, error: runError } = await supabase
    .from("agent_runs")
    .insert({ program_id: programId, triggered_by: triggeredBy, status: "en_progreso" })
    .select("id")
    .single();
  if (runError || !run) throw new Error(`No se pudo crear agent_run: ${runError?.message}`);
  const runId = run.id as string;

  const totals: RunTotals = {
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    sourcesReviewed: 0,
    changesDetected: 0,
    proposalsCreated: 0,
    errors: [],
  };

  const startedAt = Date.now();
  let anySourceFailed = false;
  const seenIdentityKeys = new Set<string>();
  // Exploracion (seccion 9): cambios detectados en paginas ya mapeadas, para que el
  // paso 2 (semillas) pueda revisar sus enlaces sin volver a descargar el contenido.
  const changedMappedPages = new Map<string, string>(); // sourceId -> cleanedText

  try {
    const { data: allSources } = await supabase
      .from("benefactor_sources")
      .select("*")
      .eq("program_id", programId)
      .eq("is_active", true);

    const sources = (allSources ?? []) as BenefactorSource[];
    const seeds = sources.filter((s) => s.explore);
    const nonSeedSources = sources.filter((s) => !s.explore);

    const profile = await loadBenefactorProfile(programId);

    // Reconciliacion inicial (DI-TECH-002 v4): un benefactor con beneficios activos sin
    // source_identity_key todavia no tiene forma de emparejarse por identidad exacta - su
    // proxima revision reconcilia por comercio+titulo en vez de comparar como siempre.
    // Las propuestas pendientes de antes de esta corrida quedan obsoletas (se reemplazan,
    // nunca se borran) porque todas salieron "nuevo" sin saber del catalogo existente -
    // pero SOLO las de antes de entrar en reconciliacion: un benefactor grande puede
    // necesitar varias corridas (tope de 13 min) para reconciliar todo, y la corrida N+1
    // no debe reemplazar lo que la corrida N (tambien de reconciliacion) ya dejo pendiente,
    // o se pierde todo el progreso en cada reintento.
    if (await hasUnreconciledBenefits(programId)) {
      await markOldPendingProposalsAsReemplazada(programId);
      await supabase.from("agent_runs").update({ is_reconciliation: true }).eq("id", runId);
      totals.reconciliation = { active: true, claimedBenefitIds: new Set() };
    }

    // Reconocimiento de cada semilla primero (sin IA): hace falta saber si respondio
    // antes de decidir, por cada sub-fuente suya que falle, si eso bloquea las
    // ausencias de todo el benefactor o solo cuenta como señal puntual (seccion 9.7).
    const seedFetches = new Map<string, Awaited<ReturnType<typeof fetchSeed>>>();
    for (const seed of seeds) {
      const fetched = await fetchSeed(seed);
      seedFetches.set(seed.id, fetched);
      if (!fetched.ok) totals.errors.push(`Semilla ${seed.id}: ${fetched.error}`);
    }
    const seedIsReachable = (seedId: string) => seedFetches.get(seedId)?.ok === true;

    for (const source of nonSeedSources) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) {
        await finishRun(runId, "detenida_por_tiempo", totals);
        return runId;
      }
      if (totals.costUsd >= COST_CAP_USD) {
        await finishRun(runId, "detenida_por_costo", totals);
        return runId;
      }

      const result = await processSource(source, programId, runId, profile, totals, seenIdentityKeys);
      if (!result.ok) {
        const isExplorationChild = Boolean(source.parent_source_id);
        if (!isExplorationChild || !seedIsReachable(source.parent_source_id as string)) {
          anySourceFailed = true;
        }
      }
      totals.sourcesReviewed += 1;
      if (result.ok && result.changed && source.parent_source_id && !source.is_pdf && result.cleanedText) {
        changedMappedPages.set(source.id, result.cleanedText);
      }
    }

    for (const seed of seeds) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) {
        await finishRun(runId, "detenida_por_tiempo", totals);
        return runId;
      }
      const seedFetch = seedFetches.get(seed.id);
      if (!seedFetch?.ok) {
        anySourceFailed = true;
        continue;
      }
      const { timeExceeded } = await handleExplorableSeed(
        seed,
        seedFetch,
        programId,
        runId,
        profile,
        totals,
        seenIdentityKeys,
        sources,
        changedMappedPages,
        startedAt
      );
      if (timeExceeded) {
        await finishRun(runId, "detenida_por_tiempo", totals);
        return runId;
      }
      totals.sourcesReviewed += 1;
    }

    if (!anySourceFailed) {
      await applyAbsenceRules(programId, seenIdentityKeys, runId);
      if (totals.reconciliation?.active) {
        await markReconciliationNotFound(programId, totals.reconciliation.claimedBenefitIds, runId);
      }
    }
    await checkPorVencer(programId, runId);
    await supabase.from("programs").update({ last_reviewed_at: new Date().toISOString() }).eq("id", programId);

    await finishRun(runId, "completada", totals);
    return runId;
  } catch (err) {
    totals.errors.push(err instanceof Error ? err.message : "Error desconocido");
    await finishRun(runId, "fallida", totals);
    return runId;
  }
}

async function finishRun(
  runId: string,
  status: "completada" | "fallida" | "detenida_por_costo" | "detenida_por_tiempo",
  totals: RunTotals
): Promise<void> {
  await supabase
    .from("agent_runs")
    .update({
      finished_at: new Date().toISOString(),
      status,
      sources_reviewed: totals.sourcesReviewed,
      changes_detected: totals.changesDetected,
      proposals_created: totals.proposalsCreated,
      input_tokens: totals.inputTokens,
      output_tokens: totals.outputTokens,
      cost_usd: Number(totals.costUsd.toFixed(4)),
      error_detail: totals.errors.length > 0 ? totals.errors.join(" | ") : null,
    })
    .eq("id", runId);
}

async function processSource(
  source: BenefactorSource,
  programId: string,
  runId: string,
  profile: Awaited<ReturnType<typeof loadBenefactorProfile>>,
  totals: RunTotals,
  seenIdentityKeys: Set<string>
): Promise<{ ok: boolean; changed?: boolean; cleanedText?: string | null }> {
  const fetched = await fetchBenefactorSource(source, { maxPdfMb: source.explore_max_pdf_mb });

  if (!fetched.ok) {
    totals.errors.push(`Fuente ${source.id}: ${fetched.error}`);
    await supabase.from("benefactor_source_snapshots").insert({ source_id: source.id, fetch_error: fetched.error });
    return { ok: false };
  }

  const contentHash = sha256Hex(fetched.hashInput);

  const { data: lastSnapshot } = await supabase
    .from("benefactor_source_snapshots")
    .select("id, content_hash")
    .eq("source_id", source.id)
    .not("content_hash", "is", null)
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (lastSnapshot && lastSnapshot.content_hash === contentHash) {
    // Sin cambios - no se llama a la IA. Se confirman los beneficios que dependian
    // de esta fuente (verified_at fresco) y se marcan como "vistos" esta ronda.
    const { data: confirmedBenefits } = await supabase
      .from("benefits")
      .select("id, source_program_id, source_identity_key")
      .eq("last_confirmed_source_id", source.id)
      .eq("status", "activo");
    const nowIso = new Date().toISOString();
    for (const b of confirmedBenefits ?? []) {
      if (b.source_identity_key) seenIdentityKeys.add(`${b.source_program_id}::${b.source_identity_key}`);
    }
    if ((confirmedBenefits ?? []).length > 0) {
      await supabase
        .from("benefits")
        .update({ verified_at: nowIso })
        .eq("last_confirmed_source_id", source.id)
        .eq("status", "activo");
    }
    return { ok: true, changed: false };
  }

  totals.changesDetected += 1;

  const { data: snapshot, error: snapshotError } = await supabase
    .from("benefactor_source_snapshots")
    .insert({ source_id: source.id, content_hash: contentHash, raw_content: fetched.rawContentForSnapshot })
    .select("id")
    .single();
  if (snapshotError || !snapshot) {
    totals.errors.push(`Fuente ${source.id}: no se pudo guardar el snapshot (${snapshotError?.message})`);
    return { ok: false };
  }

  const extraction = await extractBenefits({
    cleanedText: fetched.cleanedText,
    documentBytes: fetched.documentBytes,
    profile,
  });
  totals.inputTokens += extraction.inputTokens;
  totals.outputTokens += extraction.outputTokens;
  totals.costUsd += extraction.costUsd;

  for (const extracted of extraction.benefits) {
    if (totals.costUsd >= COST_CAP_USD) break;
    const draft = await buildOrReconcileProposalDraft(extracted, programId, snapshot.id, fetched.rawContentForSnapshot ?? "", totals);
    if (draft.lowConfidenceCostUsd) totals.costUsd += draft.lowConfidenceCostUsd;
    if (draft.lowConfidenceTokens) {
      totals.inputTokens += draft.lowConfidenceTokens.input;
      totals.outputTokens += draft.lowConfidenceTokens.output;
    }

    seenIdentityKeys.add(`${programId}::${computeIdentityKey(extracted.merchantName, extracted.title)}`);

    if (draft.matchedExistingBenefitId) {
      await supabase
        .from("benefits")
        .update({ consecutive_absences: 0 })
        .eq("id", draft.matchedExistingBenefitId);
    }

    await insertProposal(draft.proposal, programId, runId);
    totals.proposalsCreated += 1;
  }

  return { ok: true, changed: true, cleanedText: fetched.cleanedText };
}

export async function insertProposal(proposal: ProposalDraft, programId: string, runId: string): Promise<void> {
  await supabase.from("agent_proposals").insert({
    run_id: runId,
    program_id: programId,
    proposal_type: proposal.proposalType,
    benefit_id: proposal.benefitId,
    merchant_id: proposal.merchantId,
    proposed_data: proposal.proposedData,
    previous_data: proposal.previousData,
    confidence: proposal.confidence,
    confidence_reason: proposal.confidenceReason,
    source_snapshot_id: proposal.sourceSnapshotId,
    status: "pendiente",
  });
}

async function hasUnreconciledBenefits(programId: string): Promise<boolean> {
  const { count } = await supabase
    .from("benefits")
    .select("id", { count: "exact", head: true })
    .eq("source_program_id", programId)
    .eq("status", "activo")
    .is("source_identity_key", null);
  return (count ?? 0) > 0;
}

async function markOldPendingProposalsAsReemplazada(programId: string): Promise<void> {
  // Nunca reemplaza propuestas que vienen de una corrida de reconciliacion anterior (ver
  // comentario en runBenefactorReview) - solo las de antes de entrar en reconciliacion.
  const { data: reconciliationRuns } = await supabase
    .from("agent_runs")
    .select("id")
    .eq("program_id", programId)
    .eq("is_reconciliation", true);
  const reconciliationRunIds = (reconciliationRuns ?? []).map((r) => r.id as string);

  let query = supabase.from("agent_proposals").update({ status: "reemplazada" }).eq("program_id", programId).eq("status", "pendiente");
  if (reconciliationRunIds.length > 0) {
    query = query.not("run_id", "in", `(${reconciliationRunIds.join(",")})`);
  }
  await query;
}

const RECONCILIATION_COMPARE_FIELDS = ["title", "category", "conditions", "valid_until", "address", "city"] as const;

function normalizeForCompare(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Intenta reconciliar un hallazgo contra el catalogo existente (comercio+titulo, pg_trgm +
 * Haiku en lo ambiguo). Devuelve null si no hay ningun emparejamiento razonable - el llamador
 * cae entonces al flujo normal (buildProposalDraft => "nuevo").
 */
async function tryReconcile(
  extracted: ExtractedBenefit,
  programId: string,
  snapshotId: string,
  claimedBenefitIds: Set<string>
): Promise<{
  proposal: ProposalDraft;
  matchedExistingBenefitId: string;
  lowConfidenceCostUsd?: number;
  lowConfidenceTokens?: { input: number; output: number };
} | null> {
  const candidates = await findReconciliationCandidates(programId, extracted.merchantName, extracted.title);
  const { matched, costUsd, inputTokens, outputTokens, aiReason } = await resolveReconciliationMatch(
    extracted,
    candidates,
    claimedBenefitIds
  );
  if (!matched) return null;

  const { data: existing } = await supabase
    .from("benefits")
    .select("title, category, conditions, valid_until, address, city")
    .eq("id", matched.id)
    .maybeSingle();
  const previousData = existing ?? null;

  const proposedData = {
    title: extracted.title,
    merchantName: extracted.merchantName,
    source_identity_key: computeIdentityKey(extracted.merchantName, extracted.title),
    category: extracted.categoryText,
    conditions: extracted.conditions,
    valid_until: extracted.validUntil,
    address: extracted.address,
    city: extracted.city,
    merchantImageUrl: extracted.merchantImageUrl,
  };

  const sameAsBefore =
    previousData !== null &&
    RECONCILIATION_COMPARE_FIELDS.every(
      (f) => normalizeForCompare((previousData as Record<string, unknown>)[f]) === normalizeForCompare(proposedData[f as keyof typeof proposedData])
    );
  const proposalType: ProposalType = sameAsBefore ? "confirmar" : "cambio";

  // La confianza del EMPAREJAMIENTO ya quedo resuelta (similitud alta o Haiku lo confirmo) -
  // lo que falta es la confianza del CONTENIDO extraido, igual que en el flujo normal, para
  // no mostrar "alto" si a la extraccion le faltan campos.
  const matchExplanation = `Reconciliacion inicial con el catalogo existente: comercio "${matched.merchant_name}" (similitud ${matched.merchant_similarity.toFixed(2)}), titulo "${matched.title}" (similitud ${matched.title_similarity.toFixed(2)}).`;
  const aiExplanation = aiReason ? ` Segunda opinion de Haiku: ${aiReason}.` : "";
  const confidence = scoreConfidence(extracted, proposalType);
  const confidenceReason = `${matchExplanation}${aiExplanation} ${confidenceReasonFor(extracted, proposalType)}`;

  return {
    proposal: {
      proposalType,
      benefitId: matched.id,
      merchantId: matched.merchant_id,
      proposedData,
      previousData,
      confidence,
      confidenceReason,
      sourceSnapshotId: snapshotId,
    },
    matchedExistingBenefitId: matched.id,
    lowConfidenceCostUsd: costUsd > 0 ? costUsd : undefined,
    lowConfidenceTokens: costUsd > 0 ? { input: inputTokens, output: outputTokens } : undefined,
  };
}

/** Punto de entrada unico para armar una propuesta a partir de un hallazgo - reconcilia si la corrida esta en modo reconciliacion, si no cae al flujo normal. Usado por processSource (fuentes normales) y exploration.ts (semillas). */
export async function buildOrReconcileProposalDraft(
  extracted: ExtractedBenefit,
  programId: string,
  snapshotId: string,
  sourceContext: string,
  totals: RunTotals
): Promise<{
  proposal: ProposalDraft;
  matchedExistingBenefitId: string | null;
  lowConfidenceCostUsd?: number;
  lowConfidenceTokens?: { input: number; output: number };
}> {
  if (totals.reconciliation?.active) {
    const reconciled = await tryReconcile(extracted, programId, snapshotId, totals.reconciliation.claimedBenefitIds);
    if (reconciled) {
      totals.reconciliation.claimedBenefitIds.add(reconciled.matchedExistingBenefitId);
      return reconciled;
    }
  }
  return buildProposalDraft(extracted, programId, snapshotId, sourceContext);
}

/**
 * Grupo (d) de la reconciliacion ("no encontrado en la fuente"): beneficios activos sin
 * source_identity_key que NINGUN hallazgo de esta corrida reclamo. Quedan listos para
 * revision manual (tipo inactivar, reutilizando esa tarjeta) pero NO suman
 * consecutive_absences - la regla de dos ausencias aplica desde la siguiente revision
 * normal, no desde esta primera reconciliacion.
 */
async function markReconciliationNotFound(programId: string, claimedBenefitIds: Set<string>, runId: string): Promise<void> {
  const { data: unreconciled } = await supabase
    .from("benefits")
    .select("id")
    .eq("source_program_id", programId)
    .eq("status", "activo")
    .is("source_identity_key", null);
  if (!unreconciled || unreconciled.length === 0) return;

  const latestSnapshotId = await latestSnapshotIdForProgram(programId);
  if (!latestSnapshotId) return;

  for (const benefit of unreconciled) {
    if (claimedBenefitIds.has(benefit.id)) continue;

    const { data: alreadyProposed } = await supabase
      .from("agent_proposals")
      .select("id")
      .eq("benefit_id", benefit.id)
      .eq("status", "pendiente")
      .maybeSingle();
    if (alreadyProposed) continue;

    await supabase.from("agent_proposals").insert({
      run_id: runId,
      program_id: programId,
      proposal_type: "inactivar",
      benefit_id: benefit.id,
      proposed_data: { status: "inactivo" },
      previous_data: { status: "activo" },
      confidence: "medio",
      confidence_reason: "No encontrado en la reconciliacion inicial con la fuente - no cuenta como ausencia todavia, requiere revision manual.",
      source_snapshot_id: latestSnapshotId,
      status: "pendiente",
    });
  }
}

export async function buildProposalDraft(
  extracted: ExtractedBenefit,
  programId: string,
  snapshotId: string,
  sourceContext: string
): Promise<{
  proposal: ProposalDraft;
  matchedExistingBenefitId: string | null;
  lowConfidenceCostUsd?: number;
  lowConfidenceTokens?: { input: number; output: number };
}> {
  const merchant = await findMerchantByName(extracted.merchantName);
  const identityKey = computeIdentityKey(extracted.merchantName, extracted.title);

  const exactMatch = await findExactIdentityMatch(programId, identityKey);
  let matchedBenefitId: string | null = exactMatch?.id ?? null;
  let proposalType: ProposalDraft["proposalType"] = "nuevo";

  if (matchedBenefitId) {
    proposalType = "cambio";
  } else if (merchant) {
    const fuzzy = await findFuzzyAbsentMatch(merchant.id, extracted.title);
    if (fuzzy) {
      matchedBenefitId = fuzzy.id;
      proposalType = "cambio";
    }
  }

  let previousData: Record<string, unknown> | null = null;
  if (matchedBenefitId) {
    const { data: existing } = await supabase
      .from("benefits")
      .select("title, category, conditions, valid_until, address, city")
      .eq("id", matchedBenefitId)
      .maybeSingle();
    previousData = existing ?? null;
  }

  const proposedData = {
    title: extracted.title,
    merchantName: extracted.merchantName,
    source_identity_key: identityKey,
    category: extracted.categoryText,
    conditions: extracted.conditions,
    valid_until: extracted.validUntil,
    address: extracted.address,
    city: extracted.city,
    merchantImageUrl: extracted.merchantImageUrl,
  };

  let confidence: Confidence = scoreConfidence(extracted, proposalType);
  let confidenceReason = confidenceReasonFor(extracted, proposalType);
  let lowConfidenceCostUsd: number | undefined;
  let lowConfidenceTokens: { input: number; output: number } | undefined;

  // Comercio nuevo sin categoria MIA reconocida: nunca se asigna "Otros" en
  // silencio - se marca confianza baja para que un humano decida (ajuste 5/8
  // de la respuesta del CEO a DI-TECH-002 v2).
  if (proposalType === "nuevo" && !merchant) {
    const categoryMatch = await findCategoryEquivalence(programId, extracted.categoryText);
    if (!categoryMatch) {
      confidence = "bajo";
      confidenceReason = "Comercio nuevo sin categoria MIA reconocida para el texto del benefactor - requiere asignarla a mano.";
    }
  }

  if (confidence === "bajo") {
    const secondOpinion = await secondOpinionOnLowConfidence({
      candidate: extracted,
      reasonForLowConfidence: confidenceReason,
      contextText: sourceContext,
    });
    confidence = secondOpinion.confidence;
    confidenceReason = secondOpinion.reason;
    lowConfidenceCostUsd = secondOpinion.costUsd;
    lowConfidenceTokens = { input: secondOpinion.inputTokens, output: secondOpinion.outputTokens };
  }

  return {
    proposal: {
      proposalType,
      benefitId: matchedBenefitId,
      merchantId: merchant?.id ?? null,
      proposedData,
      previousData,
      confidence,
      confidenceReason,
      sourceSnapshotId: snapshotId,
    },
    matchedExistingBenefitId: matchedBenefitId,
    lowConfidenceCostUsd,
    lowConfidenceTokens,
  };
}

function scoreConfidence(extracted: ExtractedBenefit, proposalType: string): Confidence {
  if (!extracted.title || !extracted.merchantName) return "bajo";
  if (proposalType === "nuevo" && !extracted.categoryText) return "bajo";
  if (!extracted.conditions) return "medio";
  return "alto";
}

function confidenceReasonFor(extracted: ExtractedBenefit, proposalType: string): string {
  if (!extracted.title || !extracted.merchantName) return "Falta titulo o nombre de comercio en lo extraido.";
  if (proposalType === "nuevo" && !extracted.categoryText) return "Beneficio nuevo sin categoria del benefactor.";
  if (!extracted.conditions) return "Faltan las condiciones del beneficio.";
  return "Extraccion completa con los campos principales presentes.";
}

async function latestSnapshotIdForProgram(programId: string): Promise<string | null> {
  const { data: sourceIds } = await supabase.from("benefactor_sources").select("id").eq("program_id", programId);
  const ids = (sourceIds ?? []).map((s) => s.id as string);
  if (ids.length === 0) return null;
  const { data: latest } = await supabase
    .from("benefactor_source_snapshots")
    .select("id")
    .in("source_id", ids)
    .not("content_hash", "is", null)
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return latest?.id ?? null;
}

async function applyAbsenceRules(programId: string, seenIdentityKeys: Set<string>, runId: string): Promise<void> {
  const { data: activeBenefits } = await supabase
    .from("benefits")
    .select("id, source_identity_key, consecutive_absences")
    .eq("source_program_id", programId)
    .eq("status", "activo")
    .not("source_identity_key", "is", null);

  for (const benefit of activeBenefits ?? []) {
    const key = `${programId}::${benefit.source_identity_key}`;
    if (seenIdentityKeys.has(key)) continue;

    const newAbsences = (benefit.consecutive_absences ?? 0) + 1;
    await supabase.from("benefits").update({ consecutive_absences: newAbsences }).eq("id", benefit.id);

    if (newAbsences >= ABSENCES_BEFORE_INACTIVATION_PROPOSAL) {
      const latestSnapshotId = await latestSnapshotIdForProgram(programId);
      if (!latestSnapshotId) continue;

      const { data: alreadyProposed } = await supabase
        .from("agent_proposals")
        .select("id")
        .eq("benefit_id", benefit.id)
        .eq("proposal_type", "inactivar")
        .eq("status", "pendiente")
        .maybeSingle();
      if (alreadyProposed) continue;

      await supabase.from("agent_proposals").insert({
        run_id: runId,
        program_id: programId,
        proposal_type: "inactivar",
        benefit_id: benefit.id,
        proposed_data: { status: "inactivo" },
        previous_data: { status: "activo" },
        confidence: "medio",
        confidence_reason: `El beneficio no aparecio en ${newAbsences} revisiones consecutivas de la fuente.`,
        source_snapshot_id: latestSnapshotId,
        status: "pendiente",
      });
    }
  }
}

async function checkPorVencer(programId: string, runId: string): Promise<void> {
  const limitDate = new Date(Date.now() + POR_VENCER_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const todayDate = new Date().toISOString().slice(0, 10);

  const { data: expiringBenefits } = await supabase
    .from("benefits")
    .select("id, title, valid_until")
    .eq("source_program_id", programId)
    .eq("status", "activo")
    .not("valid_until", "is", null)
    .gte("valid_until", todayDate)
    .lte("valid_until", limitDate);

  for (const benefit of expiringBenefits ?? []) {
    const { data: alreadyProposed } = await supabase
      .from("agent_proposals")
      .select("id")
      .eq("benefit_id", benefit.id)
      .eq("proposal_type", "por_vencer")
      .eq("status", "pendiente")
      .maybeSingle();
    if (alreadyProposed) continue;

    const latestSnapshotId = await latestSnapshotIdForProgram(programId);
    if (!latestSnapshotId) continue;

    await supabase.from("agent_proposals").insert({
      run_id: runId,
      program_id: programId,
      proposal_type: "por_vencer",
      benefit_id: benefit.id,
      proposed_data: { valid_until: benefit.valid_until },
      previous_data: null,
      confidence: "alto",
      confidence_reason: `Vence el ${benefit.valid_until}, dentro de los proximos ${POR_VENCER_WINDOW_DAYS} dias.`,
      source_snapshot_id: latestSnapshotId,
      status: "pendiente",
    });
  }
}

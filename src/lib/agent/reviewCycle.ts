import { supabase } from "../mia/supabaseClient";
import { findCategoryEquivalence } from "./categories";
import { extractBenefits, secondOpinionOnLowConfidence } from "./claudeAgentClient";
import { fetchSeed, handleExplorableSeed } from "./exploration";
import { sha256Hex } from "./hashing";
import { computeIdentityKey, findExactIdentityMatch, findFuzzyAbsentMatch, findMerchantByName } from "./matching";
import { loadBenefactorProfile } from "./profile";
import { fetchBenefactorSource } from "./sourceFetch";
import {
  COST_CAP_USD,
  TIME_BUDGET_MS,
  type BenefactorSource,
  type Confidence,
  type ExtractedBenefit,
  type ProposalDraft,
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
    const draft = await buildProposalDraft(extracted, programId, snapshot.id, fetched.rawContentForSnapshot ?? "");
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

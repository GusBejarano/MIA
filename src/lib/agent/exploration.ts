import { supabase } from "../mia/supabaseClient";
import { classifyPageForExploration, extractBenefits } from "./claudeAgentClient";
import { sha256Hex } from "./hashing";
import { loadSiteMap, saveSiteMap } from "./profile";
import { extractSameDomainLinks, fetchPaginaPublica } from "./sourceFetch";
import { buildOrReconcileProposalDraft, insertProposal, type RunTotals } from "./reviewCycle";
import {
  TIME_BUDGET_MS,
  type BenefactorProfileData,
  type BenefactorSource,
  type FetchedSource,
  type GlobalManualVersion,
  type SiteMap,
} from "./types";

const FULL_EXPLORE_THRESHOLD_MS = { semanal: 7 * 24 * 60 * 60 * 1000, mensual: 30 * 24 * 60 * 60 * 1000 };

/** Fetch "de reconocimiento" de la propia semilla - sin IA, solo para saber si responde y, de paso, sus enlaces. */
export async function fetchSeed(seed: BenefactorSource): Promise<FetchedSource> {
  return fetchPaginaPublica(seed.url, seed.explore_max_pdf_mb);
}

function emptySiteMap(seedId: string): SiteMap {
  return {
    seed_source_id: seedId,
    last_explored_at: null,
    paginas_con_beneficios: [],
    pdf_encontrados: [],
    descartadas: [],
    paginas_visitadas_total: 0,
    detenida_por: null,
  };
}

async function findChildByUrl(seedId: string, url: string): Promise<BenefactorSource | null> {
  const { data } = await supabase
    .from("benefactor_sources")
    .select("*")
    .eq("parent_source_id", seedId)
    .eq("url", url)
    .maybeSingle();
  return (data as BenefactorSource) ?? null;
}

type VisitOutcome =
  | { kind: "tiene_beneficios_page"; sourceId: string }
  | { kind: "pdf"; sourceId: string }
  | { kind: "lleva_a_beneficios"; linksToFollow: { url: string; reason: string }[] }
  | { kind: "descartar"; motivo: string }
  | { kind: "ya_mapeada"; sourceId: string; links: { url: string; anchorText: string }[] }
  | { kind: "error"; motivo: string };

/**
 * Visita (o reusa, si viene pre-descargada) una URL durante una exploracion: clasifica
 * con Haiku 5.5 (seccion 9.2), y si tiene beneficios los extrae y registra como sub-fuente
 * real (seccion 9.3). No vuelve a visitar una URL ya conocida con el mismo contenido.
 */
async function visitAndRegister(
  url: string,
  discoveredViaUrl: string,
  seed: BenefactorSource,
  programId: string,
  runId: string,
  globalManual: GlobalManualVersion | null,
  profile: BenefactorProfileData,
  totals: RunTotals,
  exploreBudget: { costUsd: number },
  prefetched?: FetchedSource
): Promise<VisitOutcome> {
  const existing = await findChildByUrl(seed.id, url);

  const fetched = prefetched ?? (await fetchPaginaPublica(url, seed.explore_max_pdf_mb));
  if (!fetched.ok) {
    return { kind: "error", motivo: fetched.error };
  }

  const contentHash = sha256Hex(fetched.hashInput);

  if (existing) {
    const { data: lastSnapshot } = await supabase
      .from("benefactor_source_snapshots")
      .select("id, content_hash")
      .eq("source_id", existing.id)
      .not("content_hash", "is", null)
      .order("fetched_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastSnapshot?.content_hash === contentHash) {
      // Ya conocida y sin cambios: se confirma que sigue alcanzable, sin gastar IA en
      // reclasificar, y no se profundiza mas desde aqui (ya es una pagina hoja con
      // beneficios). EXCEPCION (reconciliacion inicial, DI-TECH-002 v4): esta sub-fuente
      // nunca se comparo contra el catalogo cargado antes del agente - si no se
      // extrae/reconcilia aqui tambien, cae sin razon en "no encontrado en la fuente"
      // (grupo d) solo porque su contenido no cambio. Se reusa lo ya descargado (sin
      // volver a clasificar, ya se sabe si es PDF o pagina con beneficios) y se referencia
      // el snapshot existente en vez de crear uno nuevo.
      if (totals.reconciliation?.active && lastSnapshot.id) {
        // Idempotente entre corridas: si una corrida anterior (tope de 13 min, misma
        // sesion de reconciliacion) ya genero una propuesta pendiente para este mismo
        // snapshot, no se vuelve a extraer ni a gastar IA - solo se reclama el beneficio
        // que ya habia emparejado (si alguno), para que el barrido de "no encontrado" al
        // final de la corrida no lo marque sin razon.
        // Una sola pagina/PDF puede tener varios beneficios (ej. una pagina de becas con 8
        // becas distintas) - varias filas comparten el mismo source_snapshot_id, asi que
        // esto NO puede usar maybeSingle() (revienta con "multiple rows" y el error
        // ignorado se leia como "no existe" - duplicaba cada becas en cada reintento).
        const { data: existingProposals } = await supabase
          .from("agent_proposals")
          .select("benefit_id")
          .eq("source_snapshot_id", lastSnapshot.id)
          .eq("status", "pendiente");
        if (existingProposals && existingProposals.length > 0) {
          for (const p of existingProposals) {
            if (p.benefit_id) totals.reconciliation.claimedBenefitIds.add(p.benefit_id as string);
          }
          return { kind: "ya_mapeada", sourceId: existing.id, links: fetched.links };
        }

        const extraction = existing.is_pdf
          ? await extractBenefits({ cleanedText: null, documentBytes: fetched.documentBytes, globalManual, profile })
          : await extractBenefits({ cleanedText: fetched.cleanedText, documentBytes: null, globalManual, profile });
        totals.inputTokens += extraction.inputTokens;
        totals.outputTokens += extraction.outputTokens;
        totals.costUsd += extraction.costUsd;
        exploreBudget.costUsd += extraction.costUsd;
        await insertBenefitProposals(extraction.benefits, programId, runId, lastSnapshot.id, fetched.rawContentForSnapshot ?? "", totals);
      }
      return { kind: "ya_mapeada", sourceId: existing.id, links: fetched.links };
    }
  }

  const isPdf = fetched.documentBytes !== null;

  if (isPdf) {
    const extraction = await extractBenefits({ cleanedText: null, documentBytes: fetched.documentBytes, globalManual, profile });
    totals.inputTokens += extraction.inputTokens;
    totals.outputTokens += extraction.outputTokens;
    totals.costUsd += extraction.costUsd;
    exploreBudget.costUsd += extraction.costUsd;

    if (extraction.benefits.length === 0) {
      return { kind: "descartar", motivo: "PDF sin beneficios reconocibles por la IA." };
    }

    const sourceId = await persistChildSource(seed, url, discoveredViaUrl, true, existing?.id);
    const snapshotId = await persistSnapshot(sourceId, contentHash, fetched.rawContentForSnapshot);
    await insertBenefitProposals(extraction.benefits, programId, runId, snapshotId, fetched.rawContentForSnapshot ?? "", totals);
    return { kind: "pdf", sourceId };
  }

  const classification = await classifyPageForExploration({ cleanedText: fetched.cleanedText ?? "", links: fetched.links });
  totals.inputTokens += classification.inputTokens;
  totals.outputTokens += classification.outputTokens;
  totals.costUsd += classification.costUsd;
  exploreBudget.costUsd += classification.costUsd;

  if (classification.classification === "descartar") {
    return { kind: "descartar", motivo: classification.discardReason ?? "Sin relacion con beneficios." };
  }

  if (classification.classification === "lleva_a_beneficios") {
    return { kind: "lleva_a_beneficios", linksToFollow: classification.linksToFollow };
  }

  // tiene_beneficios
  const extraction = await extractBenefits({ cleanedText: fetched.cleanedText, documentBytes: null, globalManual, profile });
  totals.inputTokens += extraction.inputTokens;
  totals.outputTokens += extraction.outputTokens;
  totals.costUsd += extraction.costUsd;
  exploreBudget.costUsd += extraction.costUsd;

  const sourceId = await persistChildSource(seed, url, discoveredViaUrl, false, existing?.id);
  const snapshotId = await persistSnapshot(sourceId, contentHash, fetched.rawContentForSnapshot);
  await insertBenefitProposals(extraction.benefits, programId, runId, snapshotId, fetched.rawContentForSnapshot ?? "", totals);
  return { kind: "tiene_beneficios_page", sourceId };
}

async function persistChildSource(
  seed: BenefactorSource,
  url: string,
  discoveredViaUrl: string,
  isPdf: boolean,
  existingId: string | undefined
): Promise<string> {
  if (existingId) {
    await supabase.from("benefactor_sources").update({ is_active: true, discovered_via_url: discoveredViaUrl }).eq("id", existingId);
    return existingId;
  }
  const { data, error } = await supabase
    .from("benefactor_sources")
    .insert({
      program_id: seed.program_id,
      mechanism: "pagina_publica",
      url,
      is_public: true,
      label: null,
      is_active: true,
      explore: false,
      parent_source_id: seed.id,
      discovered_via_url: discoveredViaUrl,
      is_pdf: isPdf,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`No se pudo registrar sub-fuente ${url}: ${error?.message}`);
  return data.id as string;
}

async function persistSnapshot(sourceId: string, contentHash: string, rawContent: string | null): Promise<string> {
  const { data, error } = await supabase
    .from("benefactor_source_snapshots")
    .insert({ source_id: sourceId, content_hash: contentHash, raw_content: rawContent })
    .select("id")
    .single();
  if (error || !data) throw new Error(`No se pudo guardar snapshot de sub-fuente ${sourceId}: ${error?.message}`);
  return data.id as string;
}

async function insertBenefitProposals(
  benefits: Awaited<ReturnType<typeof extractBenefits>>["benefits"],
  programId: string,
  runId: string,
  snapshotId: string,
  sourceContext: string,
  totals: RunTotals
): Promise<void> {
  for (const extracted of benefits) {
    const draft = await buildOrReconcileProposalDraft(extracted, programId, snapshotId, sourceContext, totals);
    if (draft.lowConfidenceCostUsd) totals.costUsd += draft.lowConfidenceCostUsd;
    if (draft.lowConfidenceTokens) {
      totals.inputTokens += draft.lowConfidenceTokens.input;
      totals.outputTokens += draft.lowConfidenceTokens.output;
    }
    if (draft.matchedExistingBenefitId) {
      await supabase.from("benefits").update({ consecutive_absences: 0 }).eq("id", draft.matchedExistingBenefitId);
    }
    await insertProposal(draft.proposal, programId, runId);
    totals.proposalsCreated += 1;
  }
}

async function markVanishedChildren(
  seed: BenefactorSource,
  stillReachableUrls: Set<string>,
  knownChildren: BenefactorSource[],
  seenIdentityKeys: Set<string>
): Promise<void> {
  const vanished = knownChildren.filter((c) => c.url && !stillReachableUrls.has(c.url));
  for (const child of vanished) {
    await supabase.from("benefactor_sources").update({ is_active: false }).eq("id", child.id);
    const { data: benefits } = await supabase
      .from("benefits")
      .select("source_program_id, source_identity_key")
      .eq("last_confirmed_source_id", child.id);
    for (const b of benefits ?? []) {
      if (b.source_identity_key) seenIdentityKeys.delete(`${b.source_program_id}::${b.source_identity_key}`);
    }
  }
}

/**
 * Exploracion completa desde la semilla (DI-TECH-002 v3, seccion 9.4): recorre el sitio
 * ignorando el mapa anterior para la navegacion, pero reutiliza los hashes ya guardados
 * de las sub-fuentes conocidas para no gastar IA de mas en lo que no cambio.
 */
async function exploreFull(
  seed: BenefactorSource,
  seedFetch: Extract<FetchedSource, { ok: true }>,
  programId: string,
  runId: string,
  globalManual: GlobalManualVersion | null,
  profile: BenefactorProfileData,
  totals: RunTotals,
  seenIdentityKeys: Set<string>,
  allSources: BenefactorSource[],
  startedAt: number
): Promise<{ timeExceeded: boolean }> {
  const knownChildren = allSources.filter((s) => s.parent_source_id === seed.id);
  const siteMap = emptySiteMap(seed.id);
  const exploreBudget = { costUsd: 0 };
  const visited = new Set<string>();
  const stillReachable = new Set<string>();
  const frontier: { url: string; via: string }[] = [{ url: seed.url as string, via: seed.url as string }];
  let timeExceeded = false;

  while (frontier.length > 0) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) {
      siteMap.detenida_por = "tiempo";
      timeExceeded = true;
      break;
    }
    if (exploreBudget.costUsd >= seed.explore_cost_cap_usd) {
      siteMap.detenida_por = "costo";
      break;
    }
    if (siteMap.paginas_visitadas_total >= seed.explore_max_pages) {
      siteMap.detenida_por = "limite_de_paginas";
      break;
    }

    const next = frontier.shift();
    if (!next || visited.has(next.url)) continue;
    visited.add(next.url);
    siteMap.paginas_visitadas_total += 1;

    const prefetched = next.url === seed.url ? seedFetch : undefined;
    const outcome = await visitAndRegister(next.url, next.via, seed, programId, runId, globalManual, profile, totals, exploreBudget, prefetched);

    if (outcome.kind === "error") {
      siteMap.descartadas.push({ url: next.url, motivo: outcome.motivo });
      continue;
    }
    stillReachable.add(next.url);

    if (outcome.kind === "tiene_beneficios_page") {
      siteMap.paginas_con_beneficios.push({ source_id: outcome.sourceId, url: next.url, discovered_via_url: next.via });
    } else if (outcome.kind === "pdf") {
      siteMap.pdf_encontrados.push({ source_id: outcome.sourceId, url: next.url, discovered_via_url: next.via, tamano_mb: 0 });
    } else if (outcome.kind === "ya_mapeada") {
      const child = knownChildren.find((c) => c.id === outcome.sourceId);
      if (child?.is_pdf) {
        siteMap.pdf_encontrados.push({ source_id: outcome.sourceId, url: next.url, discovered_via_url: next.via, tamano_mb: 0 });
      } else {
        siteMap.paginas_con_beneficios.push({ source_id: outcome.sourceId, url: next.url, discovered_via_url: next.via });
      }
      totals.sourcesReviewed += 1;
    } else if (outcome.kind === "lleva_a_beneficios") {
      for (const link of outcome.linksToFollow) {
        if (!visited.has(link.url)) frontier.push({ url: link.url, via: next.url });
      }
    } else if (outcome.kind === "descartar") {
      siteMap.descartadas.push({ url: next.url, motivo: outcome.motivo });
    }
  }

  if (!timeExceeded) {
    // Solo se concluye "ya no existe" cuando el recorrido termino (no cuando se corto por
    // tiempo/costo/paginas, para no castigar por un recorrido incompleto - seccion 9.5/9.7).
    await markVanishedChildren(seed, stillReachable, knownChildren, seenIdentityKeys);
  }

  siteMap.last_explored_at = timeExceeded ? null : new Date().toISOString();
  await saveSiteMap(programId, siteMap);
  if (!timeExceeded) {
    await supabase.from("benefactor_sources").update({ last_explored_at: siteMap.last_explored_at }).eq("id", seed.id);
  }

  return { timeExceeded };
}

/**
 * Revision semanal normal de una semilla (seccion 9.4): no vuelve a decidir navegacion
 * salvo que una pagina ya mapeada haya cambiado de hash esta ronda - ahi si se revisan
 * sus enlaces por si aparecieron nuevos, o desaparecieron los que ya conociamos.
 */
async function exploreIncremental(
  seed: BenefactorSource,
  programId: string,
  runId: string,
  globalManual: GlobalManualVersion | null,
  profile: BenefactorProfileData,
  totals: RunTotals,
  seenIdentityKeys: Set<string>,
  allSources: BenefactorSource[],
  changedMappedPages: Map<string, string>,
  startedAt: number
): Promise<void> {
  const knownChildren = allSources.filter((s) => s.parent_source_id === seed.id);
  const changedChildrenOfThisSeed = knownChildren.filter((c) => changedMappedPages.has(c.id) && !c.is_pdf);
  if (changedChildrenOfThisSeed.length === 0) return;

  const exploreBudget = { costUsd: 0 };

  for (const changedPage of changedChildrenOfThisSeed) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) return;
    if (exploreBudget.costUsd >= seed.explore_cost_cap_usd) return;

    const cleanedText = changedMappedPages.get(changedPage.id) as string;
    const links = extractSameDomainLinks(cleanedText, changedPage.url as string);
    const classification = await classifyPageForExploration({ cleanedText, links });
    totals.inputTokens += classification.inputTokens;
    totals.outputTokens += classification.outputTokens;
    totals.costUsd += classification.costUsd;
    exploreBudget.costUsd += classification.costUsd;

    const siblingsOfThisPage = knownChildren.filter((c) => c.discovered_via_url === changedPage.url);
    const currentUrls = new Set(classification.linksToFollow.map((l) => l.url));
    await markVanishedChildren(seed, currentUrls, siblingsOfThisPage, seenIdentityKeys);

    for (const link of classification.linksToFollow) {
      if (exploreBudget.costUsd >= seed.explore_cost_cap_usd) break;
      const alreadyKnown = knownChildren.some((c) => c.url === link.url);
      if (alreadyKnown) continue;
      await visitAndRegister(link.url, changedPage.url as string, seed, programId, runId, globalManual, profile, totals, exploreBudget);
    }
  }
}

export async function handleExplorableSeed(
  seed: BenefactorSource,
  seedFetch: Extract<FetchedSource, { ok: true }>,
  programId: string,
  runId: string,
  globalManual: GlobalManualVersion | null,
  profile: BenefactorProfileData,
  totals: RunTotals,
  seenIdentityKeys: Set<string>,
  allSources: BenefactorSource[],
  changedMappedPages: Map<string, string>,
  startedAt: number
): Promise<{ timeExceeded: boolean }> {
  const siteMap = await loadSiteMap(programId);
  const thresholdMs = FULL_EXPLORE_THRESHOLD_MS[seed.explore_frequency];
  const isFirstTime = !seed.last_explored_at;
  const dueForFull = isFirstTime || Date.now() - new Date(seed.last_explored_at as string).getTime() >= thresholdMs;
  // Reconciliacion inicial (DI-TECH-002 v4): la incremental solo revisita paginas que
  // cambiaron de hash esta ronda - si el benefactor todavia tiene beneficios sin
  // reconciliar, hace falta recorrer TODO el mapa (completa) para darles a todos la
  // oportunidad de emparejar, no solo a los que cambiaron.
  const reconciliationNeedsFullPass = Boolean(totals.reconciliation?.active);

  if (dueForFull || !siteMap || reconciliationNeedsFullPass) {
    return exploreFull(seed, seedFetch, programId, runId, globalManual, profile, totals, seenIdentityKeys, allSources, startedAt);
  }
  await exploreIncremental(seed, programId, runId, globalManual, profile, totals, seenIdentityKeys, allSources, changedMappedPages, startedAt);
  return { timeExceeded: false };
}

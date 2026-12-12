"use client";

import { Fragment, useEffect, useState, useTransition } from "react";
import DetailSheet from "@/components/mia/DetailSheet";
import BenefitThumbnail from "@/components/mia/BenefitThumbnail";
import MiniBenefitCard from "@/components/mia/MiniBenefitCard";
import type { DetailSheetMessage } from "@/lib/mia/uiMessages";
import type { GlobalManualVersion } from "@/lib/agent/types";
import { PREVIEW_DIFF_FIELDS, toProposedPreviewMessage } from "./proposalPreview";
import {
  approveProposalAction,
  approveProposalsBulkAction,
  correctAndApproveProposalAction,
  createBenefactorSourceAction,
  explorarDeNuevoAction,
  getBenefactorMaturityAction,
  listGlobalManualVersionsAction,
  markBenefactorMatureAction,
  rejectProposalAction,
  reclassifyMerchantCategoryAction,
  revertGlobalManualAction,
  toggleSourceActiveAction,
  triggerManualReviewAction,
  updateExploreSettingsAction,
  updateReviewFrequencyAction,
  uploadDocumentoCargadoAction,
} from "./actions";
import type {
  MerchantEnOtrosRow,
  MiaCategoryRow,
  ProgramRow,
  ProposalRow,
  RunRow,
  SourceRow,
  UnreconciledBenefitRow,
} from "./data";
import type { SiteMap } from "@/lib/agent/types";

type Tab = "fuentes" | "revisiones" | "propuestas" | "categorias";

const EDITABLE_FIELDS = ["title", "category", "conditions", "redemptionInstructions", "valid_until", "address", "city"] as const;

const PROPOSAL_TYPE_LABELS: Record<string, string> = {
  nuevo: "Nuevo",
  cambio: "Cambio",
  confirmar: "Confirmar",
  inactivar: "Inactivar",
  por_vencer: "Por vencer",
};

/** Sugerencia sin IA (confirmada por el humano que corrige) - DI-TECH-002 v5, seccion 4. */
function suggestScope(field: string): "global" | "benefactor" {
  return field === "title" || field === "merchantName" ? "global" : "benefactor";
}

function computeDiff(proposal: ProposalRow): { field: string; label: string; before: string; after: string }[] {
  const data = proposal.proposed_data as Record<string, unknown>;
  const previous = proposal.previous_data as Record<string, unknown> | null;
  if (!previous) return [];
  return PREVIEW_DIFF_FIELDS.filter((f) => String(previous[f.previousKey] ?? "") !== String(data[f.proposedKey] ?? "")).map((f) => ({
    field: f.proposedKey,
    label: f.label,
    before: String(previous[f.previousKey] ?? "-"),
    after: String(data[f.proposedKey] ?? "-"),
  }));
}

export default function VigilantePanel({
  programs,
  sources,
  runs,
  proposals,
  categories,
  merchantsEnOtros,
  siteMaps,
  sourceUrlsBySnapshot,
  photoByProposal,
  currentBenefitMessageByProposal,
  unreconciledBenefits,
}: {
  programs: ProgramRow[];
  sources: SourceRow[];
  runs: RunRow[];
  proposals: ProposalRow[];
  categories: MiaCategoryRow[];
  merchantsEnOtros: MerchantEnOtrosRow[];
  siteMaps: Record<string, SiteMap | null>;
  sourceUrlsBySnapshot: Record<string, string | null>;
  photoByProposal: Record<string, string | null>;
  currentBenefitMessageByProposal: Record<string, DetailSheetMessage | null>;
  unreconciledBenefits: UnreconciledBenefitRow[];
}) {
  const [tab, setTab] = useState<Tab>("propuestas");

  return (
    <div>
      <nav className="flex gap-4 border-b border-zinc-200 px-1">
        {([
          ["fuentes", "Fuentes"],
          ["revisiones", "Revisiones"],
          ["propuestas", `Propuestas pendientes (${proposals.length})`],
          ["categorias", `Categorías MIA (${merchantsEnOtros.length} en Otros)`],
        ] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`border-b-2 px-1 py-2 text-sm font-semibold ${
              tab === key ? "border-zinc-900 text-zinc-900" : "border-transparent text-zinc-400 hover:text-zinc-700"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="py-4">
        {tab === "fuentes" && <FuentesTab programs={programs} sources={sources} />}
        {tab === "revisiones" && <RevisionesTab programs={programs} runs={runs} siteMaps={siteMaps} />}
        {tab === "propuestas" && (
          <PropuestasTab
            proposals={proposals}
            programs={programs}
            sourceUrlsBySnapshot={sourceUrlsBySnapshot}
            photoByProposal={photoByProposal}
            currentBenefitMessageByProposal={currentBenefitMessageByProposal}
            unreconciledBenefits={unreconciledBenefits}
          />
        )}
        {tab === "categorias" && <CategoriasTab categories={categories} merchants={merchantsEnOtros} />}
      </div>
    </div>
  );
}

function FuentesTab({ programs, sources }: { programs: ProgramRow[]; sources: SourceRow[] }) {
  const [pending, startTransition] = useTransition();
  const [programId, setProgramId] = useState(programs[0]?.id ?? "");
  const [mechanism, setMechanism] = useState<"pagina_publica" | "documento_cargado">("pagina_publica");
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [explore, setExplore] = useState(false);
  const [exploreError, setExploreError] = useState<string | null>(null);
  const [expandedSeedId, setExpandedSeedId] = useState<string | null>(null);

  const topLevelSources = sources.filter((s) => !s.parent_source_id);

  async function handleSubmit() {
    let storagePath: string | null = null;
    if (mechanism === "documento_cargado" && file) {
      const formData = new FormData();
      formData.set("file", file);
      formData.set("programId", programId);
      const result = await uploadDocumentoCargadoAction(formData);
      storagePath = result.storagePath;
    }
    await createBenefactorSourceAction({
      programId,
      mechanism,
      url: mechanism === "pagina_publica" ? url : null,
      storagePath,
      isPublic: mechanism === "documento_cargado" ? isPublic : true,
      label: label || null,
      explore: mechanism === "pagina_publica" ? explore : false,
    });
    setUrl("");
    setLabel("");
    setFile(null);
    setExplore(false);
  }

  function explorarDeNuevo(sourceId: string, sourceProgramId: string) {
    setExploreError(null);
    startTransition(() => {
      explorarDeNuevoAction(sourceId, sourceProgramId)
        .then((result) => {
          if (!result.ok) setExploreError(result.error);
        })
        .catch((err) => setExploreError(err instanceof Error ? err.message : "Error desconocido."));
    });
  }

  return (
    <div className="space-y-6 text-sm">
      <section className="space-y-2 rounded border border-zinc-200 p-3">
        <h3 className="font-semibold">Agregar fuente</h3>
        <select className="border p-1" value={programId} onChange={(e) => setProgramId(e.target.value)}>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          className="border p-1"
          value={mechanism}
          onChange={(e) => setMechanism(e.target.value as "pagina_publica" | "documento_cargado")}
        >
          <option value="pagina_publica">Página pública</option>
          <option value="documento_cargado">Documento cargado</option>
        </select>
        {mechanism === "pagina_publica" ? (
          <>
            <input className="w-full border p-1" placeholder="https://..." value={url} onChange={(e) => setUrl(e.target.value)} />
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={explore} onChange={(e) => setExplore(e.target.checked)} />
              Semilla de exploración (la IA navega el sitio desde esta URL - sección 9, DI-TECH-002 v3)
            </label>
          </>
        ) : (
          <div className="flex items-center gap-2">
            <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
              Público (&quot;Ver condiciones oficiales&quot;)
            </label>
          </div>
        )}
        <input className="w-full border p-1" placeholder="Etiqueta (ej. Catálogo 2026)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <button
          disabled={pending}
          onClick={() => startTransition(handleSubmit)}
          className="rounded bg-zinc-900 px-3 py-1 text-white disabled:opacity-50"
        >
          Guardar fuente
        </button>
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold">Fuentes existentes</h3>
        {exploreError && <p className="rounded bg-red-50 p-2 text-xs text-red-700">{exploreError}</p>}
        <table className="w-full text-left">
          <thead>
            <tr className="text-xs text-zinc-500">
              <th>Benefactor</th>
              <th>Tipo</th>
              <th>URL</th>
              <th>Etiqueta</th>
              <th>Pública</th>
              <th>Activa</th>
              <th>Exploración</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {topLevelSources.map((s) => {
              const children = sources.filter((c) => c.parent_source_id === s.id);
              return (
                <Fragment key={s.id}>
                  <tr className="border-t border-zinc-100">
                    <td>{programs.find((p) => p.id === s.program_id)?.name ?? s.program_id}</td>
                    <td>{s.mechanism}</td>
                    <td>{s.url ?? "-"}</td>
                    <td>{s.label ?? "-"}</td>
                    <td>{s.mechanism === "documento_cargado" ? (s.is_public ? "Sí" : "No") : "—"}</td>
                    <td>{s.is_active ? "Sí" : "No"}</td>
                    <td>
                      {s.explore ? (
                        <>
                          Semilla · {children.length} sub-fuentes
                          {s.last_explored_at && ` · explorada ${new Date(s.last_explored_at).toLocaleDateString("es-CO")}`}
                          {children.length > 0 && (
                            <>
                              {" "}
                              <button className="text-blue-700 underline" onClick={() => setExpandedSeedId(expandedSeedId === s.id ? null : s.id)}>
                                {expandedSeedId === s.id ? "ocultar" : "ver"}
                              </button>
                            </>
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="space-x-2">
                      <button
                        className="text-xs text-blue-700 underline"
                        onClick={() => startTransition(() => toggleSourceActiveAction(s.id, !s.is_active))}
                      >
                        {s.is_active ? "Inactivar" : "Activar"}
                      </button>
                      {s.mechanism === "pagina_publica" && (
                        <button
                          className="text-xs text-blue-700 underline"
                          onClick={() =>
                            startTransition(() =>
                              updateExploreSettingsAction(s.id, {
                                explore: !s.explore,
                                exploreMaxPages: s.explore_max_pages,
                                exploreMaxPdfMb: s.explore_max_pdf_mb,
                                explorePauseMs: s.explore_pause_ms,
                                exploreCostCapUsd: s.explore_cost_cap_usd,
                                exploreFrequency: s.explore_frequency,
                              })
                            )
                          }
                        >
                          {s.explore ? "Quitar semilla" : "Convertir en semilla"}
                        </button>
                      )}
                      {s.explore && (
                        <button
                          disabled={pending}
                          className="text-xs text-blue-700 underline disabled:opacity-50"
                          onClick={() => explorarDeNuevo(s.id, s.program_id)}
                        >
                          Explorar de nuevo
                        </button>
                      )}
                    </td>
                  </tr>
                  {expandedSeedId === s.id && (
                    <tr className="border-t border-zinc-100 bg-zinc-50">
                      <td colSpan={8} className="p-2">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="text-zinc-500">
                              <th>URL</th>
                              <th>Tipo</th>
                              <th>Descubierta vía</th>
                              <th>Activa</th>
                            </tr>
                          </thead>
                          <tbody>
                            {children.map((c) => (
                              <tr key={c.id} className="border-t border-zinc-200">
                                <td>{c.url}</td>
                                <td>{c.is_pdf ? "PDF" : "página"}</td>
                                <td>{c.discovered_via_url ?? "-"}</td>
                                <td>{c.is_active ? "Sí" : "No"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function RevisionesTab({
  programs,
  runs,
  siteMaps,
}: {
  programs: ProgramRow[];
  runs: RunRow[];
  siteMaps: Record<string, SiteMap | null>;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  function runReview(programId: string) {
    setError(null);
    startTransition(() => {
      triggerManualReviewAction(programId)
        .then((result) => {
          if (!result.ok) setError(result.error);
        })
        .catch((err) => setError(err instanceof Error ? err.message : "Error desconocido al disparar la revisión."));
    });
  }

  const needle = filter.trim().toLowerCase();
  const filteredPrograms = needle ? programs.filter((p) => p.name.toLowerCase().includes(needle)) : programs;

  const summary = filteredPrograms
    .map((p) => {
      const programRuns = runs.filter((r) => r.program_id === p.id);
      const totalCost = programRuns.reduce((sum, r) => sum + Number(r.cost_usd), 0);
      return { program: p, programRuns, totalCost, totalRuns: programRuns.length, lastRun: programRuns[0] ?? null };
    })
    .sort((a, b) => b.totalCost - a.totalCost);

  return (
    <div className="space-y-6 text-sm">
      <GlobalManualSection />

      <section className="space-y-2 rounded border border-zinc-200 p-3">
        <h3 className="font-semibold">Probar revisión</h3>
        {error && <p className="rounded bg-red-50 p-2 text-xs text-red-700">{error}</p>}
        <input
          className="w-full max-w-xs border p-1 text-xs"
          placeholder="Filtrar benefactor..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          {filteredPrograms.map((p) => (
            <div key={p.id} className="flex items-center gap-2 rounded border border-zinc-200 p-2">
              <span>{p.name}</span>
              <select
                className="border text-xs"
                defaultValue={p.review_frequency}
                onChange={(e) =>
                  startTransition(() =>
                    updateReviewFrequencyAction(p.id, e.target.value as "semanal" | "mensual", p.review_active)
                  )
                }
              >
                <option value="semanal">Semanal</option>
                <option value="mensual">Mensual</option>
              </select>
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  defaultChecked={p.review_active}
                  onChange={(e) =>
                    startTransition(() => updateReviewFrequencyAction(p.id, p.review_frequency, e.target.checked))
                  }
                />
                Activa
              </label>
              <button
                disabled={pending}
                className="rounded bg-zinc-900 px-2 py-1 text-xs text-white disabled:opacity-50"
                onClick={() => runReview(p.id)}
              >
                Probar revisión
              </button>
            </div>
          ))}
          {filteredPrograms.length === 0 && <p className="text-zinc-500">Ningún benefactor coincide con el filtro.</p>}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold">Historial por benefactor</h3>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-zinc-500">
              <th>Benefactor</th>
              <th>Ejecuciones</th>
              <th>Última ejecución</th>
              <th>Último estado</th>
              <th>Costo total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {summary.map(({ program, programRuns, totalCost, totalRuns, lastRun }) => (
              <Fragment key={program.id}>
                <tr className="border-t border-zinc-100">
                  <td>{program.name}</td>
                  <td>{totalRuns}</td>
                  <td>{lastRun ? new Date(lastRun.started_at).toLocaleString("es-CO") : "—"}</td>
                  <td>{lastRun?.status ?? "—"}</td>
                  <td>${totalCost.toFixed(4)}</td>
                  <td>
                    {totalRuns > 0 && (
                      <button
                        className="text-blue-700 underline"
                        onClick={() => setExpandedId(expandedId === program.id ? null : program.id)}
                      >
                        {expandedId === program.id ? "Ocultar detalle" : "Ver detalle"}
                      </button>
                    )}
                  </td>
                </tr>
                {expandedId === program.id && (
                  <tr className="border-t border-zinc-100 bg-zinc-50">
                    <td colSpan={6} className="p-2">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-zinc-500">
                            <th>Inicio</th>
                            <th>Estado</th>
                            <th>Disparado por</th>
                            <th>Fuentes</th>
                            <th>Cambios</th>
                            <th>Propuestas</th>
                            <th>Costo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {programRuns.map((r) => (
                            <tr key={r.id} className="border-t border-zinc-200">
                              <td>{new Date(r.started_at).toLocaleString("es-CO")}</td>
                              <td>{r.status}</td>
                              <td>{r.triggered_by}</td>
                              <td>{r.sources_reviewed}</td>
                              <td>{r.changes_detected}</td>
                              <td>{r.proposals_created}</td>
                              <td>${Number(r.cost_usd).toFixed(4)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {siteMaps[program.id] && <SiteMapReport siteMap={siteMaps[program.id] as SiteMap} />}
                      <BenefactorMaturityPanel programId={program.id} programName={program.name} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

/** DI-TECH-002 v5, seccion 4 - % de aprobadas sin correccion en las ultimas revisiones y el boton "Marcar como maduro" (decision del CEO, nunca automatico). */
function BenefactorMaturityPanel({ programId, programName }: { programId: string; programName: string }) {
  const [pending, startTransition] = useTransition();
  const [data, setData] = useState<{ history: { runId: string; approved: number; corrected: number; pct: number }[]; suggestMature: boolean } | null>(
    null
  );
  const [isMature, setIsMature] = useState(false);

  useEffect(() => {
    getBenefactorMaturityAction(programId).then(setData);
  }, [programId]);

  if (!data || data.history.length === 0) return null;

  return (
    <div className="mt-3 space-y-1 rounded border border-zinc-200 p-2 text-xs">
      <h4 className="font-semibold">Madurez del benefactor (sección 4)</h4>
      <ul className="list-inside list-disc">
        {data.history.map((h) => (
          <li key={h.runId}>
            {h.pct.toFixed(0)}% aprobadas sin corrección ({h.approved} de {h.approved + h.corrected})
          </li>
        ))}
      </ul>
      {data.suggestMature && !isMature && (
        <button
          disabled={pending}
          className="rounded bg-emerald-700 px-2 py-1 text-white disabled:opacity-50"
          onClick={() =>
            startTransition(() => {
              markBenefactorMatureAction(programId, programName).then(() => setIsMature(true));
            })
          }
        >
          Marcar como maduro (consolida sus lecciones globales en el manual)
        </button>
      )}
      {isMature && <p className="text-emerald-700">Marcado como maduro - lecciones globales consolidadas.</p>}
    </div>
  );
}

/** DI-TECH-002 v5, seccion 4 - historial de versiones del manual global, revertible desde el admin. */
function GlobalManualSection() {
  const [pending, startTransition] = useTransition();
  const [versions, setVersions] = useState<GlobalManualVersion[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open && !versions) listGlobalManualVersionsAction().then(setVersions);
  }, [open, versions]);

  return (
    <section className="space-y-2 rounded border border-zinc-200 p-3">
      <button className="font-semibold text-blue-700 underline" onClick={() => setOpen((v) => !v)}>
        Manual global de Descuentos Inteligentes {open ? "▲" : "▼"}
      </button>
      {open && !versions && <p className="text-xs text-zinc-500">Cargando...</p>}
      {open && versions && (
        <div className="space-y-2 text-xs">
          {versions.map((v, i) => (
            <div key={v.id} className="rounded border border-zinc-200 p-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold">
                  v{v.version} {i === 0 && <span className="text-emerald-700">(vigente)</span>}
                </span>
                {i !== 0 && (
                  <button
                    disabled={pending}
                    className="rounded border px-2 py-0.5 disabled:opacity-50"
                    onClick={() =>
                      startTransition(() => {
                        revertGlobalManualAction(v.id).then(() => setVersions(null));
                      })
                    }
                  >
                    Revertir a esta versión
                  </button>
                )}
              </div>
              <p className="text-zinc-500">
                {v.changelog} {v.contributedByProgramName && `· aportado por ${v.contributedByProgramName}`} ·{" "}
                {new Date(v.createdAt).toLocaleString("es-CO")}
              </p>
              <details className="mt-1">
                <summary className="cursor-pointer text-blue-700">Ver reglas y {v.examples.length} ejemplos</summary>
                <pre className="mt-1 whitespace-pre-wrap text-zinc-600">{v.rules}</pre>
              </details>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function SiteMapReport({ siteMap }: { siteMap: SiteMap }) {
  return (
    <div className="mt-3 space-y-2 rounded border border-zinc-200 p-2">
      <h4 className="font-semibold">Mapa de exploración (sección 9.8)</h4>
      <p>
        {siteMap.paginas_visitadas_total} páginas visitadas · {siteMap.paginas_con_beneficios.length} con beneficios ·{" "}
        {siteMap.pdf_encontrados.length} PDF · {siteMap.descartadas.length} descartadas
        {siteMap.last_explored_at && ` · última exploración completa: ${new Date(siteMap.last_explored_at).toLocaleString("es-CO")}`}
        {siteMap.detenida_por && ` · corte parcial por: ${siteMap.detenida_por}`}
      </p>
      {siteMap.descartadas.length > 0 && (
        <details>
          <summary className="cursor-pointer text-blue-700">Ver descartadas</summary>
          <ul className="ml-4 list-disc">
            {siteMap.descartadas.map((d, i) => (
              <li key={i}>
                {d.url} — {d.motivo}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function PropuestasTab({
  proposals,
  programs,
  sourceUrlsBySnapshot,
  photoByProposal,
  currentBenefitMessageByProposal,
  unreconciledBenefits,
}: {
  proposals: ProposalRow[];
  programs: ProgramRow[];
  sourceUrlsBySnapshot: Record<string, string | null>;
  photoByProposal: Record<string, string | null>;
  currentBenefitMessageByProposal: Record<string, DetailSheetMessage | null>;
  unreconciledBenefits: UnreconciledBenefitRow[];
}) {
  const [typeFilter, setTypeFilter] = useState("todos");
  const [confidenceFilter, setConfidenceFilter] = useState("todas");
  const [selectedConfirmar, setSelectedConfirmar] = useState<Set<string>>(new Set());
  const [bulkPending, startBulkTransition] = useTransition();
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewShowCurrent, setPreviewShowCurrent] = useState(false);

  function programName(id: string): string {
    return programs.find((p) => p.id === id)?.name ?? id;
  }

  const counts = proposals.reduce<Record<string, number>>((acc, p) => {
    acc[p.proposal_type] = (acc[p.proposal_type] ?? 0) + 1;
    return acc;
  }, {});

  const filtered = proposals.filter(
    (p) => (typeFilter === "todos" || p.proposal_type === typeFilter) && (confidenceFilter === "todas" || p.confidence === confidenceFilter)
  );
  const nuevoList = filtered.filter((p) => p.proposal_type === "nuevo");
  const cambioList = filtered.filter((p) => p.proposal_type === "cambio");
  const inactivarList = filtered.filter((p) => p.proposal_type === "inactivar");
  const confirmarList = filtered.filter((p) => p.proposal_type === "confirmar");
  const porVencerList = filtered.filter((p) => p.proposal_type === "por_vencer");

  function toggleConfirmar(id: string) {
    setSelectedConfirmar((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function approveSelected() {
    setBulkError(null);
    const ids = [...selectedConfirmar];
    startBulkTransition(() => {
      approveProposalsBulkAction(ids)
        .then((results) => {
          const failed = results.filter((r) => !r.ok);
          if (failed.length > 0) {
            setBulkError(`${failed.length} de ${ids.length} no se pudieron aprobar: ${failed.map((f) => f.error).join("; ")}`);
          }
          setSelectedConfirmar(new Set());
        })
        .catch((err) => setBulkError(err instanceof Error ? err.message : "Error desconocido al aprobar en bloque."));
    });
  }

  function openPreview(id: string) {
    setPreviewShowCurrent(false);
    setPreviewId(id);
  }

  const previewProposal = previewId ? proposals.find((p) => p.id === previewId) ?? null : null;
  const previewCurrentMessage = previewProposal?.benefit_id ? currentBenefitMessageByProposal[previewProposal.benefit_id] ?? null : null;
  const previewProposedMessage = previewProposal
    ? toProposedPreviewMessage(previewProposal, programName(previewProposal.program_id), photoByProposal[previewProposal.id] ?? null)
    : null;
  const previewDiff = previewProposal ? computeDiff(previewProposal) : [];

  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-3 rounded border border-zinc-200 p-2 text-xs">
        <span className="font-semibold">
          {proposals.length} pendientes · Nuevo {counts.nuevo ?? 0} · Cambio {counts.cambio ?? 0} · Confirmar {counts.confirmar ?? 0} · Inactivar{" "}
          {counts.inactivar ?? 0} · Por vencer {counts.por_vencer ?? 0}
        </span>
        <select className="border p-1" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="todos">Todos los tipos</option>
          {Object.entries(PROPOSAL_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select className="border p-1" value={confidenceFilter} onChange={(e) => setConfidenceFilter(e.target.value)}>
          <option value="todas">Toda confianza</option>
          <option value="alto">Alta</option>
          <option value="medio">Media</option>
          <option value="bajo">Baja</option>
        </select>
      </div>

      {proposals.length === 0 && <p className="text-zinc-500">No hay propuestas pendientes.</p>}

      {nuevoList.length > 0 && (
        <section className="space-y-3 rounded border border-zinc-200 p-3">
          <h3 className="font-semibold">{`Nuevo (${nuevoList.length}) — ningún beneficio de este comercio existe todavía en el catálogo`}</h3>
          <div className="space-y-2">
            {nuevoList.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                programName={programName(p.program_id)}
                photoUrl={photoByProposal[p.id] ?? null}
                currentMessage={p.benefit_id ? currentBenefitMessageByProposal[p.benefit_id] ?? null : null}
                sourceUrl={sourceUrlsBySnapshot[p.source_snapshot_id] ?? null}
                onPreview={openPreview}
              />
            ))}
          </div>
        </section>
      )}

      {cambioList.length > 0 && (
        <section className="space-y-3 rounded border border-zinc-200 p-3">
          <h3 className="font-semibold">{`Cambio (${cambioList.length}) — mismo comercio, cambiaron datos respecto al catálogo`}</h3>
          <div className="space-y-2">
            {cambioList.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                programName={programName(p.program_id)}
                photoUrl={photoByProposal[p.id] ?? null}
                currentMessage={p.benefit_id ? currentBenefitMessageByProposal[p.benefit_id] ?? null : null}
                sourceUrl={sourceUrlsBySnapshot[p.source_snapshot_id] ?? null}
                onPreview={openPreview}
              />
            ))}
          </div>
        </section>
      )}

      {inactivarList.length > 0 && (
        <section className="space-y-3 rounded border border-zinc-200 p-3">
          <h3 className="font-semibold">{`Inactivar (${inactivarList.length}) — no aparecieron en revisiones repetidas, dejarán de mostrarse`}</h3>
          <div className="space-y-2">
            {inactivarList.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                programName={programName(p.program_id)}
                photoUrl={photoByProposal[p.id] ?? null}
                currentMessage={p.benefit_id ? currentBenefitMessageByProposal[p.benefit_id] ?? null : null}
                sourceUrl={sourceUrlsBySnapshot[p.source_snapshot_id] ?? null}
                onPreview={openPreview}
              />
            ))}
          </div>
        </section>
      )}

      {confirmarList.length > 0 && (
        <section className="space-y-2 rounded border border-zinc-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Confirmar ({confirmarList.length}) — coinciden con el catálogo existente, sin cambios</h3>
            <button
              disabled={bulkPending || selectedConfirmar.size === 0}
              className="rounded bg-green-700 px-2 py-1 text-xs text-white disabled:opacity-50"
              onClick={approveSelected}
            >
              Aprobar seleccionados ({selectedConfirmar.size})
            </button>
          </div>
          {bulkError && <p className="rounded bg-red-50 p-2 text-xs text-red-700">{bulkError}</p>}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
            {confirmarList.map((p) => {
              const data = p.proposed_data as Record<string, unknown>;
              return (
                <div key={p.id} className="relative">
                  <button
                    type="button"
                    onClick={() => openPreview(p.id)}
                    className="flex w-full flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left shadow-sm transition hover:shadow-md"
                  >
                    <div className="relative h-24 w-full">
                      <BenefitThumbnail imageUrl={photoByProposal[p.id] ?? null} title={String(data.title ?? "-")} className="h-full w-full" />
                    </div>
                    <div className="px-2 py-1.5">
                      <div className="line-clamp-2 text-xs font-bold leading-tight text-mia-ink">{String(data.title ?? "-")}</div>
                    </div>
                  </button>
                  <label className="absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded bg-white/90 shadow">
                    <input type="checkbox" checked={selectedConfirmar.has(p.id)} onChange={() => toggleConfirmar(p.id)} />
                  </label>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {porVencerList.length > 0 && (
        <section className="space-y-2 rounded border border-zinc-200 p-3">
          <h3 className="font-semibold">Por vencer ({porVencerList.length})</h3>
          <div className="space-y-2">
            {porVencerList.map((p) => (
              <PorVencerRow key={p.id} proposal={p} programName={programName(p.program_id)} />
            ))}
          </div>
        </section>
      )}

      {unreconciledBenefits.length > 0 && (
        <section className="space-y-2 rounded border border-amber-200 bg-amber-50 p-3">
          <h3 className="font-semibold text-amber-900">
            No encontrado en la fuente ({unreconciledBenefits.length}) — solo revisión, no genera ninguna acción
          </h3>
          <p className="text-amber-800">
            La reconciliación inicial todavía no pudo emparejar estos beneficios con ningún hallazgo. No es una propuesta: no se puede
            aprobar/rechazar desde aquí. Si de verdad desaparecieron de la fuente, la regla normal de ausencias los propondrá para inactivar
            más adelante.
          </p>
          <ul className="list-inside list-disc">
            {unreconciledBenefits.map((b) => (
              <li key={b.id}>
                {b.title} {b.category && `· ${b.category}`} · {programName(b.program_id)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {previewProposal && previewProposedMessage && (
        <>
          <div className="fixed inset-x-0 top-0 z-[60] flex flex-wrap items-center justify-between gap-2 bg-zinc-900 px-4 py-2 text-xs text-white">
            <div className="flex items-center gap-2">
              <span className="font-semibold">{PROPOSAL_TYPE_LABELS[previewProposal.proposal_type] ?? previewProposal.proposal_type}</span>
              {previewCurrentMessage && (
                <div className="flex gap-1">
                  <button
                    className={`rounded px-2 py-0.5 ${!previewShowCurrent ? "bg-white text-zinc-900" : "bg-zinc-700"}`}
                    onClick={() => setPreviewShowCurrent(false)}
                  >
                    Propuesto
                  </button>
                  <button
                    className={`rounded px-2 py-0.5 ${previewShowCurrent ? "bg-white text-zinc-900" : "bg-zinc-700"}`}
                    onClick={() => setPreviewShowCurrent(true)}
                  >
                    Actual
                  </button>
                </div>
              )}
              {previewProposal.proposal_type === "inactivar" && (
                <span className="rounded bg-amber-600 px-2 py-0.5">Dejará de mostrarse</span>
              )}
            </div>
            {previewDiff.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {previewDiff.map((d) => (
                  <span key={d.label} className="rounded border border-red-400 bg-red-950/40 px-1.5 py-0.5">
                    Cambió: {d.label} {d.before} → {d.after}
                  </span>
                ))}
              </div>
            )}
          </div>
          <DetailSheet
            message={previewShowCurrent && previewCurrentMessage ? previewCurrentMessage : previewProposedMessage}
            onClose={() => setPreviewId(null)}
          />
        </>
      )}
    </div>
  );
}

/**
 * Tarjeta real (DI-TECH-002 v5, seccion 5 + correccion DI-TECH-S1.2, 2026-12-11, seccion
 * 3) para una propuesta: "cambio" muestra Actual/Propuesta lado a lado con el campo que
 * cambio resaltado en rojo sobre la tarjeta misma (no solo en la lista de abajo); "nuevo"
 * e "inactivar" muestran una sola tarjeta. Clic en cualquiera abre el detalle completo
 * (el mismo DetailSheet que ve el beneficiario) via onPreview.
 */
function ProposalCard({
  proposal,
  programName,
  photoUrl,
  currentMessage,
  sourceUrl,
  onPreview,
}: {
  proposal: ProposalRow;
  programName: string;
  photoUrl: string | null;
  currentMessage: DetailSheetMessage | null;
  sourceUrl: string | null;
  onPreview: (id: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const data = proposal.proposed_data as Record<string, unknown>;
  const previous = proposal.previous_data as Record<string, unknown> | null;
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(EDITABLE_FIELDS.map((f) => [f, String(data[f] ?? "")]))
  );
  const [scopes, setScopes] = useState<Record<string, "global" | "benefactor">>({});

  const confidenceColor =
    proposal.confidence === "alto" ? "text-green-700" : proposal.confidence === "medio" ? "text-amber-700" : "text-red-700";
  const diff = computeDiff(proposal);
  const diffFields = new Set(diff.map((d) => d.field));
  const canEdit = proposal.proposal_type !== "inactivar" && proposal.proposal_type !== "por_vencer";
  const title = String(data.title ?? previous?.title ?? "(sin título)");

  function handleCorrectAndApprove() {
    const corrections = EDITABLE_FIELDS.filter((f) => fields[f] !== String(data[f] ?? "")).map((f) => ({
      campo: f,
      antes: String(data[f] ?? ""),
      despues: fields[f],
      scope: scopes[f] ?? suggestScope(f),
    }));
    const correctedData = { ...proposal.proposed_data, ...fields };
    startTransition(() => correctAndApproveProposalAction(proposal.id, correctedData, corrections));
  }

  // previous_data de un "cambio"/"confirmar" trae los campos reales del beneficio (ver
  // reviewCycle.ts); para "inactivar" solo trae {status:"activo"} - ahi se cae a
  // currentMessage (getBenefitFull + toPreviewMessage, cargado server-side en data.ts).
  const previousHasFields = Boolean(previous && previous.title);
  const actualTitle = previousHasFields ? String(previous!.title) : currentMessage?.title ?? null;
  const actualConditions = previousHasFields ? ((previous!.conditions as string) ?? null) : currentMessage?.description ?? null;
  const actualCity = previousHasFields ? ((previous!.city as string) ?? null) : null;

  const proposedCard = (
    <button type="button" onClick={() => onPreview(proposal.id)} className="w-36 text-left">
      <MiniBenefitCard
        title={title}
        tagText={programName}
        imageUrl={photoUrl}
        conditions={(data.conditions as string) ?? null}
        city={(data.city as string) ?? null}
        highlight={{ discount: diffFields.has("conditions"), title: diffFields.has("title"), city: diffFields.has("city") }}
      />
    </button>
  );

  const actualCard =
    actualTitle !== null ? (
      <button type="button" onClick={() => onPreview(proposal.id)} className="w-36 text-left">
        <MiniBenefitCard title={actualTitle} tagText={programName} imageUrl={photoUrl} conditions={actualConditions} city={actualCity} />
      </button>
    ) : null;

  return (
    <div className="space-y-2 rounded border border-zinc-200 p-2 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold">
          {PROPOSAL_TYPE_LABELS[proposal.proposal_type] ?? proposal.proposal_type} · {title} · {programName}
        </span>
        <span className={confidenceColor}>Confianza: {proposal.confidence}</span>
      </div>
      <p className="text-zinc-500">{proposal.confidence_reason}</p>

      {proposal.proposal_type === "cambio" && actualCard ? (
        <div className="flex items-center gap-3">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase text-zinc-400">Actual</p>
            {actualCard}
          </div>
          <span className="text-zinc-400">→</span>
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase text-zinc-400">Propuesta</p>
            {proposedCard}
          </div>
        </div>
      ) : (
        (proposal.proposal_type === "inactivar" ? actualCard : null) ?? proposedCard
      )}

      {proposal.proposal_type === "inactivar" && (
        <p className="rounded bg-amber-50 p-1.5 text-amber-800">Dejará de mostrarse en MIA.</p>
      )}

      {diff.length > 0 && (
        <div className="space-y-1">
          {diff.map((d) => (
            <p key={d.label} className="rounded border-l-4 border-red-600 bg-red-50 p-1 text-red-800">
              ⚠ Cambió: {d.label} {d.before} → {d.after}
            </p>
          ))}
        </div>
      )}

      <p className="text-zinc-400">Clic en una tarjeta para ver el detalle que ve el beneficiario, con los cambios resaltados.</p>

      {editing && (
        <div className="mt-2 space-y-1">
          {EDITABLE_FIELDS.map((f) => (
            <div key={f} className="flex items-center gap-1">
              <input
                className="flex-1 border p-1"
                value={fields[f]}
                onChange={(e) => setFields((prev) => ({ ...prev, [f]: e.target.value }))}
                placeholder={f}
              />
              {fields[f] !== String(data[f] ?? "") && (
                <select
                  className="border text-[10px]"
                  value={scopes[f] ?? suggestScope(f)}
                  onChange={(e) => setScopes((prev) => ({ ...prev, [f]: e.target.value as "global" | "benefactor" }))}
                >
                  <option value="global">Lección global</option>
                  <option value="benefactor">Solo este benefactor</option>
                </select>
              )}
            </div>
          ))}
        </div>
      )}

      <details className="mt-1">
        <summary className="cursor-pointer text-blue-700">Ver datos técnicos</summary>
        <div className="mt-1 grid grid-cols-2 gap-2">
          <pre className="whitespace-pre-wrap text-zinc-600">{JSON.stringify(proposal.previous_data, null, 1)}</pre>
          <pre className="whitespace-pre-wrap text-zinc-600">{JSON.stringify(proposal.proposed_data, null, 1)}</pre>
        </div>
      </details>

      <div className="mt-2 flex flex-wrap gap-2">
        {sourceUrl && (
          <a className="rounded border px-2 py-1 text-blue-700 underline" href={sourceUrl} target="_blank" rel="noreferrer">
            Ver fuente
          </a>
        )}
        {!editing && (
          <button
            disabled={pending}
            className="rounded bg-green-700 px-2 py-1 text-white disabled:opacity-50"
            onClick={() => startTransition(() => approveProposalAction(proposal.id))}
          >
            Aprobar
          </button>
        )}
        {canEdit &&
          (editing ? (
            <button disabled={pending} className="rounded bg-blue-700 px-2 py-1 text-white disabled:opacity-50" onClick={handleCorrectAndApprove}>
              Guardar y aprobar
            </button>
          ) : (
            <button className="rounded border px-2 py-1" onClick={() => setEditing(true)}>
              Corregir
            </button>
          ))}
        <button
          disabled={pending}
          className="rounded border border-red-300 px-2 py-1 text-red-700 disabled:opacity-50"
          onClick={() => startTransition(() => rejectProposalAction(proposal.id))}
        >
          Rechazar
        </button>
      </div>
    </div>
  );
}

function PorVencerRow({ proposal, programName }: { proposal: ProposalRow; programName: string }) {
  const [pending, startTransition] = useTransition();
  const data = proposal.proposed_data as Record<string, unknown>;
  return (
    <div className="rounded border border-blue-200 bg-blue-50 p-2 text-xs text-blue-800">
      {programName} · Vence el {String(data.valid_until ?? "-")}
      <button
        disabled={pending}
        className="ml-2 rounded bg-green-700 px-2 py-0.5 text-white disabled:opacity-50"
        onClick={() => startTransition(() => approveProposalAction(proposal.id))}
      >
        Aprobar (crear tarea)
      </button>
      <button
        disabled={pending}
        className="ml-2 rounded border border-red-300 px-2 py-0.5 text-red-700 disabled:opacity-50"
        onClick={() => startTransition(() => rejectProposalAction(proposal.id))}
      >
        Rechazar
      </button>
    </div>
  );
}

function CategoriasTab({ categories, merchants }: { categories: MiaCategoryRow[]; merchants: MerchantEnOtrosRow[] }) {
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-4 text-sm">
      <a href="/admin/informes/vigencia-categoria" className="text-xs text-blue-700 underline">
        Ver informe de vigencia por categoría del benefactor
      </a>
      <section>
        <h3 className="font-semibold">Vocabulario</h3>
        <ul className="list-inside list-disc text-xs">
          {categories.map((c) => (
            <li key={c.id}>{c.name}</li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="font-semibold">Comercios en &quot;Otros&quot; ({merchants.length})</h3>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-zinc-500">
              <th>Comercio</th>
              <th>Reclasificar a</th>
              <th>Última reclasificación</th>
            </tr>
          </thead>
          <tbody>
            {merchants.map((m) => (
              <tr key={m.id} className="border-t border-zinc-100">
                <td>{m.name}</td>
                <td>
                  <select
                    className="border p-1"
                    defaultValue=""
                    disabled={pending}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      startTransition(() => reclassifyMerchantCategoryAction(m.id, e.target.value));
                    }}
                  >
                    <option value="">Elegir...</option>
                    {categories
                      .filter((c) => c.slug !== "otros")
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </td>
                <td>{m.mia_category_set_at ? new Date(m.mia_category_set_at).toLocaleString("es-CO") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

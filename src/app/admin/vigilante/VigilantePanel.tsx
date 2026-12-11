"use client";

import { Fragment, useState, useTransition } from "react";
import {
  approveProposalAction,
  correctAndApproveProposalAction,
  createBenefactorSourceAction,
  explorarDeNuevoAction,
  rejectProposalAction,
  reclassifyMerchantCategoryAction,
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
} from "./data";
import type { SiteMap } from "@/lib/agent/types";

type Tab = "fuentes" | "revisiones" | "propuestas" | "categorias";

const EDITABLE_FIELDS = ["title", "category", "conditions", "valid_until", "address", "city"] as const;

export default function VigilantePanel({
  programs,
  sources,
  runs,
  proposals,
  categories,
  merchantsEnOtros,
  siteMaps,
}: {
  programs: ProgramRow[];
  sources: SourceRow[];
  runs: RunRow[];
  proposals: ProposalRow[];
  categories: MiaCategoryRow[];
  merchantsEnOtros: MerchantEnOtrosRow[];
  siteMaps: Record<string, SiteMap | null>;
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
        {tab === "propuestas" && <PropuestasTab proposals={proposals} />}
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

function PropuestasTab({ proposals }: { proposals: ProposalRow[] }) {
  return (
    <div className="space-y-3 text-sm">
      {proposals.length === 0 && <p className="text-zinc-500">No hay propuestas pendientes.</p>}
      {proposals.map((p) => (
        <ProposalCard key={p.id} proposal={p} />
      ))}
    </div>
  );
}

function ProposalCard({ proposal }: { proposal: ProposalRow }) {
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(EDITABLE_FIELDS.map((f) => [f, String((proposal.proposed_data as Record<string, unknown>)[f] ?? "")]))
  );

  const confidenceColor =
    proposal.confidence === "alto" ? "text-green-700" : proposal.confidence === "medio" ? "text-amber-700" : "text-red-700";

  function handleCorrectAndApprove() {
    const corrections = EDITABLE_FIELDS.filter(
      (f) => fields[f] !== String((proposal.proposed_data as Record<string, unknown>)[f] ?? "")
    ).map((f) => ({
      campo: f,
      antes: String((proposal.proposed_data as Record<string, unknown>)[f] ?? ""),
      despues: fields[f],
    }));
    const correctedData = { ...proposal.proposed_data, ...fields };
    startTransition(() => correctAndApproveProposalAction(proposal.id, correctedData, corrections));
  }

  return (
    <div className="rounded border border-zinc-200 p-3">
      <div className="flex items-center justify-between">
        <span className="font-semibold uppercase">{proposal.proposal_type}</span>
        <span className={confidenceColor}>Confianza: {proposal.confidence}</span>
      </div>
      <p className="text-xs text-zinc-500">{proposal.confidence_reason}</p>

      <div className="mt-2 grid grid-cols-2 gap-4 text-xs">
        <div>
          <p className="font-semibold">Antes</p>
          <pre className="whitespace-pre-wrap text-zinc-600">{JSON.stringify(proposal.previous_data, null, 1)}</pre>
        </div>
        <div>
          <p className="font-semibold">Propuesto</p>
          {editing ? (
            <div className="space-y-1">
              {EDITABLE_FIELDS.map((f) => (
                <input
                  key={f}
                  className="w-full border p-1"
                  value={fields[f]}
                  onChange={(e) => setFields((prev) => ({ ...prev, [f]: e.target.value }))}
                  placeholder={f}
                />
              ))}
            </div>
          ) : (
            <pre className="whitespace-pre-wrap text-zinc-600">{JSON.stringify(proposal.proposed_data, null, 1)}</pre>
          )}
        </div>
      </div>

      <div className="mt-2 flex gap-2">
        {!editing && (
          <button
            disabled={pending}
            className="rounded bg-green-700 px-2 py-1 text-xs text-white disabled:opacity-50"
            onClick={() => startTransition(() => approveProposalAction(proposal.id))}
          >
            Aprobar
          </button>
        )}
        {editing ? (
          <button disabled={pending} className="rounded bg-blue-700 px-2 py-1 text-xs text-white disabled:opacity-50" onClick={handleCorrectAndApprove}>
            Guardar y aprobar
          </button>
        ) : (
          <button className="rounded border px-2 py-1 text-xs" onClick={() => setEditing(true)}>
            Corregir
          </button>
        )}
        <button
          disabled={pending}
          className="rounded border border-red-300 px-2 py-1 text-xs text-red-700 disabled:opacity-50"
          onClick={() => startTransition(() => rejectProposalAction(proposal.id))}
        >
          Rechazar
        </button>
      </div>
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

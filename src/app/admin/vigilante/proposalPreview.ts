import type { DetailSheetMessage } from "@/lib/mia/uiMessages";
import type { ProposalRow } from "./data";

/**
 * Adapta una propuesta del agente vigilante al MISMO tipo que usa el beneficiario
 * (DetailSheetMessage) - no es una copia ni una imitacion del card/detalle real, es
 * el mismo DetailSheet.tsx que usa MIA, alimentado con proposed_data en vez de un
 * beneficio real de la tabla "benefits" (DI-TECH-002 v5, seccion 5 - "la vista previa
 * no es la tarjeta real": se corrige mostrando literalmente la misma tarjeta).
 */

const REQUIRED_FIELDS: { field: string; label: string }[] = [
  { field: "title", label: "título" },
  { field: "category", label: "categoría" },
  { field: "conditions", label: "condiciones" },
];

function missingFieldsNote(data: Record<string, unknown>, photoUrl: string | null): string | null {
  const missing = REQUIRED_FIELDS.filter((r) => !data[r.field]).map((r) => r.label);
  if (!photoUrl) missing.push("foto");
  return missing.length > 0 ? `Falta: ${missing.join(", ")}.` : null;
}

function detailsFor(data: Record<string, unknown>, validUntilKey: string): { label: string; value: string }[] {
  const details: { label: string; value: string }[] = [];
  if (data[validUntilKey]) details.push({ label: "Vigencia", value: `Hasta ${data[validUntilKey]}` });
  if (data.address) details.push({ label: "Dirección", value: String(data.address) });
  if (data.city) details.push({ label: "Ciudad", value: String(data.city) });
  return details;
}

/** La tarjeta propuesta (nuevo/cambio/confirmar) - lo que se vería en MIA si se aprueba tal cual. */
export function toProposedPreviewMessage(proposal: ProposalRow, programName: string, photoUrl: string | null): DetailSheetMessage {
  const data = proposal.proposed_data as Record<string, unknown>;
  const gapNote = missingFieldsNote(data, photoUrl);
  const description = [data.conditions, gapNote].filter(Boolean).join("\n\n");

  return {
    type: "detail_sheet",
    id: proposal.id,
    title: String(data.title ?? "(sin título)"),
    tag: [programName, String(data.category ?? "")].filter(Boolean).join(" · "),
    description: String(description || "(sin condiciones)"),
    photoUrl,
    details: detailsFor(data, "valid_until"),
    links: { go: null, web: null, social: null },
    rating: 0,
    relation: { programId: proposal.program_id, programName, hasRelation: true },
    redemptionInstructions: (data.redemptionInstructions as string) ?? null,
    sedes: [],
    locationPermissionGranted: false,
  };
}

/**
 * La tarjeta "actual" (lo que el beneficiario ve HOY) se construye con el adaptador YA
 * existente y aprobado (previewMessage.ts, toPreviewMessage) a partir del beneficio real -
 * mas fiel que reconstruirla desde previous_data, que para "inactivar" solo guarda
 * {status:"activo"} (ver reviewCycle.ts, applyAbsenceRules).
 * Se resuelve server-side (ver data.ts, loadCurrentBenefitMessages) con getBenefitFull.
 */

/** Campos a comparar para el resaltado "Cambió" (seccion 5.3) - mismos nombres en proposed_data (camelCase donde aplica) y previous_data (nombres de columna). */
export const PREVIEW_DIFF_FIELDS: { proposedKey: string; previousKey: string; label: string }[] = [
  { proposedKey: "title", previousKey: "title", label: "Título" },
  { proposedKey: "category", previousKey: "category", label: "Categoría" },
  { proposedKey: "conditions", previousKey: "conditions", label: "Condiciones" },
  { proposedKey: "redemptionInstructions", previousKey: "redemption_instructions", label: "Cómo reclamar" },
  { proposedKey: "valid_until", previousKey: "valid_until", label: "Vigencia" },
  { proposedKey: "address", previousKey: "address", label: "Dirección" },
  { proposedKey: "city", previousKey: "city", label: "Ciudad" },
];

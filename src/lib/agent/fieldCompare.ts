/**
 * Comparacion de campos para decidir "cambio" vs "confirmar" (correccion de producto
 * DI-TECH-S1.2, 2026-12-11, seccion 2):
 *  - Un valor propuesto vacio/null NUNCA reemplaza uno existente - no es un cambio real,
 *    se conserva el valor existente.
 *  - Diferencias solo de formato (tildes, mayusculas, puntuacion, "Cali" vs
 *    "Cali, Colombia", "#5-56" vs "Nº 5-56") no cuentan como cambio - se compara
 *    normalizado.
 *  - El titulo ademas tolera reformulaciones/acortamientos del mismo comercio
 *    (quitando sufijos legales como S.A.S/Ltda.) - el titulo existente siempre se
 *    conserva salvo un cambio real de nombre.
 */

const LEGAL_SUFFIX_PATTERN = /\b(s\s*\.?\s*a\s*\.?\s*s\s*\.?|ltda\s*\.?|s\s*\.?\s*a\s*\.?)\b/gi;

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function normalizeForFuzzyCompare(value: unknown): string {
  const raw = String(value ?? "");
  return stripAccents(raw)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isSubstringEquivalent(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a.includes(b) || b.includes(a);
}

function tokenSet(value: string): Set<string> {
  return new Set(value.split(" ").filter(Boolean));
}

/** true si el conjunto de palabras de una es subconjunto del de la otra (en cualquier direccion). */
function isTokenSubsetEquivalent(a: string, b: string): boolean {
  if (!a || !b) return false;
  const tokensA = tokenSet(a);
  const tokensB = tokenSet(b);
  if (tokensA.size === 0 || tokensB.size === 0) return false;
  const [smaller, larger] = tokensA.size <= tokensB.size ? [tokensA, tokensB] : [tokensB, tokensA];
  for (const t of smaller) {
    if (!larger.has(t)) return false;
  }
  return true;
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || String(value).trim() === "";
}

export type CompareField = "title" | "category" | "conditions" | "redemption_instructions" | "valid_until" | "address" | "city";

export type FieldResolution = { value: unknown; changed: boolean };

/**
 * Resuelve el valor final de un campo (el que se guarda en proposed_data) y si
 * representa un cambio real frente al valor existente.
 */
export function resolveField(field: CompareField, existingVal: unknown, proposedVal: unknown): FieldResolution {
  if (isEmpty(proposedVal)) return { value: existingVal ?? null, changed: false };
  if (isEmpty(existingVal)) return { value: proposedVal, changed: true };

  if (field === "title") {
    const existingNorm = normalizeForFuzzyCompare(String(existingVal).replace(LEGAL_SUFFIX_PATTERN, " "));
    const proposedNorm = normalizeForFuzzyCompare(String(proposedVal).replace(LEGAL_SUFFIX_PATTERN, " "));
    const equivalent =
      existingNorm === proposedNorm || isSubstringEquivalent(existingNorm, proposedNorm) || isTokenSubsetEquivalent(existingNorm, proposedNorm);
    return equivalent ? { value: existingVal, changed: false } : { value: proposedVal, changed: true };
  }

  const existingNorm = normalizeForFuzzyCompare(existingVal);
  const proposedNorm = normalizeForFuzzyCompare(proposedVal);
  if (existingNorm === proposedNorm) return { value: existingVal, changed: false };

  // El contenido (conditions/category/redemption_instructions) NO usa substring: un texto
  // mas largo casi siempre trae informacion real nueva (ej. "aplica en estas sedes..."),
  // no solo relleno de formato - eso SI debe marcarse como cambio real. address/city en
  // cambio son casi siempre la misma direccion/ciudad con mas o menos precision ("Cali" vs
  // "Cali, Colombia", "#5-56" vs "Nº 5-56"), asi que ahi la contencion si es formato.
  if ((field === "address" || field === "city") && isSubstringEquivalent(existingNorm, proposedNorm)) {
    return { value: existingVal, changed: false };
  }
  return { value: proposedVal, changed: true };
}

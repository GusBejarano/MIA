import Anthropic from "@anthropic-ai/sdk";
import { GLOBAL_MANUAL_EXAMPLES_MAX } from "./types";
import type {
  BenefactorProfileData,
  ExplorationClassificationResult,
  ExtractedBenefit,
  GlobalManualVersion,
  PageClassification,
} from "./types";

// Mismo ANTHROPIC_API_KEY que src/lib/mia/claudeClient.ts en desarrollo (llave
// "mia-dev"). En produccion, el agente vigilante debe usar una llave nueva y
// separada llamada "mia-catalogo" (nunca la de produccion de MIA) - ver
// PAUSA 2 en docs/DI-TECH-002-agente-vigilante.md. Esa llave todavia no
// existe; este modulo no se despliega a produccion hasta tenerla.
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  throw new Error("Falta ANTHROPIC_API_KEY para el agente vigilante.");
}

const client = new Anthropic({ apiKey });

const EXTRACTION_MODEL = process.env.AGENT_MODEL_EXTRACTION ?? "claude-haiku-5-5";
const VALIDATION_MODEL = process.env.AGENT_MODEL_VALIDATION ?? "claude-sonnet-5-5";

// Precios por millon de tokens (DI-TECH-002 v2 seccion 7) - para estimar costo por corrida.
export const PRICING_USD_PER_MTOK = {
  [EXTRACTION_MODEL]: { input: 0.1, output: 0.5 },
  [VALIDATION_MODEL]: { input: 2.0, output: 10.0 },
} as const;

function estimateCost(model: string, inputTokens: number, outputTokens: number): number {
  const pricing = PRICING_USD_PER_MTOK[model as keyof typeof PRICING_USD_PER_MTOK];
  if (!pricing) return 0;
  return (inputTokens / 1_000_000) * pricing.input + (outputTokens / 1_000_000) * pricing.output;
}

function parseJsonArray(text: string): unknown[] {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) throw new Error("La respuesta no es un arreglo JSON.");
  return parsed;
}

function buildProfileContext(globalManual: GlobalManualVersion | null, profile: BenefactorProfileData): string {
  const parts: string[] = [];
  if (globalManual) {
    parts.push(`Manual global de Descuentos Inteligentes (v${globalManual.version}):\n${globalManual.rules}`);
    if (globalManual.examples.length > 0) {
      const examples = globalManual.examples
        .map(
          (e) =>
            `- title: "${e.title}" | merchantName: "${e.merchantName}" | category: "${e.category ?? ""}" | conditions: "${e.conditions ?? ""}" | redemptionInstructions: "${e.redemptionInstructions ?? ""}"`
        )
        .join("\n");
      parts.push(`Ejemplos reales ya aprobados (formato correcto):\n${examples}`);
    }
  }
  if (profile.extraction_notes) {
    parts.push(`Notas aprendidas de este benefactor en particular:\n${profile.extraction_notes}`);
  }
  if (profile.correction_examples.length > 0) {
    const examples = profile.correction_examples
      .map((c) => `- Campo "${c.campo}": antes se leia "${c.antes}", el valor correcto es "${c.despues}"`)
      .join("\n");
    parts.push(`Correcciones humanas recientes sobre este benefactor:\n${examples}`);
  }
  return parts.length > 0 ? parts.join("\n\n") : "Sin notas previas - primera extraccion de este benefactor.";
}

const EXTRACTION_INSTRUCTIONS = `Eres un asistente que extrae beneficios (descuentos/convenios) de la fuente de un benefactor para el catalogo de MIA (Descuentos Inteligentes).

Devuelve SOLO un arreglo JSON (sin texto antes ni despues, sin bloque de markdown) con un objeto por cada beneficio real que encuentres en el contenido. Cada objeto debe tener exactamente estos campos:
{
  "title": string,
  "merchantName": string,
  "categoryText": string | null,
  "conditions": string | null,
  "redemptionInstructions": string | null,
  "validUntil": "YYYY-MM-DD" | null,
  "address": string | null,
  "city": string | null,
  "merchantImageUrl": string | null
}

Reglas:
- "title" es el nombre con el que el BENEFICIARIO reconoce el beneficio - casi siempre el nombre del comercio (ej. "Sushi Green"), o el nombre del programa cuando tiene nombre propio (ej. "Estrella Cero"). NUNCA escribas aqui el texto del descuento (mal: "15% de descuento en consumo"; bien: "Sushi Green").
- El valor del descuento (porcentaje, monto) va SOLO dentro de "conditions", en texto libre (ej. "Descuento del 15% de consumo"). No existe un campo numerico aparte para el porcentaje.
- "categoryText" es la categoria tal cual la escribe el benefactor en la fuente (no inventes una, no la traduzcas).
- "redemptionInstructions" es como el beneficiario reclama el beneficio en la practica (ej. "Presenta tu carne de empleado..."). Muchos benefactores repiten la misma instruccion para todos sus beneficios - si la fuente la da una sola vez para todo el catalogo, repitela en cada beneficio.
- "validUntil" solo si la fuente da una fecha explicita de vencimiento; si no, null.
- Si el contenido no tiene ningun beneficio real (pagina de error, menu de navegacion, etc.), devuelve [].
- No inventes datos que no esten en el contenido.`;

export async function extractBenefits(input: {
  cleanedText: string | null;
  documentBytes: Buffer | null;
  globalManual: GlobalManualVersion | null;
  profile: BenefactorProfileData;
}): Promise<{ benefits: ExtractedBenefit[]; inputTokens: number; outputTokens: number; costUsd: number }> {
  const profileContext = buildProfileContext(input.globalManual, input.profile);

  const content: Anthropic.MessageParam["content"] = input.documentBytes
    ? [
        {
          type: "document",
          source: {
            type: "base64",
            media_type: "application/pdf",
            data: input.documentBytes.toString("base64"),
          },
        },
        { type: "text", text: `${profileContext}\n\n${EXTRACTION_INSTRUCTIONS}` },
      ]
    : [
        {
          type: "text",
          text: `${profileContext}\n\nContenido de la fuente:\n${input.cleanedText ?? ""}\n\n${EXTRACTION_INSTRUCTIONS}`,
        },
      ];

  const response = await client.messages.create({
    model: EXTRACTION_MODEL,
    max_tokens: 8000,
    messages: [{ role: "user", content }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const rawText = textBlock && "text" in textBlock ? textBlock.text : "[]";

  let benefits: ExtractedBenefit[] = [];
  try {
    benefits = parseJsonArray(rawText) as ExtractedBenefit[];
  } catch {
    // Respuesta no parseable como JSON - se trata como "sin beneficios extraidos"
    // para esta fuente en esta corrida, nunca se inventa contenido ni se tumba la corrida.
    benefits = [];
  }

  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  return { benefits, inputTokens, outputTokens, costUsd: estimateCost(EXTRACTION_MODEL, inputTokens, outputTokens) };
}

/** Segunda pasada (Sonnet 5.5) solo para candidatos de confianza "bajo" - DI-TECH-002 v2 seccion 4, paso 6. */
export async function secondOpinionOnLowConfidence(input: {
  candidate: ExtractedBenefit;
  reasonForLowConfidence: string;
  contextText: string;
}): Promise<{ confidence: "alto" | "medio" | "bajo"; reason: string; inputTokens: number; outputTokens: number; costUsd: number }> {
  const prompt = `Un primer modelo extrajo este beneficio con confianza BAJA de la fuente de un benefactor. Revisa con mas cuidado y da tu propio veredicto.

Beneficio candidato:
${JSON.stringify(input.candidate, null, 2)}

Motivo de la confianza baja: ${input.reasonForLowConfidence}

Contexto original de la fuente (puede estar recortado):
${input.contextText.slice(0, 6000)}

Responde SOLO con un objeto JSON (sin texto adicional): {"confidence": "alto"|"medio"|"bajo", "reason": "explicacion breve en español"}`;

  const response = await client.messages.create({
    model: VALIDATION_MODEL,
    max_tokens: 500,
    messages: [{ role: "user", content: prompt }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const rawText = textBlock && "text" in textBlock ? textBlock.text : "{}";

  let result: { confidence: "alto" | "medio" | "bajo"; reason: string };
  try {
    const cleaned = rawText.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    result = JSON.parse(cleaned);
  } catch {
    result = { confidence: "bajo", reason: "No se pudo interpretar la segunda opinion - se mantiene confianza baja." };
  }

  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  return { ...result, inputTokens, outputTokens, costUsd: estimateCost(VALIDATION_MODEL, inputTokens, outputTokens) };
}

const EXPLORATION_INSTRUCTIONS = `Eres un asistente que ayuda a un agente a navegar el sitio web de un benefactor (caja de compensacion, universidad, empresa) para encontrar paginas con beneficios/descuentos para sus afiliados, igual que lo haria una persona explorando el sitio con criterio.

Se te da el texto limpio de UNA pagina y la lista de enlaces (mismo dominio) que contiene. Responde SOLO con un objeto JSON (sin texto antes ni despues, sin bloque de markdown):
{
  "classification": "tiene_beneficios" | "lleva_a_beneficios" | "descartar",
  "discardReason": string | null,
  "linksToFollow": [{ "url": string, "reason": string }]
}

Reglas:
- "tiene_beneficios": la pagina en si describe uno o mas beneficios/descuentos concretos (un comercio, una condicion, etc.).
- "lleva_a_beneficios": la pagina no tiene beneficios ella misma, pero es razonable seguir explorando desde aqui (ej. un indice de categorias, un menu de "Convenios", un listado de aliados). Devuelve en "linksToFollow" solo los enlaces de la lista dada que valen la pena seguir, cada uno con una razon de MAXIMO 6 PALABRAS (critico: si hay muchos enlaces, se te acaba el espacio de respuesta - prioriza listar todos los enlaces relevantes con razones muy cortas antes que pocos con razones largas). Ignora enlaces claramente ajenos (politica de privacidad, redes sociales, "contactanos", paginacion de navegacion general del sitio que no tenga relacion).
- "descartar": la pagina no tiene relacion con beneficios (noticias, admisiones, prensa, trabaja con nosotros, contacto, etc.) y no vale la pena seguir ningun enlace desde aqui. Da un "discardReason" de maximo 6 palabras.
- Nunca inventes URLs que no esten en la lista de enlaces dada.`;

/** Si el JSON llego truncado (se acabo max_tokens), rescata lo que se pueda en vez de descartar todo. */
function salvageTruncatedExploration(text: string): { classification: PageClassification; discardReason: string | null; linksToFollow: { url: string; reason: string }[] } {
  const classificationMatch = text.match(/"classification"\s*:\s*"(tiene_beneficios|lleva_a_beneficios|descartar)"/);
  const classification: PageClassification = (classificationMatch?.[1] as PageClassification) ?? "descartar";
  const discardReasonMatch = text.match(/"discardReason"\s*:\s*"([^"]*)"/);
  const linksToFollow: { url: string; reason: string }[] = [];
  const linkObjectRegex = /\{\s*"url"\s*:\s*"([^"]+)"\s*,\s*"reason"\s*:\s*"([^"]*)"\s*\}/g;
  let m: RegExpExecArray | null;
  while ((m = linkObjectRegex.exec(text)) !== null) {
    linksToFollow.push({ url: m[1], reason: m[2] });
  }
  return { classification, discardReason: discardReasonMatch?.[1] ?? null, linksToFollow };
}

function parseExplorationJson(text: string): { classification: PageClassification; discardReason: string | null; linksToFollow: { url: string; reason: string }[] } {
  const cleaned = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    const parsed = JSON.parse(cleaned) as Partial<{
      classification: PageClassification;
      discardReason: string | null;
      linksToFollow: { url: string; reason: string }[];
    }>;
    const classification: PageClassification =
      parsed.classification === "tiene_beneficios" || parsed.classification === "lleva_a_beneficios" || parsed.classification === "descartar"
        ? parsed.classification
        : "descartar";
    return {
      classification,
      discardReason: parsed.discardReason ?? null,
      linksToFollow: Array.isArray(parsed.linksToFollow) ? parsed.linksToFollow : [],
    };
  } catch {
    // Respuesta truncada (max_tokens) o con texto extra - se rescata con regex en vez
    // de perder toda la pagina (ver DI-TECH-002 v3, salvageTruncatedExploration).
    return salvageTruncatedExploration(cleaned);
  }
}

/** Clasifica una pagina durante una exploracion guiada por IA (DI-TECH-002 v3, seccion 9.2). */
export async function classifyPageForExploration(input: {
  cleanedText: string;
  links: { url: string; anchorText: string }[];
}): Promise<ExplorationClassificationResult> {
  const linksText = input.links.map((l) => `- ${l.url} (texto: "${l.anchorText}")`).join("\n") || "(sin enlaces en esta pagina)";
  const prompt = `${EXPLORATION_INSTRUCTIONS}\n\nTexto de la pagina:\n${input.cleanedText.slice(0, 8000)}\n\nEnlaces encontrados en la pagina:\n${linksText}`;

  const response = await client.messages.create({
    model: EXTRACTION_MODEL,
    max_tokens: 8000,
    messages: [{ role: "user", content: prompt }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const rawText = textBlock && "text" in textBlock ? textBlock.text : "{}";

  let result: { classification: PageClassification; discardReason: string | null; linksToFollow: { url: string; reason: string }[] };
  try {
    result = parseExplorationJson(rawText);
  } catch {
    result = { classification: "descartar", discardReason: "Respuesta no interpretable - se descarta por seguridad.", linksToFollow: [] };
  }

  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  return { ...result, inputTokens, outputTokens, costUsd: estimateCost(EXTRACTION_MODEL, inputTokens, outputTokens) };
}

const RECONCILIATION_TIEBREAK_INSTRUCTIONS = `Eres un asistente que ayuda a reconciliar el catalogo de beneficios de MIA con lo que un agente acaba de encontrar en la fuente de un benefactor.

Ya se confirmo que el comercio coincide (es el mismo comercio en ambos lados). La duda es otra: este comercio tiene mas de un beneficio registrado en el catalogo, y hay que decidir si lo encontrado ahora en la fuente es el MISMO beneficio que el candidato dado (solo cambio de redaccion/datos), o es un beneficio DISTINTO que ese mismo comercio tambien ofrece (ej. el comercio tiene un descuento en restaurante Y un descuento en spa, son dos beneficios distintos aunque el comercio sea el mismo).

Responde SOLO con un objeto JSON (sin texto antes ni despues, sin bloque de markdown): {"isMatch": boolean, "reason": "explicacion breve en español, maximo 20 palabras"}`;

/** Segunda opinion para decidir, dentro de los beneficios de un mismo comercio, cual candidato corresponde a un hallazgo (DI-TECH-002 v5, "Emparejamiento"). */
export async function reconciliationTieBreak(input: {
  extractedMerchant: string;
  extractedTitle: string;
  extractedConditions: string | null;
  candidateMerchant: string;
  candidateTitle: string;
}): Promise<{ isMatch: boolean; reason: string; inputTokens: number; outputTokens: number; costUsd: number }> {
  const prompt = `${RECONCILIATION_TIEBREAK_INSTRUCTIONS}

Encontrado en la fuente ahora:
- Comercio: "${input.extractedMerchant}"
- Titulo: "${input.extractedTitle}"
- Condiciones: "${input.extractedConditions ?? ""}"

Candidato existente en el catalogo (mismo comercio):
- Comercio: "${input.candidateMerchant}"
- Titulo: "${input.candidateTitle}"

¿Es el mismo beneficio que el candidato?`;

  const response = await client.messages.create({
    model: EXTRACTION_MODEL,
    max_tokens: 300,
    messages: [{ role: "user", content: prompt }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const rawText = textBlock && "text" in textBlock ? textBlock.text : "{}";

  let result: { isMatch: boolean; reason: string };
  try {
    const cleaned = rawText.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    result = JSON.parse(cleaned);
  } catch {
    result = { isMatch: false, reason: "No se pudo interpretar la comparacion - se trata como beneficio distinto por seguridad." };
  }

  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  return { ...result, inputTokens, outputTokens, costUsd: estimateCost(EXTRACTION_MODEL, inputTokens, outputTokens) };
}

/**
 * Consolida una nueva version del manual global al marcar un benefactor como maduro
 * (DI-TECH-002 v5, seccion 4) - combina las reglas actuales con las lecciones GLOBALES
 * de ese benefactor y una muestra acotada de sus ejemplos reales, resumiendo con Sonnet
 * para que el manual no crezca sin limite (tope de GLOBAL_MANUAL_EXAMPLES_MAX ejemplos).
 */
export async function consolidateGlobalManual(input: {
  currentRules: string;
  globalLessons: { campo: string; antes: string; despues: string }[];
  candidateExamples: GlobalManualVersion["examples"];
  programName: string;
}): Promise<{ rules: string; examples: GlobalManualVersion["examples"]; costUsd: number }> {
  const prompt = `Reglas actuales del manual global de extraccion de Descuentos Inteligentes:
${input.currentRules}

El benefactor "${input.programName}" se acaba de marcar como maduro. Sus lecciones GLOBALES (aplican a cualquier benefactor, no solo a este) desde la ultima consolidacion:
${input.globalLessons.length > 0 ? input.globalLessons.map((c) => `- ${c.campo}: "${c.antes}" -> "${c.despues}"`).join("\n") : "(sin correcciones nuevas marcadas como globales)"}

Responde SOLO con un objeto JSON (sin texto antes ni despues, sin bloque de markdown):
{"rules": "las reglas completas reescritas incorporando lo aprendido, en español, maximo 3000 caracteres"}`;

  const response = await client.messages.create({
    model: VALIDATION_MODEL,
    max_tokens: 2000,
    messages: [{ role: "user", content: prompt }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const rawText = textBlock && "text" in textBlock ? textBlock.text : "{}";
  let rules = input.currentRules;
  try {
    const cleaned = rawText.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(cleaned) as { rules?: string };
    if (parsed.rules) rules = parsed.rules.slice(0, 3000);
  } catch {
    // No se pudo interpretar - se mantienen las reglas actuales, nunca se pierden.
  }

  const examples = input.candidateExamples.slice(0, GLOBAL_MANUAL_EXAMPLES_MAX);
  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  return { rules, examples, costUsd: estimateCost(VALIDATION_MODEL, inputTokens, outputTokens) };
}

/** Resume el perfil del benefactor incorporando correcciones nuevas (Sonnet 5.5, llamada poco frecuente). */
export async function resummarizeProfile(input: {
  currentNotes: string;
  newCorrections: { campo: string; antes: string; despues: string }[];
}): Promise<{ notes: string; costUsd: number }> {
  const prompt = `Notas actuales sobre como este benefactor presenta su informacion (maximo 2000 caracteres):
${input.currentNotes || "(sin notas todavia)"}

Correcciones humanas nuevas desde la ultima vez:
${input.newCorrections.map((c) => `- ${c.campo}: "${c.antes}" -> "${c.despues}"`).join("\n")}

Reescribe las notas completas (no las agregues como lista aparte) incorporando lo aprendido, en prosa breve, en español, maximo 2000 caracteres. Responde SOLO con el texto de las notas, sin comillas ni JSON.`;

  const response = await client.messages.create({
    model: VALIDATION_MODEL,
    max_tokens: 1000,
    messages: [{ role: "user", content: prompt }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const notes = (textBlock && "text" in textBlock ? textBlock.text : input.currentNotes).slice(0, 2000);
  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  return { notes, costUsd: estimateCost(VALIDATION_MODEL, inputTokens, outputTokens) };
}

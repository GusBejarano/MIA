import { supabase } from "@/lib/mia/supabaseClient";
import { extractLatLngFromMapsUrl } from "./mapsUrl";
import { resolveActiveMerchantId } from "./guards";
import { parseNit } from "./nit";
import { getAuditStatusBulk } from "./audit";

export type AdminCityOption = { value: string; label: string };
export type AdminProgramOption = { id: string; name: string };

/**
 * Todas las ciudades conocidas (city_regions), sin restringir a las que ya
 * tienen cobertura "activo" - a diferencia de getAvailableCities() (uso
 * publico), el admin necesita poder revisar/completar una ciudad aunque hoy
 * solo tenga beneficios en pendiente_revision (ej. los 19 de Coomeva
 * degradados en la Fase 4 de v2.0).
 */
export async function listAllCities(): Promise<AdminCityOption[]> {
  const { data, error } = await supabase
    .from("city_regions")
    .select("city, display_name")
    .order("display_name");
  if (error) throw new Error(`No se pudieron consultar las ciudades: ${error.message}`);
  return (data ?? []).map((r) => ({ value: r.city as string, label: r.display_name as string }));
}

/** Todos los benefactores (programs), sin restringir por cobertura - ver listAllCities. */
export async function listAllPrograms(): Promise<AdminProgramOption[]> {
  const { data, error } = await supabase.from("programs").select("id, name").order("name");
  if (error) throw new Error(`No se pudieron consultar los benefactores: ${error.message}`);
  return (data ?? []).map((r) => ({ id: r.id as string, name: r.name as string }));
}

export type SiteBucket = "mono-sede" | "1-5 sedes" | "6-10 sedes" | "+10 sedes" | "sin clasificar";

/**
 * Estimado (no un conteo real todavia - benefit_locations recien se esta
 * poblando) a partir del mismo tipo de señal de texto ya usada en la
 * limpieza del comodin "Colombia" de v2.0: numero explicito ("+10 puntos",
 * "134 puntos en 33 ciudades"): usa el numero; una direccion de calle unica
 * sin mencion de mas sedes: mono-sede; "Varias Tiendas"/similar sin numero,
 * o sin dato: sin clasificar. Se reemplaza solo cuando haya sedes reales
 * cargadas en benefit_locations - hasta entonces, sirve para priorizar que
 * revisar primero (mono-sede primero, por ser el de mayor riesgo/mas barato
 * de verificar).
 */
export function estimateSiteBucket(address: string | null): SiteBucket {
  if (!address) return "sin clasificar";
  const text = address.toLowerCase();

  const numMatch = text.match(/(\d+)\s*(puntos?|tiendas?|sedes?|locales|ciudades)/);
  if (numMatch) {
    const n = parseInt(numMatch[1], 10);
    if (n <= 1) return "mono-sede";
    if (n <= 5) return "1-5 sedes";
    if (n <= 10) return "6-10 sedes";
    return "+10 sedes";
  }

  if (/varias tiendas|multiples?\s+(sedes|puntos|locales|tiendas)|a nivel nacional/.test(text)) {
    return "sin clasificar";
  }

  // Direccion de calle concreta (Calle/Carrera/Avenida/Cra/Cll/Diagonal/
  // Transversal + numero) sin mencion de mas sedes - una sola direccion real.
  if (/(calle|carrera|avenida|cra\.?|cll\.?|diagonal|transversal|dg\.?|tv\.?)\s*\d/.test(text)) {
    return "mono-sede";
  }

  return "sin clasificar";
}

export type AdminBenefitCard = {
  id: string;
  title: string;
  category: string | null;
  status: "pendiente_revision" | "activo" | "inactivo";
  imageUrl: string | null;
  siteBucket: SiteBucket;
};

/**
 * Todos los beneficios de un benefactor en una ciudad, sin filtrar por
 * status (a diferencia de getBenefitsForCategory, de uso publico) - el
 * admin necesita ver activo/pendiente_revision/inactivo por igual. Reusa
 * resolve_city_scope (misma RPC que ya usa discovery.ts) para el alcance
 * ciudad+departamento+pais.
 */
export async function listBenefitsForAdmin(
  programId: string,
  city: string
): Promise<AdminBenefitCard[]> {
  const { data: scopeKeys, error: scopeError } = await supabase.rpc("resolve_city_scope", {
    target_city: city,
  });
  if (scopeError) {
    throw new Error(`No se pudo resolver el alcance de la ciudad: ${scopeError.message}`);
  }

  const { data, error } = await supabase
    .from("benefits")
    .select("id, title, category, status, image_url, address, merchant_id")
    .eq("source_program_id", programId)
    .overlaps("city_list", (scopeKeys ?? []) as string[])
    .order("title");
  if (error) throw new Error(`No se pudieron consultar los beneficios: ${error.message}`);

  // Conteo real de sedes (Admin v2.0, comercio compartido) para los
  // beneficios ya migrados (merchant_id) - reemplaza la heuristica de texto
  // de estimateSiteBucket solo para esos, acotado a la misma ciudad que el
  // resto del listado (mismo patron benefit_location_links + overlaps de
  // city_list que listMerchantLocations/getBenefitLocations).
  const benefitIds = (data ?? []).map((r) => r.id as string);
  const { data: linkRows, error: linkError } = await supabase
    .from("benefit_location_links")
    .select("benefit_id, benefit_locations!inner(city_list)")
    .in("benefit_id", benefitIds)
    .overlaps("benefit_locations.city_list", (scopeKeys ?? []) as string[]);
  if (linkError) throw new Error(`No se pudieron contar las sedes reales: ${linkError.message}`);
  const realCountByBenefit = new Map<string, number>();
  for (const row of linkRows ?? []) {
    const id = row.benefit_id as string;
    realCountByBenefit.set(id, (realCountByBenefit.get(id) ?? 0) + 1);
  }

  return (data ?? []).map((r) => {
    const id = r.id as string;
    const siteBucket = r.merchant_id
      ? bucketFromLocationCount(realCountByBenefit.get(id) ?? 0)
      : estimateSiteBucket((r.address as string) ?? null);
    return {
      id,
      title: r.title as string,
      category: (r.category as string) ?? null,
      status: r.status as AdminBenefitCard["status"],
      imageUrl: (r.image_url as string) ?? null,
      siteBucket,
    };
  });
}

function bucketFromLocationCount(n: number): SiteBucket {
  if (n === 0) return "sin clasificar";
  if (n === 1) return "mono-sede";
  if (n <= 5) return "1-5 sedes";
  if (n <= 10) return "6-10 sedes";
  return "+10 sedes";
}

// Todos los campos editables de benefits - deliberadamente excluye
// id/created_at/source_program_id (no se reasignan desde este formulario) y
// city_list/category_list (columnas generadas, de solo lectura).
export type AdminBenefitFull = {
  id: string;
  title: string;
  category: string | null;
  city: string | null;
  status: "pendiente_revision" | "activo" | "inactivo";
  delivery_mode: "online" | "presencial" | "online_y_presencial" | null;
  coverage_confidence: "confirmada" | "estimada" | "desconocida" | null;
  conditions: string | null;
  access_type: string | null;
  redemption_instructions: string | null;
  valid_from: string | null;
  valid_until: string | null;
  image_url: string | null;
  company_url: string | null;
  social_media_url: string | null;
  how_to_get_there: string | null;
  address: string | null;
  hours: string | null;
  research_source: string | null;
  /** Link a la fuente original de este beneficio - solo uso interno del panel admin, nunca visible en la app publica. */
  original_source_url: string | null;
  /** Comercio fisico vinculado (Admin v2.0, comercio compartido entre benefactores) - null = todavia no migrado, la pestaña Sedes lo trata como el flujo principal (buscador/vinculacion), no como caso raro. */
  merchant_id: string | null;
  raw_data: unknown;
  updated_at: string;
};

const FULL_COLUMNS =
  "id, title, category, city, status, delivery_mode, coverage_confidence, conditions, " +
  "access_type, redemption_instructions, valid_from, valid_until, image_url, company_url, " +
  "social_media_url, how_to_get_there, address, hours, research_source, original_source_url, " +
  "merchant_id, raw_data, updated_at";

/** Si el merchant_id apuntara a un comercio ya fusionado (no deberia pasar
 * en operacion normal - merge_merchants mueve los beneficios al vigente en
 * la misma transaccion - pero es la red de seguridad del item N1), lo
 * resuelve al vigente antes de devolver el beneficio. Nunca escribe: es una
 * correccion de lectura, no persiste el cambio. */
export async function getBenefitFull(id: string): Promise<AdminBenefitFull | null> {
  const { data, error } = await supabase
    .from("benefits")
    .select(FULL_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`No se pudo consultar el beneficio: ${error.message}`);
  if (!data) return null;
  const benefit = data as unknown as AdminBenefitFull;
  if (benefit.merchant_id) {
    benefit.merchant_id = await resolveActiveMerchantId(benefit.merchant_id);
  }
  return benefit;
}

export type AdminBenefitPatch = Partial<Omit<AdminBenefitFull, "id" | "updated_at">>;

/**
 * Guarda los campos editados. Nunca lanza si el gate de cobertura de v2.0
 * (trigger check_benefit_city_coverage) degrada el status a
 * pendiente_revision - eso es un comportamiento esperado, no un error; el
 * llamador debe comparar el status devuelto contra lo que el usuario eligio
 * para avisarle. benefits.updated_at no se actualiza solo (no hay trigger
 * para eso, confirmado) - se setea aqui explicitamente.
 */
export async function updateBenefitAdmin(
  id: string,
  patch: AdminBenefitPatch
): Promise<AdminBenefitFull> {
  const { data, error } = await supabase
    .from("benefits")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(FULL_COLUMNS)
    .single();
  if (error) throw new Error(`No se pudo guardar el beneficio: ${error.message}`);
  return data as unknown as AdminBenefitFull;
}

// ============================================================
// Admin v2.0 - comercio compartido + sedes (pestaña "Sedes" del panel de edicion)
// ============================================================

/** Links cortos (maps.app.goo.gl) no traen coordenadas en el texto - no
 * requiere geocodificacion paga, solo seguir la redireccion HTTP (gratis)
 * hasta la URL larga real, y aplicarle el mismo regex de siempre. Corre en
 * el servidor (Server Action) porque un fetch desde el navegador a un
 * dominio externo chocaria con CORS. */
export async function resolveMapsUrlLatLng(
  url: string
): Promise<{ lat: number | null; lng: number | null }> {
  const direct = extractLatLngFromMapsUrl(url);
  if (direct.lat !== null && direct.lng !== null) return direct;

  try {
    const response = await fetch(url, { redirect: "follow" });
    return extractLatLngFromMapsUrl(response.url);
  } catch {
    return { lat: null, lng: null };
  }
}

export type MerchantSearchResult = {
  id: string;
  name: string;
  nit: string;
  nitProvisional: boolean;
  locationCount: number;
  benefitCount: number;
  benefactors: string[];
};

/** Busca por nombre O por NIT exacto (sirve tanto al buscador de sedes
 * como al NIT que se escribe en "+ Nuevo Convenio", item N2) - siempre
 * excluye comercios fusionados (item N1): esos ya no son candidatos a
 * vincular, el que sigue vigente es merged_into (resolveActiveMerchantId). */
export async function searchMerchants(query: string): Promise<MerchantSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // Dos consultas por separado (en vez de un .or() con el texto interpolado)
  // para no depender de escapar comas/parentesis dentro de la sintaxis de
  // filtros de PostgREST - .ilike()/.eq() son seguros con cualquier texto.
  const byNamePromise = supabase
    .from("merchants")
    .select("id, name, nit, nit_provisional")
    .is("merged_into", null)
    .ilike("name", `%${trimmed}%`)
    .order("name")
    .limit(10);
  const isNit = /^\d+$/.test(trimmed);
  const byNitPromise = isNit
    ? supabase
        .from("merchants")
        .select("id, name, nit, nit_provisional")
        .is("merged_into", null)
        .eq("nit", trimmed)
        .limit(1)
    : Promise.resolve({ data: [], error: null });

  const [{ data: nameRows, error: nameError }, { data: nitRows, error: nitError }] = await Promise.all([
    byNamePromise,
    byNitPromise,
  ]);
  if (nameError) throw new Error(`No se pudieron buscar comercios: ${nameError.message}`);
  if (nitError) throw new Error(`No se pudo buscar por NIT: ${nitError.message}`);

  const merchantById = new Map<string, { id: string; name: string; nit: string; nit_provisional: boolean }>();
  for (const row of [...(nameRows ?? []), ...(nitRows ?? [])]) {
    merchantById.set(row.id as string, row as { id: string; name: string; nit: string; nit_provisional: boolean });
  }
  const merchants = [...merchantById.values()].slice(0, 10);
  if (merchants.length === 0) return [];

  const merchantIds = merchants.map((m) => m.id as string);

  const { data: locRows, error: locError } = await supabase
    .from("benefit_locations")
    .select("merchant_id")
    .in("merchant_id", merchantIds);
  if (locError) throw new Error(`No se pudieron contar sedes: ${locError.message}`);
  const countByMerchant = new Map<string, number>();
  for (const row of locRows ?? []) {
    const id = row.merchant_id as string;
    countByMerchant.set(id, (countByMerchant.get(id) ?? 0) + 1);
  }

  const { data: benefitRows, error: benefitError } = await supabase
    .from("benefits")
    .select("merchant_id, source_program_id")
    .in("merchant_id", merchantIds);
  if (benefitError) throw new Error(`No se pudieron consultar benefactores: ${benefitError.message}`);
  const programIds = [...new Set((benefitRows ?? []).map((r) => r.source_program_id as string))];
  const { data: programRows } = await supabase.from("programs").select("id, name").in("id", programIds);
  const programNameById = new Map((programRows ?? []).map((p) => [p.id as string, p.name as string]));
  const benefactorsByMerchant = new Map<string, Set<string>>();
  const benefitCountByMerchant = new Map<string, number>();
  for (const row of benefitRows ?? []) {
    const mId = row.merchant_id as string;
    benefitCountByMerchant.set(mId, (benefitCountByMerchant.get(mId) ?? 0) + 1);
    const pName = programNameById.get(row.source_program_id as string) ?? "";
    if (!benefactorsByMerchant.has(mId)) benefactorsByMerchant.set(mId, new Set());
    if (pName) benefactorsByMerchant.get(mId)!.add(pName);
  }

  return merchants.map((m) => ({
    id: m.id as string,
    name: m.name as string,
    nit: m.nit as string,
    nitProvisional: Boolean(m.nit_provisional),
    locationCount: countByMerchant.get(m.id as string) ?? 0,
    benefitCount: benefitCountByMerchant.get(m.id as string) ?? 0,
    benefactors: [...(benefactorsByMerchant.get(m.id as string) ?? [])],
  }));
}

export type MerchantInfo = { id: string; name: string; nit: string; nitProvisional: boolean };

/** Datos de comercio para el encabezado "Comercio: <nombre> · NIT <nit>"
 * (item N4) y el bloque "Comercio" de la pestaña Datos (item N3) - sigue
 * merged_into si hiciera falta, igual que getBenefitFull. */
export async function getMerchantInfo(merchantId: string): Promise<MerchantInfo | null> {
  const resolvedId = await resolveActiveMerchantId(merchantId);
  const { data, error } = await supabase
    .from("merchants")
    .select("id, name, nit, nit_provisional")
    .eq("id", resolvedId)
    .maybeSingle();
  if (error) throw new Error(`No se pudo consultar el comercio: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id as string,
    name: data.name as string,
    nit: data.nit as string,
    nitProvisional: Boolean(data.nit_provisional),
  };
}

export type MerchantMergeSummary = {
  id: string;
  name: string;
  nit: string;
  nitProvisional: boolean;
  benefitCount: number;
  locationCount: number;
  benefactors: string[];
};

/** Ficha resumen de un comercio (nombre, NIT, cuantos descuentos/sedes/
 * benefactores) - usada en el aviso de fusion ("este NIT ya pertenece a
 * «X» (...)") y en el resultado post-fusion (item N3). */
export async function getMerchantMergeSummary(merchantId: string): Promise<MerchantMergeSummary | null> {
  const { data: merchant, error } = await supabase
    .from("merchants")
    .select("id, name, nit, nit_provisional")
    .eq("id", merchantId)
    .maybeSingle();
  if (error) throw new Error(`No se pudo consultar el comercio: ${error.message}`);
  if (!merchant) return null;

  const [{ data: benefitRows, error: benefitError }, { data: locRows, error: locError }] = await Promise.all([
    supabase.from("benefits").select("source_program_id").eq("merchant_id", merchantId),
    supabase.from("benefit_locations").select("id").eq("merchant_id", merchantId),
  ]);
  if (benefitError) throw new Error(`No se pudieron consultar los descuentos: ${benefitError.message}`);
  if (locError) throw new Error(`No se pudieron consultar las sedes: ${locError.message}`);

  const programIds = [...new Set((benefitRows ?? []).map((r) => r.source_program_id as string))];
  const { data: programRows } = programIds.length
    ? await supabase.from("programs").select("id, name").in("id", programIds)
    : { data: [] as { id: string; name: string }[] };
  const programNames = (programRows ?? []).map((p) => p.name as string);

  return {
    id: merchant.id as string,
    name: merchant.name as string,
    nit: merchant.nit as string,
    nitProvisional: Boolean(merchant.nit_provisional),
    benefitCount: (benefitRows ?? []).length,
    locationCount: (locRows ?? []).length,
    benefactors: programNames,
  };
}

export type UpdateNitResult =
  | { kind: "updated" }
  | { kind: "conflict"; existingMerchant: MerchantMergeSummary };

/** Valida formato (9-10 digitos) y rango (nunca deja guardar un NIT dentro
 * del rango provisional 9999999000-9999999999 como "real" - sigue siendo
 * solo para buscar). Si el NIT ya pertenece a otro comercio vigente, NO es
 * un error: son la misma empresa y se devuelve el comercio existente para
 * que el llamador ofrezca la fusion asistida (item N3). */
export async function updateMerchantNit(merchantId: string, rawNit: string): Promise<UpdateNitResult> {
  const parsed = parseNit(rawNit);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.provisional) {
    throw new Error("Ese NIT está dentro del rango provisional - no es un NIT real.");
  }
  const nit = parsed.nit;

  const { data: existing, error: existingError } = await supabase
    .from("merchants")
    .select("id")
    .eq("nit", nit)
    .neq("id", merchantId)
    .is("merged_into", null)
    .maybeSingle();
  if (existingError) throw new Error(`No se pudo verificar el NIT: ${existingError.message}`);
  if (existing) {
    const summary = await getMerchantMergeSummary(existing.id as string);
    if (summary) return { kind: "conflict", existingMerchant: summary };
  }

  const { error } = await supabase.from("merchants").update({ nit }).eq("id", merchantId);
  if (error) {
    // 23505 = unique_violation (condicion de carrera entre el chequeo de
    // arriba y este update) - mismo tratamiento: ofrecer fusion, no un error.
    if (error.code === "23505") {
      const { data: raceExisting } = await supabase
        .from("merchants")
        .select("id")
        .eq("nit", nit)
        .neq("id", merchantId)
        .maybeSingle();
      if (raceExisting) {
        const summary = await getMerchantMergeSummary(raceExisting.id as string);
        if (summary) return { kind: "conflict", existingMerchant: summary };
      }
    }
    throw new Error(`No se pudo guardar el NIT: ${error.message}`);
  }
  return { kind: "updated" };
}

export type MergeResult = { benefitsMoved: number; locationsMoved: number };

/** Ejecuta la fusion real - la hace la funcion de base de datos
 * merge_merchants en una sola transaccion (mueve beneficios y sedes, marca
 * p_from.merged_into = p_into, nunca borra). Este wrapper NO hace esas
 * actualizaciones por su cuenta. */
export async function mergeMerchantsRpc(fromId: string, intoId: string): Promise<MergeResult> {
  const { data, error } = await supabase.rpc("merge_merchants", { p_from: fromId, p_into: intoId });
  if (error) throw new Error(`No se pudo fusionar: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as
    | { beneficios_movidos?: number; sedes_movidas?: number }
    | null
    | undefined;
  return {
    benefitsMoved: Number(row?.beneficios_movidos ?? 0),
    locationsMoved: Number(row?.sedes_movidas ?? 0),
  };
}

/** Comercios vigentes con NIT provisional cuyo nombre empieza con las dos
 * primeras palabras del nombre dado (ej. "Smart Fit" encuentra las 5
 * variantes "Smart Fit - <Ciudad>") - la lista de "otras empresas con
 * nombre parecido que siguen separadas" tras una fusion (item N3). */
export async function getSimilarProvisionalMerchants(
  name: string,
  excludeId: string
): Promise<MerchantSearchResult[]> {
  const prefix = name.trim().split(/\s+/).slice(0, 2).join(" ");
  if (!prefix) return [];
  const { data: merchants, error } = await supabase
    .from("merchants")
    .select("id, name, nit, nit_provisional")
    .is("merged_into", null)
    .eq("nit_provisional", true)
    .neq("id", excludeId)
    .ilike("name", `${prefix}%`)
    .order("name")
    .limit(10);
  if (error) throw new Error(`No se pudieron buscar empresas parecidas: ${error.message}`);
  if (!merchants || merchants.length === 0) return [];

  const merchantIds = merchants.map((m) => m.id as string);
  const [{ data: locRows }, { data: benefitRows }] = await Promise.all([
    supabase.from("benefit_locations").select("merchant_id").in("merchant_id", merchantIds),
    supabase.from("benefits").select("merchant_id, source_program_id").in("merchant_id", merchantIds),
  ]);
  const locCountByMerchant = new Map<string, number>();
  for (const row of locRows ?? []) {
    const id = row.merchant_id as string;
    locCountByMerchant.set(id, (locCountByMerchant.get(id) ?? 0) + 1);
  }
  const programIds = [...new Set((benefitRows ?? []).map((r) => r.source_program_id as string))];
  const { data: programRows } = programIds.length
    ? await supabase.from("programs").select("id, name").in("id", programIds)
    : { data: [] as { id: string; name: string }[] };
  const programNameById = new Map((programRows ?? []).map((p) => [p.id as string, p.name as string]));
  const benefitCountByMerchant = new Map<string, number>();
  const benefactorsByMerchant = new Map<string, Set<string>>();
  for (const row of benefitRows ?? []) {
    const mId = row.merchant_id as string;
    benefitCountByMerchant.set(mId, (benefitCountByMerchant.get(mId) ?? 0) + 1);
    const pName = programNameById.get(row.source_program_id as string) ?? "";
    if (!benefactorsByMerchant.has(mId)) benefactorsByMerchant.set(mId, new Set());
    if (pName) benefactorsByMerchant.get(mId)!.add(pName);
  }

  return merchants.map((m) => ({
    id: m.id as string,
    name: m.name as string,
    nit: m.nit as string,
    nitProvisional: Boolean(m.nit_provisional),
    locationCount: locCountByMerchant.get(m.id as string) ?? 0,
    benefitCount: benefitCountByMerchant.get(m.id as string) ?? 0,
    benefactors: [...(benefactorsByMerchant.get(m.id as string) ?? [])],
  }));
}

export type DuplicateLocationGroup = {
  normalizedAddress: string;
  locations: { id: string; address: string; city: string | null }[];
};

/** Sedes del comercio destino con la misma direccion normalizada - solo
 * informativo tras una fusion (item N3): nunca se borran ni se fusionan
 * solas, el admin decide que hacer a mano. */
export async function findDuplicateLocationsForMerchant(
  merchantId: string
): Promise<DuplicateLocationGroup[]> {
  const { data, error } = await supabase
    .from("benefit_locations")
    .select("id, address, city")
    .eq("merchant_id", merchantId);
  if (error) throw new Error(`No se pudieron consultar las sedes: ${error.message}`);

  const groups = new Map<string, { id: string; address: string; city: string | null }[]>();
  for (const row of data ?? []) {
    const key = normalizeCityForFk(row.address as string);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({
      id: row.id as string,
      address: row.address as string,
      city: (row.city as string) ?? null,
    });
  }
  return [...groups.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([normalizedAddress, locations]) => ({ normalizedAddress, locations }));
}

// ============================================================
// Admin v2.3 - "+ Nuevo Convenio" (item N2): busca por NIT, los 4 casos.
// ============================================================

export type ConvenioExistingBenefit = {
  id: string;
  title: string;
  status: "pendiente_revision" | "activo" | "inactivo";
  validUntil: string | null;
  audited: boolean;
};

export type ConvenioTemplate = {
  category: string | null;
  imageUrl: string | null;
  companyUrl: string | null;
  socialMediaUrl: string | null;
};

export type NitLookupResult =
  | { kind: "not_found" }
  | {
      kind: "found";
      merchant: MerchantInfo;
      /** Otros benefactores con los que este comercio ya tiene convenio (distinto del que se esta creando). */
      otherBenefactors: string[];
      /** Descuentos que YA tiene con el benefactor del filtro actual (caso 2). */
      sameBenefactorBenefits: ConvenioExistingBenefit[];
      /** Datos del descuento mas reciente del comercio (cualquier benefactor), para precargar un descuento nuevo (caso 1). */
      template: ConvenioTemplate | null;
    };

/** Busca un comercio vigente por NIT exacto y arma todo lo que necesita el
 * flujo de "+ Nuevo Convenio" para decidir entre los casos 1 y 2 (caso 3 es
 * simplemente kind:"not_found" - el llamador ofrece sugerencias por nombre
 * y la opcion de empresa nueva). */
export async function lookupMerchantForConvenio(nit: string, programId: string): Promise<NitLookupResult> {
  const { data: merchant, error } = await supabase
    .from("merchants")
    .select("id, name, nit, nit_provisional")
    .eq("nit", nit)
    .is("merged_into", null)
    .maybeSingle();
  if (error) throw new Error(`No se pudo buscar el NIT: ${error.message}`);
  if (!merchant) return { kind: "not_found" };

  const { data: benefitRows, error: benefitError } = await supabase
    .from("benefits")
    .select("id, title, status, valid_until, source_program_id, category, image_url, company_url, social_media_url, created_at")
    .eq("merchant_id", merchant.id)
    .order("created_at", { ascending: false });
  if (benefitError) throw new Error(`No se pudieron consultar los descuentos del comercio: ${benefitError.message}`);

  const rows = benefitRows ?? [];
  const programIds = [...new Set(rows.map((r) => r.source_program_id as string))];
  const { data: programRows } = programIds.length
    ? await supabase.from("programs").select("id, name").in("id", programIds)
    : { data: [] as { id: string; name: string }[] };
  const programNameById = new Map((programRows ?? []).map((p) => [p.id as string, p.name as string]));

  const otherBenefactors = [
    ...new Set(
      rows
        .filter((r) => r.source_program_id !== programId)
        .map((r) => programNameById.get(r.source_program_id as string) ?? "")
        .filter(Boolean)
    ),
  ];

  const sameBenefactorRows = rows.filter((r) => r.source_program_id === programId);
  const auditStatusByBenefit = await getAuditStatusBulk(sameBenefactorRows.map((r) => r.id as string));
  const sameBenefactorBenefits: ConvenioExistingBenefit[] = sameBenefactorRows.map((r) => ({
    id: r.id as string,
    title: r.title as string,
    status: r.status as ConvenioExistingBenefit["status"],
    validUntil: (r.valid_until as string) ?? null,
    audited: auditStatusByBenefit.get(r.id as string)?.status === "auditado",
  }));

  const mostRecent = rows[0] ?? null;
  const template: ConvenioTemplate | null = mostRecent
    ? {
        category: (mostRecent.category as string) ?? null,
        imageUrl: (mostRecent.image_url as string) ?? null,
        companyUrl: (mostRecent.company_url as string) ?? null,
        socialMediaUrl: (mostRecent.social_media_url as string) ?? null,
      }
    : null;

  return {
    kind: "found",
    merchant: {
      id: merchant.id as string,
      name: merchant.name as string,
      nit: merchant.nit as string,
      nitProvisional: Boolean(merchant.nit_provisional),
    },
    otherBenefactors,
    sameBenefactorBenefits,
    template,
  };
}

/** Sugerencias por nombre entre comercios vigentes con NIT provisional
 * (caso 3, antes de crear una empresa nueva) - busqueda libre (no el
 * prefijo de dos palabras de getSimilarProvisionalMerchants, que es para
 * sugerir tras una fusion ya hecha). */
export async function searchProvisionalMerchantsByName(name: string): Promise<MerchantSearchResult[]> {
  const trimmed = name.trim();
  if (!trimmed) return [];
  const { data: merchants, error } = await supabase
    .from("merchants")
    .select("id, name, nit, nit_provisional")
    .is("merged_into", null)
    .eq("nit_provisional", true)
    .ilike("name", `%${trimmed}%`)
    .order("name")
    .limit(10);
  if (error) throw new Error(`No se pudieron buscar empresas parecidas: ${error.message}`);
  if (!merchants || merchants.length === 0) return [];

  const merchantIds = merchants.map((m) => m.id as string);
  const [{ data: locRows }, { data: benefitRows }] = await Promise.all([
    supabase.from("benefit_locations").select("merchant_id").in("merchant_id", merchantIds),
    supabase.from("benefits").select("merchant_id, source_program_id").in("merchant_id", merchantIds),
  ]);
  const locCountByMerchant = new Map<string, number>();
  for (const row of locRows ?? []) {
    const id = row.merchant_id as string;
    locCountByMerchant.set(id, (locCountByMerchant.get(id) ?? 0) + 1);
  }
  const programIds = [...new Set((benefitRows ?? []).map((r) => r.source_program_id as string))];
  const { data: programRows } = programIds.length
    ? await supabase.from("programs").select("id, name").in("id", programIds)
    : { data: [] as { id: string; name: string }[] };
  const programNameById = new Map((programRows ?? []).map((p) => [p.id as string, p.name as string]));
  const benefitCountByMerchant = new Map<string, number>();
  const benefactorsByMerchant = new Map<string, Set<string>>();
  for (const row of benefitRows ?? []) {
    const mId = row.merchant_id as string;
    benefitCountByMerchant.set(mId, (benefitCountByMerchant.get(mId) ?? 0) + 1);
    const pName = programNameById.get(row.source_program_id as string) ?? "";
    if (!benefactorsByMerchant.has(mId)) benefactorsByMerchant.set(mId, new Set());
    if (pName) benefactorsByMerchant.get(mId)!.add(pName);
  }

  return merchants.map((m) => ({
    id: m.id as string,
    name: m.name as string,
    nit: m.nit as string,
    nitProvisional: Boolean(m.nit_provisional),
    locationCount: locCountByMerchant.get(m.id as string) ?? 0,
    benefitCount: benefitCountByMerchant.get(m.id as string) ?? 0,
    benefactors: [...(benefactorsByMerchant.get(m.id as string) ?? [])],
  }));
}

export type NewConvenioInput = {
  /** Ya validado como real (parseNit, !provisional) por el llamador. */
  nit: string;
  /** null = crear comercio nuevo con este NIT; si viene, ya existe (casos 1/3-asignado). */
  merchantId: string | null;
  /** Solo se usa si merchantId es null. */
  merchantName: string;
  programId: string;
  /** Ciudad del filtro (nombre visible) - cobertura manual inicial, hasta que se vinculen sedes. */
  cityLabel: string;
  title: string;
  category: string;
  originalSourceUrl: string;
  status: "pendiente_revision" | "activo" | "inactivo";
  deliveryMode: "online" | "presencial" | "online_y_presencial" | null;
  validFrom: string | null;
  validUntil: string | null;
  conditions: string | null;
  accessType: string | null;
  redemptionInstructions: string | null;
  imageUrl: string | null;
  companyUrl: string | null;
  socialMediaUrl: string | null;
  /** S1-A6: hoy solo "descuento_porcentual" es seleccionable desde el admin. */
  benefitType: string;
};

/** Crea el comercio (solo si es nuevo) y el descuento, en ese orden -
 * nunca deja un comercio huerfano porque el comercio solo se crea aqui,
 * junto con su primer descuento. Devuelve el id del descuento nuevo, para
 * que el llamador pase al modo de edicion normal (ya con Sedes habilitada). */
export type MerchantLocationPreview = { id: string; address: string; city: string | null };

/** Sedes del comercio, sin vinculo a ningun beneficio (no existe todavia) -
 * solo para el preview de solo lectura de "+ Nuevo Convenio" antes de
 * guardar (item N2). Evita pasarle a listMerchantLocations un benefitId
 * que no existe (benefit_location_links.benefit_id es uuid real). */
export async function listMerchantLocationsPreview(merchantId: string): Promise<MerchantLocationPreview[]> {
  const { data, error } = await supabase
    .from("benefit_locations")
    .select("id, address, city")
    .eq("merchant_id", merchantId);
  if (error) throw new Error(`No se pudieron consultar las sedes: ${error.message}`);
  return (data ?? []).map((l) => ({
    id: l.id as string,
    address: l.address as string,
    city: (l.city as string) ?? null,
  }));
}

export async function createConvenio(input: NewConvenioInput): Promise<string> {
  let merchantId = input.merchantId;
  if (!merchantId) {
    const { data: merchant, error } = await supabase
      .from("merchants")
      .insert({ name: input.merchantName, nit: input.nit })
      .select("id")
      .single();
    if (error) throw new Error(`No se pudo crear el comercio: ${error.message}`);
    merchantId = merchant.id as string;
  }

  const { data: benefit, error: benefitError } = await supabase
    .from("benefits")
    .insert({
      source_program_id: input.programId,
      merchant_id: merchantId,
      title: input.title,
      category: input.category,
      city: input.cityLabel,
      status: input.status,
      delivery_mode: input.deliveryMode,
      conditions: input.conditions,
      access_type: input.accessType,
      redemption_instructions: input.redemptionInstructions,
      valid_from: input.validFrom,
      valid_until: input.validUntil,
      benefit_type: input.benefitType,
      image_url: input.imageUrl,
      company_url: input.companyUrl,
      social_media_url: input.socialMediaUrl,
      original_source_url: input.originalSourceUrl,
      updated_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (benefitError) throw new Error(`No se pudo crear el descuento: ${benefitError.message}`);
  return benefit.id as string;
}

export async function createMerchantAndLink(benefitId: string, name: string): Promise<string> {
  const { data: merchant, error } = await supabase
    .from("merchants")
    .insert({ name })
    .select("id")
    .single();
  if (error) throw new Error(`No se pudo crear el comercio: ${error.message}`);
  const merchantId = merchant.id as string;
  const { error: updateError } = await supabase
    .from("benefits")
    .update({ merchant_id: merchantId })
    .eq("id", benefitId);
  if (updateError) throw new Error(`No se pudo vincular el comercio: ${updateError.message}`);
  return merchantId;
}

export async function linkExistingMerchant(benefitId: string, merchantId: string): Promise<void> {
  const { error } = await supabase
    .from("benefits")
    .update({ merchant_id: merchantId })
    .eq("id", benefitId);
  if (error) throw new Error(`No se pudo vincular el comercio: ${error.message}`);
}

function normalizeCityForFk(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Migracion asistida (regla D.10, ajustada en N4): usa
 * benefits.address/how_to_get_there (legacy) como primera sede propuesta
 * del comercio YA vinculado (todo beneficio tiene merchant_id desde el
 * 2026-10-16 - ya no crea comercio). Normaliza la ciudad contra
 * city_regions (lower+unaccent+trim) y, si no hay match, NO crea la sede:
 * la llave foranea de benefit_locations.city (Fase 6, PARTE 2) la
 * rechazaria si se insertara sin normalizar. */
export async function createSedeFromLegacy(benefitId: string): Promise<void> {
  const { data: benefit, error } = await supabase
    .from("benefits")
    .select("title, address, how_to_get_there, city, merchant_id")
    .eq("id", benefitId)
    .single();
  if (error || !benefit) throw new Error(`No se pudo consultar el beneficio: ${error?.message}`);
  if (!benefit.address || !benefit.how_to_get_there) {
    throw new Error("Este beneficio no tiene dirección/link de Maps legacy para usar como sede.");
  }

  const merchantId =
    (benefit.merchant_id as string | null) ??
    (await createMerchantAndLink(benefitId, benefit.title as string));

  const rawCity = (benefit.city as string)?.split(",")[0]?.trim() ?? "";
  const normalizedCity = normalizeCityForFk(rawCity);
  const { data: cityRow, error: cityError } = await supabase
    .from("city_regions")
    .select("city")
    .eq("city", normalizedCity)
    .maybeSingle();
  if (cityError) throw new Error(`No se pudo verificar la ciudad: ${cityError.message}`);
  if (!cityRow) {
    throw new Error(
      `La ciudad "${rawCity || benefit.city || "(sin ciudad)"}" no está en la lista de ciudades. Agrégala a la base de datos antes de continuar.`
    );
  }

  const { lat, lng } = extractLatLngFromMapsUrl(benefit.how_to_get_there as string);
  const { data: location, error: locError } = await supabase
    .from("benefit_locations")
    .insert({
      merchant_id: merchantId,
      address: benefit.address,
      city: normalizedCity,
      maps_url: benefit.how_to_get_there,
      lat,
      lng,
      source_confidence: "confirmada",
    })
    .select("id")
    .single();
  if (locError) throw new Error(`No se pudo crear la sede: ${locError.message}`);

  const { error: linkError } = await supabase
    .from("benefit_location_links")
    .insert({ benefit_id: benefitId, location_id: location.id });
  if (linkError) throw new Error(`No se pudo vincular la sede: ${linkError.message}`);
}

export type MerchantLocation = {
  id: string;
  name: string | null;
  address: string;
  city: string | null;
  mapsUrl: string;
  lat: number | null;
  lng: number | null;
  linked: boolean;
};

/** Todas las sedes del comercio, de todas las ciudades (item C1 de v2.3 -
 * antes se acotaba a la ciudad de navegacion con resolve_city_scope, lo que
 * escondia sedes reales del convenio en otras ciudades). Marca cuales ya
 * estan vinculadas a ESTE beneficio. El agrupado/orden por ciudad lo hace
 * el componente, no esta funcion. */
export async function listMerchantLocations(
  merchantId: string,
  benefitId: string
): Promise<MerchantLocation[]> {
  const { data: locations, error } = await supabase
    .from("benefit_locations")
    .select("id, name, address, city, maps_url, lat, lng")
    .eq("merchant_id", merchantId);
  if (error) throw new Error(`No se pudieron consultar las sedes: ${error.message}`);

  const { data: links, error: linksError } = await supabase
    .from("benefit_location_links")
    .select("location_id")
    .eq("benefit_id", benefitId);
  if (linksError) throw new Error(`No se pudieron consultar los vínculos: ${linksError.message}`);
  const linkedIds = new Set((links ?? []).map((l) => l.location_id as string));

  return (locations ?? []).map((l) => ({
    id: l.id as string,
    name: (l.name as string) ?? null,
    address: l.address as string,
    city: (l.city as string) ?? null,
    mapsUrl: l.maps_url as string,
    lat: (l.lat as number) ?? null,
    lng: (l.lng as number) ?? null,
    linked: linkedIds.has(l.id as string),
  }));
}

/** Ciudad de cada sede vinculada a este beneficio (una entrada por sede,
 * sin dedupe - el llamador cuenta cuantas hay por ciudad). Es la fuente del
 * consolidado "Ciudad(es)" de la pestaña Datos (item C2 de v2.3): se
 * calcula en el cliente a partir de esto para que funcione aunque el
 * trigger de base de datos (2026.10.15, Fase 6) todavia no este aplicado. */
export async function getLinkedLocationCities(benefitId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("benefit_location_links")
    .select("benefit_locations!inner(city)")
    .eq("benefit_id", benefitId);
  if (error) throw new Error(`No se pudieron consultar las ciudades de las sedes: ${error.message}`);
  return (data ?? [])
    .map((r) => (r.benefit_locations as unknown as { city: string | null }).city)
    .filter((c): c is string => Boolean(c));
}

export async function toggleLocationLink(
  benefitId: string,
  locationId: string,
  linked: boolean
): Promise<void> {
  if (linked) {
    const { error } = await supabase
      .from("benefit_location_links")
      .insert({ benefit_id: benefitId, location_id: locationId });
    if (error) throw new Error(`No se pudo vincular la sede: ${error.message}`);
  } else {
    const { error } = await supabase
      .from("benefit_location_links")
      .delete()
      .eq("benefit_id", benefitId)
      .eq("location_id", locationId);
    if (error) throw new Error(`No se pudo desvincular la sede: ${error.message}`);
  }
}

export type LocationInput = {
  id?: string;
  merchantId: string;
  name: string | null;
  address: string;
  city: string | null;
  mapsUrl: string;
  lat: number | null;
  lng: number | null;
};

/** Crea o edita una sede (mismo formulario para ambos casos, regla D.12) -
 * al crear, no la vincula sola a ningun beneficio - eso lo hace
 * toggleLocationLink por separado (el llamador la marca vinculada tras crearla). */
export async function upsertLocation(input: LocationInput): Promise<string> {
  const payload = {
    merchant_id: input.merchantId,
    name: input.name,
    address: input.address,
    city: input.city,
    maps_url: input.mapsUrl,
    lat: input.lat,
    lng: input.lng,
  };
  if (input.id) {
    const { error } = await supabase.from("benefit_locations").update(payload).eq("id", input.id);
    if (error) throw new Error(`No se pudo guardar la sede: ${error.message}`);
    return input.id;
  }
  const { data, error } = await supabase
    .from("benefit_locations")
    .insert(payload)
    .select("id")
    .single();
  if (error) throw new Error(`No se pudo crear la sede: ${error.message}`);
  return data.id as string;
}

/** Borra la sede y sus vinculos (benefit_location_links no tiene ON DELETE
 * CASCADE a proposito - se borra explicito aqui, en vez de dejar que la
 * base de datos lo haga en silencio). */
export async function deleteLocation(id: string): Promise<void> {
  await supabase.from("benefit_location_links").delete().eq("location_id", id);
  const { error } = await supabase.from("benefit_locations").delete().eq("id", id);
  if (error) throw new Error(`No se pudo eliminar la sede: ${error.message}`);
}

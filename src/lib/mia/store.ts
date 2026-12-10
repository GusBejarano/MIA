import { supabase } from "./supabaseClient";
import { hashPhone } from "./phoneHash";
import { timed } from "./timing";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type UserProfile = {
  id: string;
  city: string | null;
  locationPermissionGranted: boolean;
  name: string | null;
};

/**
 * Busca al usuario por el hash de su telefono, o lo crea si es la
 * primera vez que escribe. Devuelve su ciudad y permiso de ubicacion
 * guardados (si los tiene) - esto es lo que le permite a un usuario que
 * regresa saltarse la pregunta de ubicacion.
 */
export async function getOrCreateUser(phone: string): Promise<UserProfile> {
  const phoneHash = hashPhone(phone);

  const { data, error } = await timed("getOrCreateUser:upsert", () =>
    supabase
      .from("users")
      .upsert(
        { phone_hash: phoneHash, last_active_at: new Date().toISOString() },
        { onConflict: "phone_hash" }
      )
      .select("id, city, location_permission_granted, name")
      .single()
  );

  if (error || !data) {
    throw new Error(
      `No se pudo crear/recuperar el usuario en Supabase: ${error?.message}`
    );
  }

  const userId = data.id as string;

  // Guardado adicional de mejor esfuerzo, solo para consulta administrativa
  // directa en Supabase (users.whatsapp_number) - nunca debe poder romper
  // ni bloquear el reconocimiento/creacion del usuario si falla, ni
  // demorar la respuesta al usuario (diagnostico v1.5: esto solo tardaba
  // 300-700ms esperandolo sin necesidad). Disparado sin await de verdad -
  // si la funcion serverless se congela antes de que termine, se pierde
  // ese guardado puntual, aceptable para un dato que ya es "mejor
  // esfuerzo" por diseno (nunca se lee de vuelta en la conversacion).
  timed("getOrCreateUser:saveWhatsappNumber", () => saveWhatsappNumber(userId, phone)).catch(
    (err) => {
      console.error("No se pudo guardar whatsapp_number (no bloqueante):", err);
    }
  );

  return {
    id: userId,
    city: (data.city as string | null) ?? null,
    locationPermissionGranted: Boolean(data.location_permission_granted),
    name: (data.name as string | null) ?? null,
  };
}

/**
 * Guarda el numero tal cual lo escribio el usuario (sin normalizar, con o
 * sin "+57") en users.whatsapp_number - solo para consulta administrativa
 * directa en Supabase, nunca se lee ni se muestra desde la app. No es la
 * fuente de verdad de identidad (eso sigue siendo phone_hash); es
 * puramente informativo.
 */
export async function saveWhatsappNumber(userId: string, rawPhone: string) {
  const { error } = await supabase
    .from("users")
    .update({ whatsapp_number: rawPhone })
    .eq("id", userId);
  if (error) {
    throw new Error(`No se pudo guardar whatsapp_number: ${error.message}`);
  }
}

/**
 * Marca que el usuario ya concedio el permiso de ubicacion, para no
 * volver a pedirselo en sesiones futuras. Se llama una sola vez, la
 * primera vez que lo concede.
 */
export async function saveLocationPermission(userId: string) {
  const { error: userError } = await supabase
    .from("users")
    .update({ location_permission_granted: true })
    .eq("id", userId);
  if (userError) {
    throw new Error(
      `No se pudo guardar el permiso de ubicacion: ${userError.message}`
    );
  }

  const { error: eventError } = await supabase.from("events").insert({
    user_id: userId,
    event_type: "location_permission_granted",
  });
  if (eventError) {
    throw new Error(
      `No se pudo registrar el evento location_permission_granted: ${eventError.message}`
    );
  }
}

// Codigo de Postgres para "exclusion_violation" - lo lanza la constraint
// no_duplicate_session_started (ver supabase/2026.07.27-mia_session_started_dedup.sql)
// cuando este mismo user_id ya registro un session_started hace menos de
// 30s. Es el resultado ESPERADO de un reintento/duplicado bloqueado por la
// base de datos, no una falla real - no se propaga como error.
const POSTGRES_EXCLUSION_VIOLATION = "23P01";

/**
 * Un evento por visita real (no por mensaje) - ver MiaChat.tsx para el
 * gate de sessionStorage que evita duplicarlo en refrescos de pagina
 * dentro de la misma visita, y la constraint de exclusion en Supabase para
 * el respaldo del lado del servidor (mismo INSERT, sin consulta extra).
 * Uniforme para usuarios nuevos y que regresan, para poder calcular
 * retencion (dia 1/7/30) comparando la primera ocurrencia de este evento
 * por usuario contra las siguientes.
 */
export async function saveSessionStarted(userId: string) {
  const { error } = await supabase.from("events").insert({
    user_id: userId,
    event_type: "session_started",
  });
  if (error && error.code !== POSTGRES_EXCLUSION_VIOLATION) {
    throw new Error(
      `No se pudo registrar el evento session_started: ${error.message}`
    );
  }
}

export async function saveCity(
  userId: string,
  city: string,
  method: "geolocation" | "manual"
) {
  const { error: userError } = await supabase
    .from("users")
    .update({ city })
    .eq("id", userId);
  if (userError) {
    throw new Error(`No se pudo guardar la ciudad del usuario: ${userError.message}`);
  }

  const { error: eventError } = await supabase.from("events").insert({
    user_id: userId,
    event_type: "city_detected",
    payload: { city, method },
  });
  if (eventError) {
    throw new Error(
      `No se pudo registrar el evento city_detected: ${eventError.message}`
    );
  }
}

/**
 * Guarda la ubicacion (lat/lng) real que el navegador ya capturo para
 * geolocalizacion - hoy se descartaba despues de resolver solo el nombre de
 * ciudad. Se guarda de forma persistente para poder calcular cercania real
 * en una version futura (v2.1+). Mejor esfuerzo, no bloqueante: nunca debe
 * poder demorar ni romper la respuesta de MIA (mismo patron que
 * saveWhatsappNumber).
 */
export async function saveUserLocation(userId: string, lat: number, lng: number) {
  const { error } = await supabase
    .from("users")
    .update({ last_lat: lat, last_lng: lng, location_captured_at: new Date().toISOString() })
    .eq("id", userId);
  if (error) {
    throw new Error(`No se pudo guardar la ubicacion del usuario: ${error.message}`);
  }
}

export async function saveCityInterest(userId: string, city: string) {
  const { error } = await supabase.from("events").insert({
    user_id: userId,
    event_type: "city_interest_declared",
    payload: { city },
  });
  if (error) {
    throw new Error(
      `No se pudo registrar el interes de ciudad: ${error.message}`
    );
  }
}

export async function saveAffinity(userId: string, category: string) {
  const { error } = await supabase.from("affinities").upsert(
    {
      user_id: userId,
      category,
      source: "declarada",
      weight: 1.0,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,category" }
  );
  if (error) {
    throw new Error(`No se pudo guardar la afinidad: ${error.message}`);
  }
}

/** Guarda los benefactores (programas) que el usuario eligio, ya como ids reales. */
export async function saveProgramSelections(userId: string, programIds: string[]) {
  if (programIds.length === 0) return;

  const rows = programIds.map((programId) => ({
    user_id: userId,
    program_id: programId,
  }));

  const { error } = await supabase
    .from("user_programs")
    .upsert(rows, { onConflict: "user_id,program_id", ignoreDuplicates: true });
  if (error) {
    throw new Error(`No se pudieron guardar los programas: ${error.message}`);
  }
}

/** Ids (uuid) de los programas que el usuario declaro tener. */
export async function getUserProgramIds(userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("user_programs")
    .select("program_id")
    .eq("user_id", userId);
  if (error) {
    throw new Error(`No se pudieron leer los programas del usuario: ${error.message}`);
  }
  return (data ?? []).map((row) => row.program_id as string);
}

/** Ids (uuid) de los beneficios ya mostrados a este usuario, para no repetirlos. */
export async function getExposedBenefitIds(userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("benefit_exposures")
    .select("benefit_id")
    .eq("user_id", userId);
  if (error) {
    throw new Error(`No se pudieron leer las exposiciones previas: ${error.message}`);
  }
  return (data ?? []).map((row) => row.benefit_id as string);
}

export async function saveExposure(userId: string, benefitId: string) {
  // Guard defensivo: benefit_id siempre deberia ser un uuid real de la
  // tabla benefits. Si algo mas arriba genera un id malformado, se ignora
  // en silencio en vez de romper la conversacion.
  if (!UUID_RE.test(benefitId)) return;

  const { error } = await supabase.from("benefit_exposures").insert({
    user_id: userId,
    benefit_id: benefitId,
    channel: "chat_web",
  });
  if (error) {
    throw new Error(
      `No se pudo registrar la exposicion del beneficio: ${error.message}`
    );
  }
}

/** Calificacion (1-3) que el usuario le dio a un beneficio, o 0 si nunca lo califico. */
export async function getRating(userId: string, benefitId: string): Promise<number> {
  const { data, error } = await supabase
    .from("benefit_ratings")
    .select("rating")
    .eq("user_id", userId)
    .eq("benefit_id", benefitId)
    .maybeSingle();
  if (error) {
    throw new Error(`No se pudo consultar la calificacion: ${error.message}`);
  }
  return (data?.rating as number | undefined) ?? 0;
}

/** Calificaciones del usuario para varios beneficios a la vez (una sola consulta, para el carrusel). */
export async function getRatingsForBenefits(
  userId: string,
  benefitIds: string[]
): Promise<Record<string, number>> {
  if (benefitIds.length === 0) return {};

  const { data, error } = await supabase
    .from("benefit_ratings")
    .select("benefit_id, rating")
    .eq("user_id", userId)
    .in("benefit_id", benefitIds);
  if (error) {
    throw new Error(`No se pudieron consultar las calificaciones: ${error.message}`);
  }

  const ratings: Record<string, number> = {};
  for (const row of data ?? []) {
    ratings[row.benefit_id as string] = row.rating as number;
  }
  return ratings;
}

/** Momento del ultimo uso exitoso (con o sin match) del buscador de negocio, o null si nunca lo uso - fuente de verdad para el estado ensenar/recordar (ver onboarding.ts). */
export async function getLastBusinessSearchAt(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("users")
    .select("last_business_search_at")
    .eq("id", userId)
    .single();
  if (error) {
    throw new Error(`No se pudo leer last_business_search_at: ${error.message}`);
  }
  return (data?.last_business_search_at as string | null) ?? null;
}

/**
 * Marca que el usuario uso el buscador de negocio - se llama en los 4
 * resultados de la ramificacion (1 resultado, 2+, fuera de ciudad, no
 * encontrado): el intento en si ya cuenta como "aprendido", no solo un
 * match exitoso.
 */
export async function markBusinessSearchUsed(userId: string) {
  const { error } = await supabase
    .from("users")
    .update({ last_business_search_at: new Date().toISOString() })
    .eq("id", userId);
  if (error) {
    throw new Error(`No se pudo actualizar last_business_search_at: ${error.message}`);
  }
}

/** Registra un intento de busqueda de negocio sin cobertura (fuera de ciudad o inexistente) - senal para el equipo de alianzas, sin accion automatica. */
export async function logBusinessSearchEvent(
  userId: string,
  eventType: "business_search_miss" | "business_search_out_of_city",
  query: string
) {
  const { error } = await supabase.from("events").insert({
    user_id: userId,
    event_type: eventType,
    payload: { query },
  });
  if (error) {
    throw new Error(`No se pudo registrar el evento ${eventType}: ${error.message}`);
  }
}

const DEFAULT_REMINDER_DAYS = 30;

/** Umbral (en dias) del tip de recordatorio del buscador de negocio - leido de app_settings para poder cambiarlo desde Supabase sin redeploy. */
export async function getReminderThresholdDays(): Promise<number> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "business_search_reminder_days")
    .maybeSingle();
  if (error) {
    throw new Error(`No se pudo leer app_settings: ${error.message}`);
  }
  const parsed = Number(data?.value);
  // Fallback defensivo (nunca deberia usarse en un ambiente sano - la fila
  // semilla ya existe) para que un valor ausente o corrupto en Supabase
  // nunca rompa el flujo, solo caiga al default razonable.
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_REMINDER_DAYS;
}

const DEFAULT_POLICY_VERSION = "1.0";

/**
 * Version vigente de la politica de tratamiento de datos (Sprint 1,
 * S1-A1). Fuente de verdad: app_settings.policy_version, NO el archivo
 * public/legal/politica-de-datos.html - leer ese archivo desde una
 * funcion serverless de Netlify no es confiable (el publish de assets
 * estaticos y el bundle de la funcion son pasos separados), asi que la
 * version que el backend exige coincidir es esta fila de configuracion.
 * Debe actualizarse a mano junto con el <meta name="policy-version"> del
 * archivo cada vez que producto publique una version nueva del texto.
 */
export async function getCurrentPolicyVersion(): Promise<string> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "policy_version")
    .maybeSingle();
  if (error) {
    throw new Error(`No se pudo leer app_settings: ${error.message}`);
  }
  return (data?.value as string | undefined) || DEFAULT_POLICY_VERSION;
}

/** Si el usuario ya acepto la version vigente de la politica (no una anterior). */
export async function hasAcceptedPolicyVersion(userId: string, version: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("policy_acceptances")
    .select("id")
    .eq("user_id", userId)
    .eq("policy_version", version)
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new Error(`No se pudo leer policy_acceptances: ${error.message}`);
  }
  return data !== null;
}

/** Registra una aceptacion real (version + fecha/hora) - historial, nunca se sobreescribe ni se borra una aceptacion previa. */
export async function savePolicyAcceptance(userId: string, version: string) {
  const { error } = await supabase
    .from("policy_acceptances")
    .insert({ user_id: userId, policy_version: version });
  if (error) {
    throw new Error(`No se pudo guardar la aceptacion de la politica: ${error.message}`);
  }
}

/**
 * Evento de embudo (S1-A5) que debe ocurrir UNA SOLA VEZ en la vida del
 * usuario (registro_iniciado/registro_completo) - revisa si ya existe
 * antes de insertar, para que un reintento o una segunda visita nunca lo
 * duplique. Distinto de saveSessionStarted (ese si es por visita, no por
 * usuario) y de los eventos de consulta/busqueda (esos SI se repiten,
 * una fila por ocurrencia real).
 */
async function logFunnelEventOnce(
  userId: string,
  eventType: string,
  payload?: Record<string, unknown>
) {
  const { data: existing, error: checkError } = await supabase
    .from("events")
    .select("id")
    .eq("user_id", userId)
    .eq("event_type", eventType)
    .limit(1)
    .maybeSingle();
  if (checkError) {
    throw new Error(`No se pudo revisar el evento ${eventType}: ${checkError.message}`);
  }
  if (existing) return;

  const { error } = await supabase
    .from("events")
    .insert({ user_id: userId, event_type: eventType, payload: payload ?? null });
  if (error) {
    throw new Error(`No se pudo registrar el evento ${eventType}: ${error.message}`);
  }
}

/** "Inicio de registro" del embudo (S1-A5) - una sola vez por usuario, la primera vez que llega a /api/mia/onboarding/start. */
export async function logRegistroIniciado(userId: string) {
  await logFunnelEventOnce(userId, "registro_iniciado");
}

/** "Registro completo" del embudo (S1-A5) - una sola vez por usuario, al terminar OnB-3 (ver fromOnboarding en /api/mia/onboarding/cities). */
export async function logRegistroCompleto(userId: string) {
  await logFunnelEventOnce(userId, "registro_completo");
}

/** "Consulta a MIA" del embudo (S1-A5) - una fila por turno real contado (ver checkAndConsumeMiaQuery), con el texto para saber que pide la gente. De mejor esfuerzo, nunca bloquea la respuesta del chat. */
export async function logConsultaMia(userId: string, message: string) {
  const { error } = await supabase
    .from("events")
    .insert({ user_id: userId, event_type: "consulta_mia", payload: { message } });
  if (error) {
    console.error("No se pudo registrar el evento consulta_mia (no bloqueante):", error.message);
  }
}

/** "Limite de consultas alcanzado" del embudo (S1-A5) - una fila por respuesta bloqueada (incluye reintentos mientras sigue bloqueado, es señal valida de frustracion). De mejor esfuerzo. */
export async function logLimiteMiaAlcanzado(userId: string) {
  const { error } = await supabase
    .from("events")
    .insert({ user_id: userId, event_type: "limite_mia_alcanzado" });
  if (error) {
    console.error("No se pudo registrar el evento limite_mia_alcanzado (no bloqueante):", error.message);
  }
}

/** "Busqueda sin resultado" del tab Sugerencias (S1-A5) - distinto de business_search_miss (ese es solo para el buscador de negocio puntual). Guarda el texto para saber que pide la gente que hoy no se le puede responder. */
export async function logSuggestionSinResultado(userId: string, need: string) {
  const { error } = await supabase
    .from("events")
    .insert({ user_id: userId, event_type: "busqueda_sin_resultado", payload: { need } });
  if (error) {
    console.error("No se pudo registrar busqueda_sin_resultado (no bloqueante):", error.message);
  }
}

const DEFAULT_MIA_QUERY_LIMIT = 10;
const DEFAULT_MIA_QUERY_COOLDOWN_HOURS = 2;

/** Limite de consultas a MIA y horas de renovacion (S1-A3) - leidos de app_settings para poder ajustarlos desde el admin sin deploy. */
export async function getMiaQueryLimitConfig(): Promise<{ limit: number; cooldownHours: number }> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("key, value")
    .in("key", ["mia_query_limit", "mia_query_cooldown_hours"]);
  if (error) {
    throw new Error(`No se pudo leer app_settings: ${error.message}`);
  }
  const byKey = new Map((data ?? []).map((r) => [r.key as string, r.value as string]));
  const limit = Number(byKey.get("mia_query_limit"));
  const cooldownHours = Number(byKey.get("mia_query_cooldown_hours"));
  return {
    limit: Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_MIA_QUERY_LIMIT,
    cooldownHours:
      Number.isFinite(cooldownHours) && cooldownHours > 0
        ? cooldownHours
        : DEFAULT_MIA_QUERY_COOLDOWN_HOURS,
  };
}

export type MiaQueryCheck =
  | { allowed: true }
  | { allowed: false; retryAt: string; limit: number; cooldownHours: number };

/**
 * Cuenta y limita las consultas a MIA (S1-A3) - SOLO llamadas de
 * conversacion real (freeChat/resolveSuggestionQuery/resolveLocationPermission
 * via handleUserMessage), nunca viewDetailId (ver "Mis Beneficios"/"Cerca
 * de ti" en route.ts, que deben seguir disponibles sin limite).
 *
 * El paquete se agota a los `limit` usos; la renovacion (un paquete nuevo
 * completo, no parcial) solo ocurre cuando ya pasaron `cooldownHours`
 * desde la ULTIMA consulta que agoto el paquete - mientras siga
 * bloqueado, reintentar NUNCA actualiza `mia_query_last_at` (si lo
 * hiciera, cada reintento empujaria la hora de desbloqueo hacia
 * adelante). Dos consultas simultaneas del mismo usuario podrian
 * leer-y-escribir en una condicion de carrera minima - aceptable, el chat
 * es de un usuario a la vez contra su propio telefono, mismo criterio de
 * simplicidad que el resto de este archivo (sin transacciones/locks).
 */
export async function checkAndConsumeMiaQuery(userId: string): Promise<MiaQueryCheck> {
  const [{ limit, cooldownHours }, { data, error }] = await Promise.all([
    getMiaQueryLimitConfig(),
    supabase
      .from("users")
      .select("mia_query_count_in_window, mia_query_last_at")
      .eq("id", userId)
      .single(),
  ]);
  if (error) {
    throw new Error(`No se pudo leer el uso de consultas a MIA: ${error.message}`);
  }

  const count = (data?.mia_query_count_in_window as number | null) ?? 0;
  const lastAt = data?.mia_query_last_at as string | null;

  if (count >= limit && lastAt) {
    const retryAt = new Date(new Date(lastAt).getTime() + cooldownHours * 60 * 60 * 1000);
    if (retryAt.getTime() > Date.now()) {
      return { allowed: false, retryAt: retryAt.toISOString(), limit, cooldownHours };
    }
  }

  // Permitido - o bien dentro del paquete, o el paquete se renueva ahora
  // (cuenta vuelve a 1, nunca queda en 0 con una consulta ya en curso).
  const nextCount = count >= limit ? 1 : count + 1;
  const { error: updateError } = await supabase
    .from("users")
    .update({ mia_query_count_in_window: nextCount, mia_query_last_at: new Date().toISOString() })
    .eq("id", userId);
  if (updateError) {
    throw new Error(`No se pudo registrar la consulta a MIA: ${updateError.message}`);
  }
  return { allowed: true };
}

/**
 * Fija la calificacion de un beneficio (1-3), o la borra si `rating` es 0 -
 * la tabla tiene `CHECK (rating IN (1,2,3))`, 0 no es un valor guardable.
 */
export async function setRating(userId: string, benefitId: string, rating: number) {
  if (rating === 0) {
    const { error } = await supabase
      .from("benefit_ratings")
      .delete()
      .eq("user_id", userId)
      .eq("benefit_id", benefitId);
    if (error) {
      throw new Error(`No se pudo borrar la calificacion: ${error.message}`);
    }
    return;
  }

  const { error } = await supabase
    .from("benefit_ratings")
    .upsert(
      { user_id: userId, benefit_id: benefitId, rating },
      { onConflict: "user_id,benefit_id" }
    );
  if (error) {
    throw new Error(`No se pudo guardar la calificacion: ${error.message}`);
  }
}

// ------------------------------------------------------------
// Aprendizaje progresivo del perfil (v1.4, Gap 1)
// ------------------------------------------------------------

export type ProfileLearningField = {
  fieldKey: string;
  priority: number;
  promptText: string;
};

/** Campos activos de profile_learning_fields, en orden de prioridad. */
export async function getActiveProfileLearningFields(): Promise<ProfileLearningField[]> {
  const { data, error } = await supabase
    .from("profile_learning_fields")
    .select("field_key, priority, prompt_text")
    .eq("active", true)
    .order("priority", { ascending: true });
  if (error) {
    throw new Error(`No se pudieron consultar profile_learning_fields: ${error.message}`);
  }
  return (data ?? []).map((r) => ({
    fieldKey: r.field_key as string,
    priority: r.priority as number,
    promptText: r.prompt_text as string,
  }));
}

type ProfileLearningState = {
  fieldKey: string;
  answered: boolean;
  attempts: number;
  updatedAt: string | null;
};

async function getProfileLearningState(userId: string): Promise<ProfileLearningState[]> {
  const { data, error } = await supabase
    .from("user_profile_learning_state")
    .select("field_key, answered, attempts, updated_at")
    .eq("user_id", userId);
  if (error) {
    throw new Error(`No se pudo consultar user_profile_learning_state: ${error.message}`);
  }
  return (data ?? []).map((r) => ({
    fieldKey: r.field_key as string,
    answered: r.answered as boolean,
    attempts: r.attempts as number,
    updatedAt: (r.updated_at as string | null) ?? null,
  }));
}

/**
 * Campo elegible siguiente en la rotacion name -> gender -> birth_date ->
 * name -> ... : de los campos activos que TODAVIA NO ESTAN CONTESTADOS
 * (sin fila, o con `answered = false` - ya no importa cuantos `attempts`
 * lleve, declinar nunca descarta un campo para siempre), elige el que
 * lleva mas tiempo sin preguntarse - los nunca preguntados (sin fila)
 * cuentan como "los mas atrasados de todos", y entre varios nunca
 * preguntados se desempata por prioridad (asi un usuario nuevo siempre
 * arranca en `name`). `null` solo cuando los 3 ya estan contestados.
 */
export async function selectPendingProfileField(
  userId: string
): Promise<ProfileLearningField | null> {
  const [fields, states] = await Promise.all([
    getActiveProfileLearningFields(),
    getProfileLearningState(userId),
  ]);
  const stateByField = new Map(states.map((s) => [s.fieldKey, s]));

  const pending = fields.filter((f) => !stateByField.get(f.fieldKey)?.answered);
  if (pending.length === 0) return null;

  pending.sort((a, b) => {
    const updatedA = stateByField.get(a.fieldKey)?.updatedAt;
    const updatedB = stateByField.get(b.fieldKey)?.updatedAt;
    const timeA = updatedA ? new Date(updatedA).getTime() : -1;
    const timeB = updatedB ? new Date(updatedB).getTime() : -1;
    if (timeA !== timeB) return timeA - timeB;
    return a.priority - b.priority;
  });

  return pending[0];
}

/**
 * Registra que se le acaba de preguntar un campo - bump de `updated_at` a
 * ahora, preservando `attempts`/`answered` si ya existia una fila. Se
 * llama al PREGUNTAR (no solo al confirmar/declinar): si no se hiciera
 * aca, un usuario que responde algo interpretable (dispara la
 * confirmacion) pero nunca la resuelve (abandona el chat) dejaria ese
 * campo marcado como "nunca preguntado" - empataria en la rotacion con
 * campos de verdad nunca preguntados y podria volver a salir antes de
 * tiempo, rompiendo el ciclo name -> gender -> birth_date -> name -> ...
 */
export async function recordProfileFieldAsked(userId: string, fieldKey: string) {
  const { data: existing, error: readError } = await supabase
    .from("user_profile_learning_state")
    .select("attempts, answered")
    .eq("user_id", userId)
    .eq("field_key", fieldKey)
    .maybeSingle();
  if (readError) {
    throw new Error(`No se pudo leer el estado de ${fieldKey}: ${readError.message}`);
  }

  const { error } = await supabase
    .from("user_profile_learning_state")
    .upsert(
      {
        user_id: userId,
        field_key: fieldKey,
        answered: (existing?.answered as boolean | undefined) ?? false,
        attempts: (existing?.attempts as number | undefined) ?? 0,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,field_key" }
    );
  if (error) {
    throw new Error(`No se pudo registrar que se pregunto ${fieldKey}: ${error.message}`);
  }
}

/** Marca un campo como contestado y confirmado - queda fuera de la rotacion para siempre. */
export async function recordProfileFieldAnswered(userId: string, fieldKey: string) {
  const { error } = await supabase
    .from("user_profile_learning_state")
    .upsert(
      { user_id: userId, field_key: fieldKey, answered: true, updated_at: new Date().toISOString() },
      { onConflict: "user_id,field_key" }
    );
  if (error) {
    throw new Error(`No se pudo marcar ${fieldKey} como contestado: ${error.message}`);
  }
}

/**
 * Registra que se pregunto el campo y el usuario declino (o su respuesta
 * no traia un valor usable) - suma 1 a `attempts` (solo informativo, ya no
 * descarta el campo) y actualiza `updated_at` a ahora, para que la
 * rotacion le de la vuelta a los otros 2 campos antes de volver a
 * preguntar este. Lectura + escritura (no atomico a nivel de fila):
 * aceptable porque solo un usuario, en su propia conversacion secuencial,
 * escribe su propia fila - no hay escritura concurrente real.
 */
export async function recordProfileFieldDeclined(userId: string, fieldKey: string) {
  const { data: existing, error: readError } = await supabase
    .from("user_profile_learning_state")
    .select("attempts")
    .eq("user_id", userId)
    .eq("field_key", fieldKey)
    .maybeSingle();
  if (readError) {
    throw new Error(`No se pudo leer el estado de ${fieldKey}: ${readError.message}`);
  }

  const nextAttempts = ((existing?.attempts as number | undefined) ?? 0) + 1;
  const { error } = await supabase
    .from("user_profile_learning_state")
    .upsert(
      {
        user_id: userId,
        field_key: fieldKey,
        answered: false,
        attempts: nextAttempts,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,field_key" }
    );
  if (error) {
    throw new Error(`No se pudo registrar el intento de ${fieldKey}: ${error.message}`);
  }
}

/** Guarda el valor confirmado en la columna real de `users` - field_key coincide 1:1 con el nombre de columna (name/gender/birth_date). */
export async function saveProfileFieldValue(userId: string, fieldKey: string, value: string) {
  const { error } = await supabase
    .from("users")
    .update({ [fieldKey]: value })
    .eq("id", userId);
  if (error) {
    throw new Error(`No se pudo guardar ${fieldKey}: ${error.message}`);
  }
}

// ------------------------------------------------------------
// Onboarding v2 (dev 2.5) - avatar, conexiones con tipo de relacion,
// ciudades de interes. Ver supabase/2026.08.07-mia_dev25_onboarding_v2.sql.
// ------------------------------------------------------------

export type AvatarKey = "negro" | "verde" | "fucsia";

export type UserProfileDetails = {
  name: string | null;
  gender: string | null;
  birthDate: string | null;
  whatsappNumber: string | null;
  avatar: AvatarKey;
  /** users.location_permission_granted - ya se guardaba, pero el tab "Cerca de ti" nunca lo leia de vuelta y volvia a pedir el permiso cada vez (bug reportado). */
  locationPermissionGranted: boolean;
};

/** Datos de "Mi perfil" (avatar, campos de aprendizaje de perfil, whatsapp solo-lectura) + permiso de ubicacion ya concedido. */
export async function getUserProfileDetails(userId: string): Promise<UserProfileDetails> {
  const { data, error } = await supabase
    .from("users")
    .select("name, gender, birth_date, whatsapp_number, avatar, location_permission_granted")
    .eq("id", userId)
    .single();
  if (error) {
    throw new Error(`No se pudo leer el perfil: ${error.message}`);
  }
  return {
    name: (data?.name as string | null) ?? null,
    gender: (data?.gender as string | null) ?? null,
    birthDate: (data?.birth_date as string | null) ?? null,
    whatsappNumber: (data?.whatsapp_number as string | null) ?? null,
    locationPermissionGranted: Boolean(data?.location_permission_granted),
    avatar: ((data?.avatar as AvatarKey | null) ?? "negro") as AvatarKey,
  };
}

export async function saveAvatar(userId: string, avatar: AvatarKey) {
  const { error } = await supabase.from("users").update({ avatar }).eq("id", userId);
  if (error) {
    throw new Error(`No se pudo guardar el avatar: ${error.message}`);
  }
}

export type RelationType =
  | "afiliado"
  | "empleado"
  | "beneficiario"
  | "estudiante"
  | "egresado";

export type UserConnection = {
  programId: string;
  tipoRelacion: RelationType | null;
  esPrincipal: boolean;
  verificado: boolean;
  connectedAt: string | null;
  /** 1-3, mas estrellas = mas prioridad al mostrar los beneficios de este benefactor (tab Conectados) - ver 2026.08.07-mia_dev25_connection_priority.sql. Reemplaza esPrincipal en la UI de "Mis conexiones" (esPrincipal queda en el esquema sin usarse). */
  prioridad: number;
};

/**
 * Conecta (o actualiza) un benefactor para el usuario, con su tipo de
 * relacion. `esPrincipal` ya no se expone en la UI (ver `prioridad` /
 * saveConnectionPriority) - el parametro queda por compatibilidad con el
 * RPC set_principal_connection, pero nada en la UI nueva lo manda en true.
 */
export async function saveUserConnection(
  userId: string,
  programId: string,
  tipoRelacion: RelationType,
  esPrincipal: boolean = false
) {
  const { error } = await supabase.from("user_programs").upsert(
    {
      user_id: userId,
      program_id: programId,
      tipo_relacion: tipoRelacion,
      connected_at: new Date().toISOString(),
    },
    { onConflict: "user_id,program_id" }
  );
  if (error) {
    throw new Error(`No se pudo guardar la conexion: ${error.message}`);
  }

  if (esPrincipal) {
    const { error: rpcError } = await supabase.rpc("set_principal_connection", {
      p_user_id: userId,
      p_program_id: programId,
    });
    if (rpcError) {
      throw new Error(`No se pudo marcar la conexion principal: ${rpcError.message}`);
    }
  }
}

/** Cambia la prioridad (1-3 estrellas) de un benefactor conectado - ver UserConnection.prioridad. */
export async function saveConnectionPriority(userId: string, programId: string, prioridad: number) {
  const { error } = await supabase
    .from("user_programs")
    .update({ prioridad })
    .eq("user_id", userId)
    .eq("program_id", programId);
  if (error) {
    throw new Error(`No se pudo guardar la prioridad: ${error.message}`);
  }
}

/** Quita la conexion con un benefactor (boton "Desconectar" en "Mis conexiones"). */
export async function removeUserConnection(userId: string, programId: string) {
  const { error } = await supabase
    .from("user_programs")
    .delete()
    .eq("user_id", userId)
    .eq("program_id", programId);
  if (error) {
    throw new Error(`No se pudo quitar la conexion: ${error.message}`);
  }
}

/** Conexiones (benefactores) del usuario, con tipo de relacion y prioridad (1-3 estrellas). */
export async function getUserConnections(userId: string): Promise<UserConnection[]> {
  const { data, error } = await supabase
    .from("user_programs")
    .select("program_id, tipo_relacion, es_principal, verificado, connected_at, prioridad")
    .eq("user_id", userId);
  if (error) {
    throw new Error(`No se pudieron leer las conexiones: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    programId: row.program_id as string,
    tipoRelacion: (row.tipo_relacion as RelationType | null) ?? null,
    esPrincipal: Boolean(row.es_principal),
    verificado: Boolean(row.verificado),
    connectedAt: (row.connected_at as string | null) ?? null,
    prioridad: (row.prioridad as number | null) ?? 1,
  }));
}

/**
 * Agrega ciudades de interes del usuario (OnB-3 y "Mis conexiones") - solo
 * agrega, nunca borra: el prototipo solo ofrece "+ agregar ciudad", no
 * quitar. Duplicados se ignoran en silencio (unique user_id,city).
 */
export async function saveUserCities(userId: string, cities: string[]) {
  if (cities.length === 0) return;

  const rows = cities.map((city) => ({ user_id: userId, city }));
  const { error } = await supabase
    .from("user_cities")
    .upsert(rows, { onConflict: "user_id,city", ignoreDuplicates: true });
  if (error) {
    throw new Error(`No se pudieron guardar las ciudades: ${error.message}`);
  }
}

/** Ciudades de interes declaradas por el usuario (independiente de su ubicacion real del dispositivo). */
export async function getUserCities(userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("user_cities")
    .select("city")
    .eq("user_id", userId);
  if (error) {
    throw new Error(`No se pudieron leer las ciudades del usuario: ${error.message}`);
  }
  return (data ?? []).map((row) => row.city as string);
}

/** Quita una ciudad de interes (boton "×" en "Mis conexiones"). */
export async function removeUserCity(userId: string, city: string) {
  const { error } = await supabase
    .from("user_cities")
    .delete()
    .eq("user_id", userId)
    .eq("city", city);
  if (error) {
    throw new Error(`No se pudo quitar la ciudad: ${error.message}`);
  }
}

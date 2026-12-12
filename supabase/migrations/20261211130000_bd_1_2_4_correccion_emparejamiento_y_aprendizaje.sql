-- BD 1.2.4 - Correccion de producto a la Entrega 1.2 (DI-TECH-S1.2 correccion v1,
-- 2026-12-11): el emparejamiento por comercio+titulo combinado hizo que casi todo
-- el catalogo de USB Cali saliera "nuevo" porque el titulo encontrado (mal extraido,
-- ver EXTRACTION_INSTRUCTIONS en claudeAgentClient.ts) no coincidia con el titulo
-- existente aunque el COMERCIO si coincidia. El emparejamiento correcto es primero
-- por comercio: si el comercio ya tiene beneficios en este benefactor, nunca es
-- "nuevo" (confirmar/cambio contra el que mejor coincide); "nuevo" solo si el
-- comercio no tiene NINGUN beneficio todavia en este benefactor.

-- 1) Resuelve el comercio por nombre con pg_trgm cuando el ILIKE exacto (findMerchantByName)
--    no encuentra nada - ej. "USB Cali" extrae "Sushi Green S.A.S" y el catalogo tiene
--    "Sushi Green". Busca sobre la tabla merchants completa (comercio compartido entre
--    benefactores - ver merchants.merged_into), no por programa.
CREATE OR REPLACE FUNCTION "public"."find_merchant_by_trgm"(
    "p_name" "text",
    "p_min_similarity" real DEFAULT 0.5
) RETURNS TABLE(
    "id" "uuid",
    "name" "text",
    "similarity" real
)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select m.id, m.name, similarity(lower(m.name), lower(p_name)) as similarity
  from public.merchants m
  where m.merged_into is null
    and similarity(lower(m.name), lower(p_name)) >= p_min_similarity
  order by similarity desc
  limit 1;
$$;

REVOKE ALL ON FUNCTION "public"."find_merchant_by_trgm"("text", real) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."find_merchant_by_trgm"("text", real) TO "service_role";

-- 2) Una vez resuelto el comercio, trae TODOS sus beneficios activos sin
--    source_identity_key en este benefactor, ordenados por similitud de titulo -
--    para que la capa de aplicacion asigne el mejor candidato disponible a cada
--    hallazgo de esa misma corrida (varios hallazgos de un comercio con varios
--    beneficios distintos compiten por los candidatos; el resto cae a "nuevo").
CREATE OR REPLACE FUNCTION "public"."find_benefit_candidates_for_merchant"(
    "p_program_id" "uuid",
    "p_merchant_id" "uuid",
    "p_title" "text"
) RETURNS TABLE(
    "id" "uuid",
    "title" "text",
    "title_similarity" real
)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select b.id, b.title, similarity(lower(b.title), lower(p_title)) as title_similarity
  from public.benefits b
  where b.source_program_id = p_program_id
    and b.merchant_id = p_merchant_id
    and b.status = 'activo'
    and b.source_identity_key is null
  order by title_similarity desc;
$$;

REVOKE ALL ON FUNCTION "public"."find_benefit_candidates_for_merchant"("uuid", "uuid", "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."find_benefit_candidates_for_merchant"("uuid", "uuid", "text") TO "service_role";

-- find_reconciliation_match (BD 1.2.2) queda sin uso desde este cambio - no se
-- elimina (nunca se borra nada que pueda servir de referencia), solo se deja de
-- llamar desde la aplicacion.

-- 3) Aprendizaje acumulativo (seccion 4 de la correccion): manual global de
--    Descuentos Inteligentes (reglas de formato + ejemplos reales aprobados),
--    compartido entre todos los benefactores, versionado y nunca borrado - una
--    "reversion" inserta una version nueva que copia el contenido de una vieja.
CREATE TABLE IF NOT EXISTS "public"."agent_global_manual" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL PRIMARY KEY,
    "version" integer NOT NULL,
    "rules" "text" NOT NULL,
    "examples" "jsonb" NOT NULL DEFAULT '[]'::"jsonb",
    "contributed_by_program_id" "uuid",
    "contributed_by_program_name" "text",
    "changelog" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid"
);

COMMENT ON TABLE "public"."agent_global_manual" IS 'DI-TECH-002 v5, seccion 4. Cada fila es una version completa (rules + examples) - la version vigente es la de mayor "version". Revertir = insertar una version nueva que copia una vieja, con changelog "revertido a vN".';

CREATE UNIQUE INDEX IF NOT EXISTS "agent_global_manual_version_idx" ON "public"."agent_global_manual" ("version");

ALTER TABLE "public"."agent_global_manual" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."agent_global_manual" FROM PUBLIC;
GRANT ALL ON TABLE "public"."agent_global_manual" TO "service_role";

-- Semilla version 1: el contrato de extraccion (seccion 2) + 12 beneficios reales
-- y ya aprobados de USB Cali (benefactor de entrenamiento), de distintas categorias,
-- incluyendo Sushi Green - nunca datos inventados (regla 5 de la correccion).
INSERT INTO "public"."agent_global_manual" ("version", "rules", "examples", "contributed_by_program_id", "contributed_by_program_name", "changelog")
SELECT
  1,
  'Contrato de extraccion de Descuentos Inteligentes (DI-TECH-S1.2 correccion v1):
- "title": el nombre con el que el beneficiario RECONOCE el beneficio. Casi siempre es el nombre del comercio (ej. "Sushi Green"), o el nombre del programa cuando el beneficio es un programa con nombre propio (ej. "Estrella Cero"). NUNCA el texto del descuento (mal: "15% de descuento en consumo"; bien: "Sushi Green").
- "merchantName": el comercio real que otorga el beneficio. Debe intentar resolverse contra el catalogo de comercios existente (coincidencia exacta o difusa) antes de proponerse como nuevo.
- El valor del descuento (porcentaje, monto) va SOLO en "conditions", en texto libre, igual que ya lo hace el catalogo existente. No existe una columna numerica de porcentaje - la insignia "Hasta X%" del beneficiario se calcula leyendo el patron "NN%" directamente de "conditions" (ver extractMaxDiscountPercent en src/lib/mia/discovery.ts). Escribir el porcentaje en texto normal (ej. "Descuento del 15% de consumo") es suficiente.
- "categoryText": la categoria tal cual la publica el benefactor (no se traduce ni se inventa) - la categoria MIA se asigna aparte, por comercio.
- "redemptionInstructions": como el beneficiario reclama el beneficio en la practica (ej. "Presenta tu carne de empleado, docente, estudiante o egresado de la USB Cali."). Para la mayoria de benefactores de tipo convenio/carne, esta instruccion es la misma para todos sus beneficios.
- "conditions", "validUntil", "address", "city": mismo estilo que ya usa el catalogo existente de este benefactor.',
  '[
    {"merchantName":"Sushi Green","title":"Sushi Green","category":"Gastronomía","conditions":"Somos el proveedor oficial de Sushi de los caleños. Descuento del 15% de consumo en nuestros productos. Descuento no acumulable con otras promociones que tenga vigente el restaurante.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali"},
    {"merchantName":"Chacalacas","title":"Chacalacas","category":"Gastronomía","conditions":"Gastronomía mexicana de vanguardia. Descuento del 15% de consumo en nuestros productos. Descuento no acumulable con otras promociones que tenga vigente el restaurante.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali"},
    {"merchantName":"Route 66","title":"Route 66","category":"Gastronomía","conditions":"Pub de rock con más de 13 años en el sur de Cali. 15% de descuento en compras; 15% de descuento + domicilio gratis en pedidos hechos desde la Universidad.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali"},
    {"merchantName":"Smart Fit","title":"Smart Fit","category":"Bienestar","conditions":"Cadena de gimnasios. Exoneración de inscripción; 50% de descuento en servicios médico-deportivos; fidelidad mínima 6 meses; Plan Black $104.900.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali, Colombia"},
    {"merchantName":"Hotel 122 Pance","title":"Hotel 122 Pance","category":"Bienestar","conditions":"Hotel que une diseño, tecnología y bienestar. 10% en alojamiento; 5-10% en planes románticos; 5% en SPA; 10% en terraza de eventos; 5% en bar (miércoles/jueves); descuento en restaurante.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali"},
    {"merchantName":"VIDAA S.A. (Estación de Servicio Shell)","title":"VIDAA S.A. (Estación de Servicio Shell)","category":"Bienestar","conditions":"Estación de servicio Shell. Descuento de $300 por galón en Súper, V-Power y Diésel, todos los días.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali"},
    {"merchantName":"Colegio Benalcázar","title":"Colegio Benalcázar","category":"Formación","conditions":"Educación primaria/secundaria con énfasis en idiomas. 30% de descuento en matrícula escolar (primer año); 10% de descuento en pensión (segundo año).","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali, Colombia"},
    {"merchantName":"Instituto Colombiano de Ballet Clásico (Incolballet)","title":"Instituto Colombiano de Ballet Clásico (Incolballet)","category":"Formación","conditions":"Formación en danza, fundada en 1978 en Cali. 20% de descuento en funciones presentando carné USB.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali, Colombia"},
    {"merchantName":"Alcaldía de Candelaria","title":"Alcaldía de Candelaria","category":"Convenios","conditions":"Pregrado 20%; Posgrado 20%; Educación continua 15% (válido únicamente en la seccional Cali)","redemptionInstructions":"Requiere carta laboral vigente o documento que soporte parentesco, presentada al momento de la matrícula.","city":"Cali, Colombia"},
    {"merchantName":"Clínica del Rayón","title":"Clínica del Rayón","category":"Bienestar","conditions":"Aseo y embellecimiento automotriz desde 1997. 15% de descuento en el total de la compra.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali, Colombia"},
    {"merchantName":"Plazuela Municipal","title":"Plazuela Municipal","category":"Gastronomía","conditions":"Reúne bajo un mismo concepto a Sushi Green, Chacalacas, Cilindro Municipal y La Trattorina. Descuento del 15% en dichos restaurantes.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali"},
    {"merchantName":"Época","title":"Época","category":"Gastronomía","conditions":"Bar clásico caleño, música de los años 60-90. 10% de descuento en toda la carta presentando carné empresarial.","redemptionInstructions":"Presenta tu carné de empleado, docente, estudiante o egresado de la USB Cali.","city":"Cali"}
  ]'::jsonb,
  p.id,
  'USB Cali',
  'Semilla inicial (BD 1.2.4): contrato de extraccion + 12 beneficios reales de USB Cali, benefactor de entrenamiento.'
FROM public.programs p WHERE p.name = 'USB Cali'
ON CONFLICT DO NOTHING;

-- 4) Madurez por benefactor (seccion 4): % de propuestas aprobadas sin correccion
--    se calcula al vuelo desde agent_proposals/agent_runs (no necesita tabla propia).
--    Solo se persiste la decision del CEO de marcarlo maduro.
ALTER TABLE "public"."benefactor_profile"
  ADD COLUMN IF NOT EXISTS "is_mature" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "marked_mature_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "marked_mature_by" "uuid";

COMMENT ON COLUMN "public"."benefactor_profile"."is_mature" IS 'DI-TECH-002 v5, seccion 4. Decision del CEO via boton "Marcar como maduro" - solo entonces sus lecciones GLOBALES se consolidan en una nueva version de agent_global_manual.';

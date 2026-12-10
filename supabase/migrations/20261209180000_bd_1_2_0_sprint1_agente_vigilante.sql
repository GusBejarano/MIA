-- BD 1.2.0 - Sprint 1, Entrega 1.2 "Agente vigilante"
--
-- Migracion consolidada (Fase 2, tras aprobacion de DI-TECH-002 v2 - PAUSA 1).
-- Todo aditivo - ninguna tabla ni fila existente se borra ni se reescribe.
-- Aplicar primero en mia-dev. Nunca en produccion sin aprobacion explicita (PAUSA 3).
--
-- Cubre, en orden:
--   1. benefactor_sources (S1-B1/B2 - fuentes del benefactor: pagina publica o documento cargado)
--   2. programs.review_frequency / review_active / last_reviewed_at (S1-B1 - programacion de revision)
--   3. benefactor_source_snapshots (S1-B3 - copia + hash de cada lectura de una fuente)
--   4. benefits.source_identity_key / verified_at / consecutive_absences / last_confirmed_source_id (S1-B5)
--   5. mia_categories + seed de las 16 categorias aprobadas (S1-B8)
--   6. category_equivalences + seed desde los datos reales de category_list (S1-B8)
--   7. merchants.mia_category_id / image_url / mia_category_set_by / mia_category_set_at + backfill (S1-B8)
--   8. agent_runs (S1-B7 - historial de ejecuciones del agente)
--   9. benefactor_profile (S1-B4 - perfil aprendido por benefactor)
--  10. agent_proposals (S1-B7 - propuestas pendientes de revision humana)
--
-- pg_trgm ya esta habilitada en mia-dev - no se vuelve a crear aqui.

-- 1. benefactor_sources ----------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."benefactor_sources" (
    "id" "uuid" DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "program_id" "uuid" NOT NULL REFERENCES "public"."programs"("id"),
    "mechanism" "text" NOT NULL,
    "url" "text",
    "storage_path" "text",
    "is_public" boolean DEFAULT false NOT NULL,
    "label" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "benefactor_sources_mechanism_check" CHECK (("mechanism" = ANY (ARRAY['pagina_publica'::"text", 'documento_cargado'::"text"])))
);

ALTER TABLE "public"."benefactor_sources" ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS "idx_benefactor_sources_program_id" ON "public"."benefactor_sources" USING "btree" ("program_id");

COMMENT ON TABLE "public"."benefactor_sources" IS 'De donde saca el agente vigilante la informacion de un benefactor (Convenio): una pagina publica (url) o un documento cargado (storage_path, bucket privado benefactor-sources). Nunca se borra una fuente - se inactiva (is_active = false).';
COMMENT ON COLUMN "public"."benefactor_sources"."is_public" IS 'Solo aplica a documento_cargado. Si es true, el beneficio generado a partir de esta fuente muestra el boton "Ver condiciones oficiales" (resuelve una URL firmada de Storage). Para pagina_publica el boton siempre se muestra, usando url directamente.';

-- 2. programs - programacion de revision ------------------------------------

ALTER TABLE "public"."programs"
    ADD COLUMN IF NOT EXISTS "review_frequency" "text" DEFAULT 'semanal' NOT NULL,
    ADD COLUMN IF NOT EXISTS "review_active" boolean DEFAULT true NOT NULL,
    ADD COLUMN IF NOT EXISTS "last_reviewed_at" timestamp with time zone;

ALTER TABLE "public"."programs"
    DROP CONSTRAINT IF EXISTS "programs_review_frequency_check";
ALTER TABLE "public"."programs"
    ADD CONSTRAINT "programs_review_frequency_check" CHECK (("review_frequency" = ANY (ARRAY['semanal'::"text", 'mensual'::"text"])));

COMMENT ON COLUMN "public"."programs"."review_active" IS 'Si es false, el agente vigilante no programa revisiones para este benefactor (se puede pausar sin borrar sus fuentes).';

-- 3. benefactor_source_snapshots ---------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."benefactor_source_snapshots" (
    "id" "uuid" DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "source_id" "uuid" NOT NULL REFERENCES "public"."benefactor_sources"("id"),
    "fetched_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "content_hash" "text" NOT NULL,
    "raw_content" "text",
    "fetch_error" "text"
);

ALTER TABLE "public"."benefactor_source_snapshots" ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS "idx_benefactor_source_snapshots_source_id" ON "public"."benefactor_source_snapshots" USING "btree" ("source_id", "fetched_at" DESC);

COMMENT ON TABLE "public"."benefactor_source_snapshots" IS 'Copia de cada lectura de una fuente, con su hash (sobre texto limpio para pagina_publica, sobre bytes crudos para documento_cargado). Permite detectar cambios sin llamar a la IA y mostrarle al analista que decia la fuente en cada fecha. fetch_error se llena (y content_hash/raw_content quedan null) si la lectura fallo.';

-- 4. benefits - identidad estable y verificacion ------------------------------

ALTER TABLE "public"."benefits"
    ADD COLUMN IF NOT EXISTS "source_identity_key" "text",
    ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone,
    ADD COLUMN IF NOT EXISTS "consecutive_absences" integer DEFAULT 0 NOT NULL,
    ADD COLUMN IF NOT EXISTS "last_confirmed_source_id" "uuid" REFERENCES "public"."benefactor_sources"("id");

CREATE UNIQUE INDEX IF NOT EXISTS "idx_benefits_source_identity_key" ON "public"."benefits" USING "btree" ("source_program_id", "source_identity_key") WHERE "source_identity_key" IS NOT NULL;

COMMENT ON COLUMN "public"."benefits"."source_identity_key" IS 'Clave estable (comercio resuelto + titulo normalizado) para que el agente reconozca "este beneficio ya existia" entre revisiones, aunque el formato de la fuente cambie. Null en beneficios cargados a mano, fuera del agente.';
COMMENT ON COLUMN "public"."benefits"."verified_at" IS 'Ultima vez que se confirmo este beneficio contra su fuente: al aprobar una propuesta, o cuando una revision lee la fuente sin cambios y el beneficio sigue presente (ver last_confirmed_source_id).';
COMMENT ON COLUMN "public"."benefits"."consecutive_absences" IS 'Revisiones consecutivas en que el beneficio no aparecio en su fuente. En 2, el agente propone inactivarlo (nunca automatico). Se resetea a 0 en cuanto vuelve a aparecer. No sube si alguna fuente del benefactor no se pudo leer esa revision.';

-- benefits.status ya incluye 'inactivo' desde BD 1.0.0 (benefits_status_check) - verificado que
-- la app y MIA ya lo excluyen en todo filtro beneficiario-facing (.eq("status","activo") en
-- src/lib/mia/businessSearch.ts y src/lib/mia/discovery.ts). No requiere cambio de esquema.

-- 5. mia_categories -----------------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."mia_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "name" "text" NOT NULL UNIQUE,
    "slug" "text" NOT NULL UNIQUE,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."mia_categories" ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."mia_categories" IS 'Vocabulario controlado de categorias ("Categoria MIA"), separado del texto libre que cada benefactor escribe en benefits.category (que nunca se reescribe). sort_order ordena el listado/filtros; "Otros" siempre al final.';

INSERT INTO "public"."mia_categories" ("name", "slug", "sort_order") VALUES
    ('Gastronomía', 'gastronomia', 1),
    ('Educación', 'educacion', 2),
    ('Salud', 'salud', 3),
    ('Belleza y bienestar', 'belleza-y-bienestar', 4),
    ('Moda', 'moda', 5),
    ('Deporte y actividad física', 'deporte-y-actividad-fisica', 6),
    ('Entretenimiento', 'entretenimiento', 7),
    ('Hogar', 'hogar', 8),
    ('Mascotas', 'mascotas', 9),
    ('Autos y motos', 'autos-y-motos', 10),
    ('Supermercados', 'supermercados', 11),
    ('Tecnología', 'tecnologia', 12),
    ('Viajes y turismo', 'viajes-y-turismo', 13),
    ('Servicios empresariales', 'servicios-empresariales', 14),
    ('Infantil', 'infantil', 15),
    ('Otros', 'otros', 999)
ON CONFLICT ("slug") DO NOTHING;

-- 6. category_equivalences -----------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."category_equivalences" (
    "id" "uuid" DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "program_id" "uuid" NOT NULL REFERENCES "public"."programs"("id"),
    "benefactor_category_text" "text" NOT NULL,
    "mia_category_id" "uuid" NOT NULL REFERENCES "public"."mia_categories"("id"),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    UNIQUE ("program_id", "benefactor_category_text")
);

ALTER TABLE "public"."category_equivalences" ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."category_equivalences" IS 'Traduce el texto de categoria de UN benefactor (program_id + texto normalizado, igual formato que benefits.category_list) a una Categoria MIA. Por benefactor, no global: dos benefactores que escriben "Convenios" pueden necesitar equivalencias distintas.';

-- Seed inicial: mapea los textos de categoria que YA existen hoy en benefits.category_list,
-- por benefactor, a su Categoria MIA aprobada. Cualquier texto que no aparezca en este mapa
-- (o cuyo comercio termine con categorias ambiguas) queda sin equivalencia y el comercio cae
-- en "Otros" en el backfill de la seccion 7 - nunca se asigna "Otros" aqui de forma explicita
-- salvo para los cajones genericos ya identificados (convenios, otros, otros servicios, retiro kupi).
WITH "category_map" ("token", "slug") AS (
    VALUES
        ('gastronomia', 'gastronomia'),
        ('educacion', 'educacion'),
        ('formacion', 'educacion'),
        ('salud', 'salud'),
        ('salud y belleza', 'belleza-y-bienestar'),
        ('bienestar', 'belleza-y-bienestar'),
        ('moda', 'moda'),
        ('acondicionamiento fisico', 'deporte-y-actividad-fisica'),
        ('deporte', 'deporte-y-actividad-fisica'),
        ('entretenimiento', 'entretenimiento'),
        ('recreacion', 'entretenimiento'),
        ('hogar', 'hogar'),
        ('hogar y construccion', 'hogar'),
        ('mascotas', 'mascotas'),
        ('autos y motos', 'autos-y-motos'),
        ('supermercado', 'supermercados'),
        ('supermercados', 'supermercados'),
        ('tecnologia', 'tecnologia'),
        ('hoteles y turismo', 'viajes-y-turismo'),
        ('servicios empresariales', 'servicios-empresariales'),
        ('infantil', 'infantil'),
        ('convenios', 'otros'),
        ('otros', 'otros'),
        ('otros servicios', 'otros'),
        ('retiro kupi', 'otros')
),
"real_tokens" AS (
    SELECT DISTINCT "b"."source_program_id" AS "program_id", "t"."token"
    FROM "public"."benefits" "b"
    CROSS JOIN LATERAL "unnest"("b"."category_list") AS "t"("token")
    WHERE "b"."source_program_id" IS NOT NULL
)
INSERT INTO "public"."category_equivalences" ("program_id", "benefactor_category_text", "mia_category_id")
SELECT "rt"."program_id", "rt"."token", "mc"."id"
FROM "real_tokens" "rt"
JOIN "category_map" "cm" ON "cm"."token" = "rt"."token"
JOIN "public"."mia_categories" "mc" ON "mc"."slug" = "cm"."slug"
ON CONFLICT ("program_id", "benefactor_category_text") DO NOTHING;

-- 7. merchants - categoria MIA y foto -------------------------------------------

ALTER TABLE "public"."merchants"
    ADD COLUMN IF NOT EXISTS "mia_category_id" "uuid" REFERENCES "public"."mia_categories"("id"),
    ADD COLUMN IF NOT EXISTS "image_url" "text",
    ADD COLUMN IF NOT EXISTS "mia_category_set_by" "uuid" REFERENCES "public"."admin_users"("id"),
    ADD COLUMN IF NOT EXISTS "mia_category_set_at" timestamp with time zone;

COMMENT ON COLUMN "public"."merchants"."mia_category_id" IS 'Categoria MIA real del comercio (Capa 2). Asignada automaticamente al aplicar BD 1.2.0 desde category_equivalences; "Otros" si no hubo equivalencia o si sus beneficios apuntaban a categorias distintas. Reclasificable a mano en /admin (deja registro en mia_category_set_by/at).';
COMMENT ON COLUMN "public"."merchants"."image_url" IS 'Foto del comercio. Si esta vacia, la app usa benefits.image_url del beneficio como respaldo (no hay hueco visual mientras se puebla).';

-- Backfill: cada comercio toma la Categoria MIA de sus beneficios via category_equivalences.
-- Si todos sus beneficios (considerando TODAS las categorias de cada uno) coinciden en una sola
-- Categoria MIA, se asigna esa. Si no hay ninguna equivalencia encontrada, o si apuntan a mas de
-- una Categoria MIA distinta, el comercio queda en "Otros".
WITH "benefit_categories" AS (
    SELECT "b"."merchant_id", "ce"."mia_category_id"
    FROM "public"."benefits" "b"
    CROSS JOIN LATERAL "unnest"("b"."category_list") AS "t"("token")
    JOIN "public"."category_equivalences" "ce"
        ON "ce"."program_id" = "b"."source_program_id" AND "ce"."benefactor_category_text" = "t"."token"
    WHERE "b"."merchant_id" IS NOT NULL
),
"merchant_category_counts" AS (
    SELECT "merchant_id", "mia_category_id",
           COUNT(*) OVER (PARTITION BY "merchant_id") AS "distinct_categories"
    FROM "benefit_categories"
    GROUP BY "merchant_id", "mia_category_id"
),
"merchant_single_category" AS (
    SELECT DISTINCT "merchant_id", "mia_category_id"
    FROM "merchant_category_counts"
    WHERE "distinct_categories" = 1
)
UPDATE "public"."merchants" "m"
SET "mia_category_id" = "msc"."mia_category_id"
FROM "merchant_single_category" "msc"
WHERE "m"."id" = "msc"."merchant_id" AND "m"."mia_category_id" IS NULL;

UPDATE "public"."merchants"
SET "mia_category_id" = (SELECT "id" FROM "public"."mia_categories" WHERE "slug" = 'otros')
WHERE "mia_category_id" IS NULL;

-- 8. agent_runs ------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."agent_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "program_id" "uuid" NOT NULL REFERENCES "public"."programs"("id"),
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "finished_at" timestamp with time zone,
    "status" "text" DEFAULT 'en_progreso' NOT NULL,
    "triggered_by" "text" NOT NULL,
    "sources_reviewed" integer DEFAULT 0 NOT NULL,
    "changes_detected" integer DEFAULT 0 NOT NULL,
    "proposals_created" integer DEFAULT 0 NOT NULL,
    "input_tokens" integer DEFAULT 0 NOT NULL,
    "output_tokens" integer DEFAULT 0 NOT NULL,
    "cost_usd" numeric(10,4) DEFAULT 0 NOT NULL,
    "error_detail" "text",
    CONSTRAINT "agent_runs_status_check" CHECK (("status" = ANY (ARRAY['en_progreso'::"text", 'completada'::"text", 'fallida'::"text", 'detenida_por_costo'::"text", 'detenida_por_tiempo'::"text"]))),
    CONSTRAINT "agent_runs_triggered_by_check" CHECK (("triggered_by" = ANY (ARRAY['programada'::"text", 'manual'::"text"])))
);

ALTER TABLE "public"."agent_runs" ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS "idx_agent_runs_program_id" ON "public"."agent_runs" USING "btree" ("program_id", "started_at" DESC);

COMMENT ON TABLE "public"."agent_runs" IS 'Historial de ejecuciones del agente vigilante (una por benefactor por corrida). cost_usd acumula el gasto real de Haiku/Sonnet de esa corrida - si al proyectar el siguiente paso superaria el tope de USD 0.50, la corrida se detiene con status=detenida_por_costo.';

-- 9. benefactor_profile -----------------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."benefactor_profile" (
    "id" "uuid" DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "program_id" "uuid" NOT NULL UNIQUE REFERENCES "public"."programs"("id"),
    "profile" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."benefactor_profile" ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."benefactor_profile" IS 'Lo que el agente aprendio de como este benefactor presenta su informacion. profile = {extraction_notes: texto <=2000 caracteres, known_patterns: {...}, correction_examples: hasta 10 items}. Se reescribe (no se le agrega sin limite) al resumirse periodicamente con correcciones humanas nuevas.';

-- 10. agent_proposals ---------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."agent_proposals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "run_id" "uuid" NOT NULL REFERENCES "public"."agent_runs"("id"),
    "program_id" "uuid" NOT NULL REFERENCES "public"."programs"("id"),
    "proposal_type" "text" NOT NULL,
    "benefit_id" "uuid" REFERENCES "public"."benefits"("id"),
    "merchant_id" "uuid" REFERENCES "public"."merchants"("id"),
    "proposed_data" "jsonb" NOT NULL,
    "previous_data" "jsonb",
    "confidence" "text" NOT NULL,
    "confidence_reason" "text",
    "source_snapshot_id" "uuid" NOT NULL REFERENCES "public"."benefactor_source_snapshots"("id"),
    "status" "text" DEFAULT 'pendiente' NOT NULL,
    "reviewed_by" "uuid" REFERENCES "public"."admin_users"("id"),
    "reviewed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_proposals_proposal_type_check" CHECK (("proposal_type" = ANY (ARRAY['nuevo'::"text", 'cambio'::"text", 'por_vencer'::"text", 'inactivar'::"text"]))),
    CONSTRAINT "agent_proposals_confidence_check" CHECK (("confidence" = ANY (ARRAY['alto'::"text", 'medio'::"text", 'bajo'::"text"]))),
    CONSTRAINT "agent_proposals_status_check" CHECK (("status" = ANY (ARRAY['pendiente'::"text", 'aprobada'::"text", 'corregida_y_aprobada'::"text", 'rechazada'::"text"])))
);

ALTER TABLE "public"."agent_proposals" ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS "idx_agent_proposals_status" ON "public"."agent_proposals" USING "btree" ("status", "program_id");

COMMENT ON TABLE "public"."agent_proposals" IS 'Lo unico que el agente escribe directo - nunca toca benefits/merchants el mismo. Un humano aprueba (actualiza/crea el beneficio real), corrige y aprueba, o rechaza. por_vencer no modifica el beneficio al aprobarse: crea una tarea en admin_tasks/admin_task_benefits para que alguien gestione la renovacion.';

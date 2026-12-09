-- BD 1.1.0 - Sprint 1, Entrega 1.1 "Estabilizar y base"
--
-- Migracion consolidada (S1-A7). Cubre, en orden:
--   1. policy_acceptances (S1-A1 - historial de aceptacion de politica, insert-only, nunca se sobreescribe)
--   2. ai_failures (S1-A4 - registro de fallas de IA para el panel /admin/alertas)
--   3. Seeds en app_settings: policy_version, mia_query_limit, mia_query_cooldown_hours
--   4. users.mia_query_count_in_window / mia_query_last_at (S1-A3 - limite de consultas a MIA)
--   5. benefits.benefit_type (S1-A6 - taxonomia de tipos de beneficio) + backfill
--   6. events_event_type_check ampliado con los 5 eventos nuevos de funnel (S1-A5)
--   7. get_category_coverage / search_benefits_by_title_similarity - excluyen beneficios vencidos (S1-A2)
--   8. benefactor_city_coverage (vista materializada) - recreada con el mismo filtro de vencidos
--
-- Aplicar primero en mia-dev. Nunca en produccion sin aprobacion explicita (PAUSA 1, DI-DEL-002).
-- No borra nada - todo es aditivo o reemplazo de funcion/vista con el mismo contrato.

-- 1. policy_acceptances --------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."policy_acceptances" (
    "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "user_id" "uuid" NOT NULL REFERENCES "public"."users"("id"),
    "policy_version" "text" NOT NULL,
    "accepted_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."policy_acceptances" ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."policy_acceptances" IS 'Historial de aceptacion de la politica de tratamiento de datos. Insert-only - nunca se actualiza ni se borra una fila existente, cada nueva version aceptada agrega una fila nueva.';

-- 2. ai_failures ----------------------------------------------------------

CREATE TABLE IF NOT EXISTS "public"."ai_failures" (
    "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "error_type" "text" NOT NULL,
    "detail" "text"
);

ALTER TABLE "public"."ai_failures" ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."ai_failures" IS 'Registro de fallas al llamar a la IA (Anthropic) desde /api/mia, para el panel /admin/alertas. No bloqueante - una falla al insertar aqui nunca debe tumbar la respuesta al usuario.';

-- 3. Seeds en app_settings -------------------------------------------------

INSERT INTO "public"."app_settings" ("key", "value")
VALUES
    ('policy_version', '1.0'),
    ('mia_query_limit', '10'),
    ('mia_query_cooldown_hours', '2')
ON CONFLICT ("key") DO NOTHING;

-- 4. Limite de consultas a MIA (users) -------------------------------------

ALTER TABLE "public"."users"
    ADD COLUMN IF NOT EXISTS "mia_query_count_in_window" integer DEFAULT 0 NOT NULL,
    ADD COLUMN IF NOT EXISTS "mia_query_last_at" timestamp with time zone;

COMMENT ON COLUMN "public"."users"."mia_query_count_in_window" IS 'Consultas a MIA consumidas en la ventana actual (se reinicia al vencer el enfriamiento de mia_query_cooldown_hours contado desde mia_query_last_at). Ver checkAndConsumeMiaQuery en src/lib/mia/store.ts.';
COMMENT ON COLUMN "public"."users"."mia_query_last_at" IS 'Momento de la ultima consulta que agoto el paquete - ancla el reloj del enfriamiento. Un intento bloqueado NUNCA actualiza esta columna (si lo hiciera, el desbloqueo se corre indefinidamente).';

-- 5. benefits.benefit_type (S1-A6) ------------------------------------------

ALTER TABLE "public"."benefits"
    ADD COLUMN IF NOT EXISTS "benefit_type" "text";

-- Backfill: el unico tipo activo hoy en el admin es "descuento_porcentual".
-- Se asigna a todo beneficio cuyas condiciones en texto libre mencionen un
-- "N%" (mismo criterio que extractMaxDiscountPercent en src/lib/mia/discovery.ts).
-- El resto queda "por_clasificar" - bucket explicito para no inventar una
-- clasificacion que nadie confirmo todavia (ver DI-DEL-002 para la propuesta
-- completa de los 7 tipos, ninguno de los otros 6 se usa aun).
UPDATE "public"."benefits"
SET "benefit_type" = CASE
    WHEN "conditions" ~ '[0-9]{1,3}\s*%' THEN 'descuento_porcentual'
    ELSE 'por_clasificar'
END
WHERE "benefit_type" IS NULL;

ALTER TABLE "public"."benefits"
    ALTER COLUMN "benefit_type" SET NOT NULL,
    ALTER COLUMN "benefit_type" SET DEFAULT 'por_clasificar';

ALTER TABLE "public"."benefits"
    ADD CONSTRAINT "benefits_benefit_type_check" CHECK (("benefit_type" = ANY (ARRAY[
        'descuento_porcentual'::"text",
        'descuento_monto_fijo'::"text",
        'dos_por_uno'::"text",
        'producto_gratis'::"text",
        'envio_gratis'::"text",
        'acceso_exclusivo'::"text",
        'otro'::"text",
        'por_clasificar'::"text"
    ])));

COMMENT ON COLUMN "public"."benefits"."benefit_type" IS 'Tipo de beneficio. Solo "descuento_porcentual" es seleccionable desde el admin hoy (S1-A6) - los demas valores (salvo por_clasificar, bucket de backfill) estan en el modelo pero sin nombre confirmado por producto, ver DI-DEL-002.';

-- 6. Eventos de funnel nuevos (S1-A5) ----------------------------------------

ALTER TABLE "public"."events"
    DROP CONSTRAINT "events_event_type_check";

ALTER TABLE "public"."events"
    ADD CONSTRAINT "events_event_type_check" CHECK (("event_type" = ANY (ARRAY[
        'onboarding_started'::"text",
        'onboarding_completed'::"text",
        'benefit_shown'::"text",
        'benefit_clicked'::"text",
        'session_returned'::"text",
        'session_started'::"text",
        'feedback_given'::"text",
        'city_interest_declared'::"text",
        'city_detected'::"text",
        'location_permission_granted'::"text",
        'business_search_miss'::"text",
        'business_search_out_of_city'::"text",
        'registro_iniciado'::"text",
        'registro_completo'::"text",
        'consulta_mia'::"text",
        'limite_mia_alcanzado'::"text",
        'busqueda_sin_resultado'::"text"
    ])));

-- 7. Filtro de vencidos en las funciones SQL (S1-A2) --------------------------

CREATE OR REPLACE FUNCTION "public"."get_category_coverage"("program_ids" "uuid"[], "target_city" "text") RETURNS TABLE("category_value" "text", "category_label" "text", "benefit_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select cat, mode() within group (order by cat_display), count(*)
  from public.benefits b
  cross join lateral unnest(b.category_list, b.display_category_list) as t(cat, cat_display)
  where b.status = 'activo'
    and (b.valid_until is null or b.valid_until >= current_date)
    and b.source_program_id = any(program_ids)
    and b.city_list @> array[public.resolve_city_key(target_city)]
  group by cat
  order by count(*) desc;
$$;

CREATE OR REPLACE FUNCTION "public"."search_benefits_by_title_similarity"("search_text" "text", "min_similarity" real DEFAULT 0.35, "match_limit" integer DEFAULT 10) RETURNS TABLE("id" "uuid", "title" "text", "source_program_id" "uuid", "city" "text", "similarity_score" real)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    b.id,
    b.title,
    b.source_program_id,
    b.city,
    similarity(lower(b.title), lower(search_text)) as similarity_score
  from public.benefits b
  where b.status = 'activo'
    and (b.valid_until is null or b.valid_until >= current_date)
    and similarity(lower(b.title), lower(search_text)) >= min_similarity
  order by similarity_score desc
  limit match_limit;
$$;

-- 8. benefactor_city_coverage (vista materializada) - recreada con el mismo filtro --
--
-- Postgres no permite ALTER sobre el cuerpo de una vista materializada, hay
-- que recrearla. Limitacion conocida, ya documentada antes de esta migracion:
-- esta vista solo se refresca por trigger cuando se inserta/actualiza/borra
-- una fila de benefits o city_regions - NO por el simple paso del tiempo. Un
-- beneficio puede "vencer" sin que nadie edite su fila, y hasta que eso pase
-- esta vista (y por lo tanto get_benefactor_coverage/get_city_coverage, que
-- solo alimentan contadores/chips agregados) puede seguir contandolo un rato.
-- Los listados reales que ve el usuario (discovery.ts, businessSearch.ts) NO
-- dependen de esta vista y ya filtran vencidos directamente contra benefits.

DROP MATERIALIZED VIEW "public"."benefactor_city_coverage";

CREATE MATERIALIZED VIEW "public"."benefactor_city_coverage" AS
 SELECT "b"."source_program_id",
    "z"."city",
    "min"("z"."city_display") AS "city_display",
    "count"(*) AS "benefit_count"
   FROM ("public"."benefits" "b"
     CROSS JOIN LATERAL UNNEST("b"."city_list", "b"."display_city_list") "z"("city", "city_display"))
  WHERE ("b"."status" = 'activo'::"text")
    AND ("b"."valid_until" IS NULL OR "b"."valid_until" >= CURRENT_DATE)
  GROUP BY "b"."source_program_id", "z"."city"
  WITH NO DATA;

CREATE UNIQUE INDEX "idx_benefactor_city_coverage_pk" ON "public"."benefactor_city_coverage" USING "btree" ("source_program_id", "city");

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefactor_city_coverage" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefactor_city_coverage" TO "authenticated";
GRANT ALL ON TABLE "public"."benefactor_city_coverage" TO "service_role";

REFRESH MATERIALIZED VIEW "public"."benefactor_city_coverage";

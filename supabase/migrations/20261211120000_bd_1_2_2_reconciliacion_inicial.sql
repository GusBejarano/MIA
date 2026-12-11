-- BD 1.2.2 - Reconciliacion inicial y vista previa (ajuste de producto a la
-- Entrega 1.2, diagnostico en vivo con USB Cali: 96 beneficios activos, 0 con
-- source_identity_key, asi que las 96 propuestas de la primera corrida salieron
-- todas "nuevo" - el agente no tenia como reconocer el catalogo cargado a mano).
--
-- Un benefactor con beneficios activos sin source_identity_key hace que su
-- proxima revision sea una "reconciliacion": en vez de comparar por identidad
-- exacta, empareja cada hallazgo contra el catalogo existente por comercio +
-- titulo (pg_trgm), con Haiku como segunda opinion en los casos ambiguos.

ALTER TABLE "public"."agent_proposals" DROP CONSTRAINT "agent_proposals_proposal_type_check";
ALTER TABLE "public"."agent_proposals" ADD CONSTRAINT "agent_proposals_proposal_type_check"
  CHECK (("proposal_type" = ANY (ARRAY['nuevo'::"text", 'cambio'::"text", 'por_vencer'::"text", 'inactivar'::"text", 'confirmar'::"text"])));

COMMENT ON CONSTRAINT "agent_proposals_proposal_type_check" ON "public"."agent_proposals" IS 'confirmar (BD 1.2.2): resultado de una reconciliacion inicial donde el hallazgo coincide con un beneficio existente sin ningun cambio - se aprueba para fijarle source_identity_key/verified_at, nunca cambia contenido.';

ALTER TABLE "public"."agent_proposals" DROP CONSTRAINT "agent_proposals_status_check";
ALTER TABLE "public"."agent_proposals" ADD CONSTRAINT "agent_proposals_status_check"
  CHECK (("status" = ANY (ARRAY['pendiente'::"text", 'aprobada'::"text", 'corregida_y_aprobada'::"text", 'rechazada'::"text", 'reemplazada'::"text"])));

COMMENT ON CONSTRAINT "agent_proposals_status_check" ON "public"."agent_proposals" IS 'reemplazada (BD 1.2.2): propuestas pendientes de antes de que su benefactor entrara en modo reconciliacion - se marcan asi (nunca se borran) al arrancar la reconciliacion, no cuentan como pendientes.';

-- Emparejamiento difuso (comercio + titulo, pg_trgm) contra beneficios activos
-- del benefactor que todavia no tienen source_identity_key. Devuelve hasta 5
-- candidatos para que la capa de aplicacion decida sola (similitud alta en
-- ambos campos) o le pida una segunda opinion a Haiku (similitud ambigua).
-- Distinta de find_absent_benefit_match (esa es para la regla de ausencias,
-- solo beneficios que ya llevan alguna ausencia detectada; esta es para la
-- reconciliacion inicial, beneficios sin source_identity_key todavia).
CREATE OR REPLACE FUNCTION "public"."find_reconciliation_match"(
    "p_program_id" "uuid",
    "p_merchant_name" "text",
    "p_title" "text",
    "p_min_similarity" real DEFAULT 0.3
) RETURNS TABLE(
    "id" "uuid",
    "merchant_id" "uuid",
    "title" "text",
    "merchant_name" "text",
    "merchant_similarity" real,
    "title_similarity" real,
    "combined_score" real
)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    b.id,
    b.merchant_id,
    b.title,
    m.name as merchant_name,
    similarity(lower(m.name), lower(p_merchant_name)) as merchant_similarity,
    similarity(lower(b.title), lower(p_title)) as title_similarity,
    (similarity(lower(m.name), lower(p_merchant_name)) * 0.6
      + similarity(lower(b.title), lower(p_title)) * 0.4) as combined_score
  from public.benefits b
  join public.merchants m on m.id = b.merchant_id
  where b.source_program_id = p_program_id
    and b.status = 'activo'
    and b.source_identity_key is null
    and similarity(lower(m.name), lower(p_merchant_name)) >= p_min_similarity
  order by combined_score desc
  limit 5;
$$;

REVOKE ALL ON FUNCTION "public"."find_reconciliation_match"("uuid", "text", "text", real) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."find_reconciliation_match"("uuid", "text", "text", real) TO "service_role";

-- BD 1.2.0 - parche adicional (S1-B5): funcion de coincidencia difusa por comercio,
-- usada por el agente vigilante para no proponer "nuevo + ausente" cuando el
-- benefactor solo reformulo el mismo beneficio (DI-TECH-002 v2 seccion 4, paso 3,
-- ajuste 8). Distinta de search_benefits_by_title_similarity (esa es global, para
-- busqueda de MIA; esta se acota a un comercio y solo a beneficios activos que ya
-- llevan al menos una ausencia detectada).

CREATE OR REPLACE FUNCTION "public"."find_absent_benefit_match"(
    "p_merchant_id" "uuid",
    "p_title" "text",
    "p_min_similarity" real DEFAULT 0.5
) RETURNS TABLE("id" "uuid", "title" "text", "similarity_score" real)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    b.id,
    b.title,
    similarity(lower(b.title), lower(p_title)) as similarity_score
  from public.benefits b
  where b.merchant_id = p_merchant_id
    and b.status = 'activo'
    and b.consecutive_absences > 0
    and similarity(lower(b.title), lower(p_title)) >= p_min_similarity
  order by similarity_score desc
  limit 1;
$$;

REVOKE ALL ON FUNCTION "public"."find_absent_benefit_match"("uuid", "text", real) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."find_absent_benefit_match"("uuid", "text", real) TO "service_role";

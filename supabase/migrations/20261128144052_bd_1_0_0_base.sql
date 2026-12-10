-- ============================================================
-- MIA / Descuentos Inteligentes -- Base de datos 1.0.0
--
-- Primera version VERSIONADA y completa del esquema real de produccion
-- (proyecto Supabase dgyxrccimhgwzlshrhvv), extraida en solo lectura el
-- 2026-11-28 (Sprint 0, item S0-02) con pg_dump 17.12 contra Postgres
-- 17.11 real, via el pooler de sesion (la conexion directa IPv6 no
-- resuelve desde esta red).
--
-- Resuelve el hallazgo R6 de DI-TECH-001 ("esquema no reproducible"):
-- hasta esta version, 6 objetos vivian solo en el dashboard de
-- Supabase sin ningun archivo de migracion (merchants,
-- benefit_location_links, admin_tasks, admin_task_benefits,
-- benefit_audit_log, la vista benefit_audit_status), mas el modelo de
-- NIT (2026-10-16) y el trigger de cobertura desde sedes + la llave
-- foranea de ciudad (2026-10-18) -- ver docs/BD-CAMBIOS.md para el
-- detalle de cada uno con su efecto y como revertirlo.
--
-- Fidelidad, no correccion (regla explicita del Sprint 0): este
-- archivo reproduce el esquema TAL COMO ESTA en produccion, incluidos
-- sus defectos conocidos (ej. city_regions sin RLS). Los defectos
-- quedan anotados en el informe DI-DEL-001 para sprints futuros, no
-- se corrigen aqui.
--
-- Solo esquema "public" -- auth/storage/extensions/etc. ya los crea
-- Supabase automaticamente en cualquier proyecto nuevo, no hace falta
-- reproducirlos.
--
-- Transformaciones aplicadas sobre el pg_dump crudo (mismo criterio
-- que usa "supabase db dump", aplicado a mano porque esta maquina no
-- tiene Docker/Podman -- ver DI-DEL-001):
--   - CREATE SCHEMA/TABLE/SEQUENCE -> + IF NOT EXISTS (idempotente)
--   - CREATE VIEW/FUNCTION/TRIGGER -> CREATE OR REPLACE (idempotente)
--   - CREATE EXTENSION para btree_gist/pg_trgm/unaccent agregado a
--     mano (pg_dump con --schema=public no las emite; confirmado por
--     consulta directa que las 3 viven en el esquema "public")
--   - search_path de sesion cambiado de '' a 'public' (pg_dump lo deja
--     vacio por determinismo, pero normalize_city_list() usa
--     'unaccent'::regdictionary sin calificar esquema - al crearse
--     benefits/benefit_locations con columnas generadas STORED, esa
--     funcion se "inlinea" y necesita resolver unaccent de inmediato)
--   - Los 12 ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" quedan
--     comentados: el rol con el que se aplica esta migracion no tiene
--     permiso para alterar privilegios por defecto de otro rol, y
--     cualquier proyecto Supabase nuevo (como mia-dev) ya trae su
--     propio equivalente de fabrica - no hace falta recrearlo
-- Ninguno de estos 3 ajustes cambia el comportamiento de produccion -
-- son solo lo necesario para que este archivo se pueda re-aplicar tal
-- cual contra una base nueva vacia (verificado end-to-end contra
-- mia-dev el 2026-11-28).
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "btree_gist" WITH SCHEMA "public";
CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "public";
CREATE EXTENSION IF NOT EXISTS "unaccent" WITH SCHEMA "public";

--
-- PostgreSQL database dump
--


-- Dumped from database version 17.11
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
-- pg_dump deja esto en '' por seguridad/determinismo (todo el resto del
-- archivo ya viene calificado con "public".). Se cambia a 'public' a mano
-- porque el cuerpo de normalize_city_list() usa 'unaccent'::regdictionary
-- sin calificar - al crear benefits/benefit_locations (columnas generadas
-- STORED), Postgres intenta resolverlo de inmediato durante el "inlining"
-- de la funcion SQL, y con search_path='' no encuentra el diccionario de
-- texto del extension unaccent. No es una correccion del esquema de
-- produccion (ahi nunca se re-ejecuta este archivo completo de una sola
-- vez) - es necesario solo para que este archivo se pueda re-aplicar tal
-- cual contra una base nueva vacia.
SELECT pg_catalog.set_config('search_path', 'public', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS "public";


--
-- Name: SCHEMA "public"; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA "public" IS 'standard public schema';


--
-- Name: check_benefit_city_coverage(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."check_benefit_city_coverage"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  unmapped text[];
begin
  if new.status = 'activo' then
    select array_agg(distinct tok)
    into unmapped
    from unnest(public.normalize_city_list(new.city)) as tok
    where not exists (
      select 1 from public.city_regions cd
      where cd.city = tok or cd.department = tok or cd.country = tok
    );

    if unmapped is not null then
      raise exception
        'Beneficio "%": la(s) zona(s) % no existen en city_regions (ni como ciudad, ni departamento, ni pais). Agrega la fila correspondiente a city_regions, o corrige el campo city si fue un error de tipeo, antes de guardarlo como activo.',
        new.title, array_to_string(unmapped, ', ');
    end if;

    if public.normalize_city_list(new.city) = array['colombia']
       and coalesce(new.delivery_mode, '') <> 'online'
       and coalesce(new.coverage_confidence, '') <> 'confirmada' then
      raise notice
        'Beneficio "%": cobertura "Colombia" sin confirmar (delivery_mode=%, coverage_confidence=%) - se guarda como pendiente_revision en vez de activo.',
        new.title, coalesce(new.delivery_mode, 'null'), coalesce(new.coverage_confidence, 'null');
      new.status := 'pendiente_revision';
    end if;
  end if;
  return new;
end;
$$;


--
-- Name: city_scope_keys("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."city_scope_keys"("resolved_city" "text") RETURNS "text"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select array_remove(array[
    resolved_city,
    (select department from public.city_regions where city = resolved_city),
    (select country from public.city_regions where city = resolved_city)
  ], null);
$$;


--
-- Name: compute_age_range(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."compute_age_range"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  edad int;
begin
  if new.birth_date is null then
    return new;
  end if;
  edad := extract(year from age(current_date, new.birth_date));
  new.age_range := case
    when edad < 25 then 'Menor de 25'
    when edad between 25 and 35 then '25 a 35'
    when edad between 36 and 50 then '36 a 50'
    when edad between 51 and 65 then '51 a 65'
    else 'Más de 65'
  end;
  return new;
end;
$$;


--
-- Name: display_category_list("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."display_category_list"("raw" "text") RETURNS "text"[]
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select coalesce(
    array_agg(trim(piece) order by ord)
      filter (where trim(piece) <> ''),
    array[]::text[]
  )
  from unnest(string_to_array(coalesce(raw, ''), ',')) with ordinality as t(piece, ord);
$$;


--
-- Name: display_city_list("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."display_city_list"("raw" "text") RETURNS "text"[]
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select coalesce(
    array_agg(trim(piece) order by ord)
      filter (where trim(piece) <> ''
        and lower(unaccent('unaccent'::regdictionary, trim(piece))) <> 'colombia'),
    array[]::text[]
  )
  from unnest(string_to_array(coalesce(raw, ''), ',')) with ordinality as t(piece, ord);
$$;


--
-- Name: epoch_seconds(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."epoch_seconds"("ts" timestamp with time zone) RETURNS numeric
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select extract(epoch from ts)::numeric;
$$;


--
-- Name: get_benefactor_coverage("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."get_benefactor_coverage"("target_city" "text") RETURNS TABLE("source_program_id" "uuid", "benefit_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select v.source_program_id, v.benefit_count
  from public.benefactor_city_coverage v
  where v.city = public.resolve_city_key(target_city);
$$;


--
-- Name: get_category_coverage("uuid"[], "text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."get_category_coverage"("program_ids" "uuid"[], "target_city" "text") RETURNS TABLE("category_value" "text", "category_label" "text", "benefit_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select cat, mode() within group (order by cat_display), count(*)
  from public.benefits b
  cross join lateral unnest(b.category_list, b.display_category_list) as t(cat, cat_display)
  where b.status = 'activo'
    and b.source_program_id = any(program_ids)
    and b.city_list @> array[public.resolve_city_key(target_city)]
  group by cat
  order by count(*) desc;
$$;


--
-- Name: get_city_coverage(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."get_city_coverage"() RETURNS TABLE("city_value" "text", "city_label" "text", "benefit_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select v.city, min(v.city_display), sum(v.benefit_count)
  from public.benefactor_city_coverage v
  group by v.city
  order by sum(v.benefit_count) desc;
$$;


--
-- Name: merge_merchants("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."merge_merchants"("p_from" "uuid", "p_into" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_ben int;
  v_loc int;
begin
  if p_from = p_into then
    raise exception 'No se puede fusionar un comercio consigo mismo';
  end if;
  if not exists (select 1 from public.merchants where id = p_from and merged_into is null) then
    raise exception 'El comercio origen no existe o ya fue fusionado';
  end if;
  if not exists (select 1 from public.merchants where id = p_into and merged_into is null) then
    raise exception 'El comercio destino no existe o ya fue fusionado';
  end if;

  update public.benefits           set merchant_id = p_into where merchant_id = p_from;
  get diagnostics v_ben = row_count;
  update public.benefit_locations  set merchant_id = p_into where merchant_id = p_from;
  get diagnostics v_loc = row_count;
  update public.merchants          set merged_into = p_into  where id = p_from;

  return jsonb_build_object('beneficios_movidos', v_ben, 'sedes_movidas', v_loc);
end;
$$;


--
-- Name: normalize_category_list("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."normalize_category_list"("raw" "text") RETURNS "text"[]
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select coalesce(
    array_agg(lower(unaccent('unaccent'::regdictionary, trim(piece))) order by ord)
      filter (where trim(piece) <> ''),
    array[]::text[]
  )
  from unnest(string_to_array(coalesce(raw, ''), ',')) with ordinality as t(piece, ord);
$$;


--
-- Name: normalize_city_list("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."normalize_city_list"("raw" "text") RETURNS "text"[]
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select coalesce(
    array_agg(lower(unaccent('unaccent'::regdictionary, trim(piece))) order by ord)
      filter (where trim(piece) <> ''
        and lower(unaccent('unaccent'::regdictionary, trim(piece))) <> 'colombia'),
    array[]::text[]
  )
  from unnest(string_to_array(coalesce(raw, ''), ',')) with ordinality as t(piece, ord);
$$;


--
-- Name: recompute_benefit_city_from_sedes("uuid"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."recompute_benefit_city_from_sedes"("p_benefit_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_text text;
begin
  select string_agg(r.display_name, ', ' order by c.n desc, r.display_name)
    into v_text
  from (
    select l.city, count(*) as n
    from public.benefit_location_links k
    join public.benefit_locations l on l.id = k.location_id
    where k.benefit_id = p_benefit_id
      and l.city is not null
    group by l.city
  ) c
  join public.city_regions r on r.city = c.city;

  if v_text is not null then
    update public.benefits
       set city = v_text,
           updated_at = now()
     where id = p_benefit_id
       and city is distinct from v_text;
  end if;
end;
$$;


--
-- Name: refresh_benefactor_city_coverage(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."refresh_benefactor_city_coverage"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  refresh materialized view public.benefactor_city_coverage;
  return null;
end;
$$;


--
-- Name: report_descuentos_multi_benefactor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."report_descuentos_multi_benefactor"() RETURNS TABLE("descuento" "text", "numero_benefactores" bigint, "benefactores" "text")
    LANGUAGE "sql" STABLE
    AS $$
  select
    lower(trim(b.title))                              as descuento,
    count(distinct p.name)                             as numero_benefactores,
    string_agg(distinct p.name, ', ' order by p.name)  as benefactores
  from public.benefits b
  join public.programs p on p.id = b.source_program_id
  group by lower(trim(b.title))
  having count(distinct p.name) > 1
  order by numero_benefactores desc;
$$;


--
-- Name: report_exposicion_vs_calificacion(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."report_exposicion_vs_calificacion"("top_n" integer DEFAULT 20) RETURNS TABLE("titulo" "text", "veces_mostrado" bigint, "veces_calificado" bigint, "pct_calificado" numeric, "promedio_calificacion" numeric)
    LANGUAGE "sql" STABLE
    AS $$
  with exposiciones as (
    select benefit_id, count(*) as veces_mostrado
    from public.benefit_exposures
    group by benefit_id
  ),
  calificaciones as (
    select benefit_id, count(*) as veces_calificado, avg(rating) as promedio_calificacion
    from public.benefit_ratings
    group by benefit_id
  )
  select
    b.title as titulo,
    e.veces_mostrado,
    coalesce(c.veces_calificado, 0) as veces_calificado,
    round(100.0 * coalesce(c.veces_calificado, 0) / nullif(e.veces_mostrado, 0), 1) as pct_calificado,
    round(coalesce(c.promedio_calificacion, 0)::numeric, 1) as promedio_calificacion
  from exposiciones e
  join public.benefits b on b.id = e.benefit_id
  left join calificaciones c on c.benefit_id = e.benefit_id
  order by e.veces_mostrado desc
  limit top_n;
$$;


--
-- Name: report_relaciones_declaradas(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."report_relaciones_declaradas"() RETURNS TABLE("benefactor" "text", "usuarios_unicos" bigint)
    LANGUAGE "sql" STABLE
    AS $$
  select
    p.name as benefactor,
    count(distinct up.user_id) as usuarios_unicos
  from public.user_programs up
  join public.programs p on p.id = up.program_id
  group by p.name
  order by usuarios_unicos desc;
$$;


--
-- Name: report_tiempo_navegacion(integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."report_tiempo_navegacion"("dias" integer DEFAULT 7, "top_n" integer DEFAULT 20) RETURNS TABLE("user_id" "uuid", "whatsapp_number" "text", "numero_rachas" bigint, "minutos_totales_estimados" numeric, "minutos_promedio_por_racha" numeric, "ultima_actividad" timestamp without time zone)
    LANGUAGE "sql" STABLE
    AS $$
  with eventos_con_marca as (
    select
      e.user_id,
      e.occurred_at,
      case
        when lag(e.occurred_at) over (partition by e.user_id order by e.occurred_at) is null
          or e.occurred_at - lag(e.occurred_at) over (partition by e.user_id order by e.occurred_at) > interval '30 minutes'
        then 1 else 0
      end as inicia_racha_nueva
    from public.events e
    where e.occurred_at >= now() - (dias || ' days')::interval
  ),
  rachas as (
    select
      user_id,
      occurred_at,
      sum(inicia_racha_nueva) over (partition by user_id order by occurred_at) as racha_id
    from eventos_con_marca
  ),
  duracion_por_racha as (
    select
      user_id,
      racha_id,
      min(occurred_at) as inicio,
      max(occurred_at) as fin,
      extract(epoch from (max(occurred_at) - min(occurred_at))) / 60.0 as minutos
    from rachas
    group by user_id, racha_id
  )
  select
    d.user_id,
    u.whatsapp_number,
    count(*)                                        as numero_rachas,
    round(sum(d.minutos)::numeric, 1)               as minutos_totales_estimados,
    round(avg(d.minutos)::numeric, 1)               as minutos_promedio_por_racha,
    max(d.fin) at time zone 'America/Bogota'        as ultima_actividad
  from duracion_por_racha d
  join public.users u on u.id = d.user_id
  group by d.user_id, u.whatsapp_number
  order by minutos_totales_estimados desc
  limit top_n;
$$;


--
-- Name: report_uso_por_edad_decada(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."report_uso_por_edad_decada"("dias" integer DEFAULT 30) RETURNS TABLE("rango_edad" "text", "usuarios_activos" bigint, "total_visitas" bigint, "visitas_promedio" numeric)
    LANGUAGE "sql" STABLE
    AS $$
  with activos as (
    select e.user_id, count(*) as visitas
    from public.events e
    where e.event_type = 'session_started'
      and e.occurred_at >= now() - (dias || ' days')::interval
    group by e.user_id
  ),
  con_edad as (
    select
      a.user_id,
      a.visitas,
      case
        when u.birth_date is null then null
        else (extract(year from age(current_date, u.birth_date))::int / 10) * 10
      end as decada
    from activos a
    join public.users u on u.id = a.user_id
  )
  select
    case
      when decada is null then 'Sin especificar'
      else decada::text || '-' || (decada + 9)::text
    end                                as rango_edad,
    count(distinct user_id)            as usuarios_activos,
    sum(visitas)                       as total_visitas,
    round(avg(visitas)::numeric, 1)    as visitas_promedio
  from con_edad
  group by decada
  order by decada nulls last;
$$;


--
-- Name: report_uso_por_genero(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."report_uso_por_genero"("dias" integer DEFAULT 30) RETURNS TABLE("genero" "text", "usuarios_activos" bigint, "total_visitas" bigint, "visitas_promedio" numeric)
    LANGUAGE "sql" STABLE
    AS $$
  with activos as (
    select e.user_id, count(*) as visitas
    from public.events e
    where e.event_type = 'session_started'
      and e.occurred_at >= now() - (dias || ' days')::interval
    group by e.user_id
  )
  select
    coalesce(u.gender, 'Sin especificar')  as genero,
    count(distinct a.user_id)              as usuarios_activos,
    sum(a.visitas)                         as total_visitas,
    round(avg(a.visitas)::numeric, 1)      as visitas_promedio
  from activos a
  join public.users u on u.id = a.user_id
  group by coalesce(u.gender, 'Sin especificar')
  order by usuarios_activos desc;
$$;


--
-- Name: report_usuarios_activos(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."report_usuarios_activos"("dias" integer DEFAULT 7) RETURNS TABLE("user_id" "uuid", "whatsapp_number" "text", "numero_visitas" bigint, "primera_visita" timestamp without time zone, "ultima_visita" timestamp without time zone)
    LANGUAGE "sql" STABLE
    AS $$
  select
    e.user_id,
    u.whatsapp_number,
    count(*)                                          as numero_visitas,
    min(e.occurred_at) at time zone 'America/Bogota'  as primera_visita,
    max(e.occurred_at) at time zone 'America/Bogota'  as ultima_visita
  from public.events e
  join public.users u on u.id = e.user_id
  where e.event_type = 'session_started'
    and e.occurred_at >= now() - (dias || ' days')::interval
  group by e.user_id, u.whatsapp_number
  order by numero_visitas desc;
$$;


--
-- Name: resolve_city_key("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."resolve_city_key"("target_city" "text") RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce(
    (select v.city from public.benefactor_city_coverage v
      where v.city = lower(unaccent('unaccent'::regdictionary, trim(target_city))) limit 1),
    (select v.city from public.benefactor_city_coverage v
      where v.city ilike '%' || lower(unaccent('unaccent'::regdictionary, trim(target_city))) || '%'
      order by v.benefit_count desc limit 1)
  );
$$;


--
-- Name: resolve_city_scope("text"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."resolve_city_scope"("target_city" "text") RETURNS "text"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select public.city_scope_keys(public.resolve_city_key(target_city));
$$;


--
-- Name: search_benefits_by_title_similarity("text", real, integer); Type: FUNCTION; Schema: public; Owner: -
--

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
    and similarity(lower(b.title), lower(search_text)) >= min_similarity
  order by similarity_score desc
  limit match_limit;
$$;


--
-- Name: set_principal_connection("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."set_principal_connection"("p_user_id" "uuid", "p_program_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  update public.user_programs
    set es_principal = false
    where user_id = p_user_id
      and program_id <> p_program_id
      and es_principal = true;

  update public.user_programs
    set es_principal = true
    where user_id = p_user_id
      and program_id = p_program_id;
end;
$$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


--
-- Name: trg_links_recompute_city(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."trg_links_recompute_city"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if tg_op = 'DELETE' then
    perform public.recompute_benefit_city_from_sedes(old.benefit_id);
  else
    perform public.recompute_benefit_city_from_sedes(new.benefit_id);
  end if;
  return null;
end;
$$;


--
-- Name: trg_locations_city_recompute(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE OR REPLACE FUNCTION "public"."trg_locations_city_recompute"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if new.city is distinct from old.city then
    perform public.recompute_benefit_city_from_sedes(k.benefit_id)
    from public.benefit_location_links k
    where k.location_id = new.id;
  end if;
  return null;
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = "heap";

--
-- Name: admin_task_benefits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."admin_task_benefits" (
    "task_id" "uuid" NOT NULL,
    "benefit_id" "uuid" NOT NULL
);


--
-- Name: admin_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."admin_tasks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "assigned_to" "uuid" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "program_id" "uuid" NOT NULL,
    "city" "text" NOT NULL,
    "category" "text",
    "status" "text" DEFAULT 'activa'::"text" NOT NULL,
    "assigned_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "admin_tasks_status_check" CHECK (("status" = ANY (ARRAY['activa'::"text", 'historico'::"text"])))
);


--
-- Name: admin_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."admin_users" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "auth_user_id" "uuid" NOT NULL,
    "full_name" "text" NOT NULL,
    "role" "text" NOT NULL,
    "email" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "admin_users_role_check" CHECK (("role" = ANY (ARRAY['admin'::"text", 'analista'::"text"])))
);


--
-- Name: TABLE "admin_users"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "public"."admin_users" IS 'Usuarios del panel /admin (admin o analista) - respaldados por Supabase Auth (auth_user_id) con 2FA TOTP. Separado de public.users (beneficiarios finales).';


--
-- Name: affinities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."affinities" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "source" "text" NOT NULL,
    "weight" numeric DEFAULT 1.0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "affinities_source_check" CHECK (("source" = ANY (ARRAY['declarada'::"text", 'inferida'::"text"])))
);


--
-- Name: app_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."app_settings" (
    "key" "text" NOT NULL,
    "value" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: benefits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."benefits" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "source_program_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "category" "text",
    "city" "text",
    "valid_from" "date",
    "valid_until" "date",
    "conditions" "text",
    "access_type" "text",
    "raw_data" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "image_url" "text",
    "status" "text" DEFAULT 'pendiente_revision'::"text" NOT NULL,
    "company_url" "text",
    "social_media_url" "text",
    "address" "text",
    "hours" "text",
    "how_to_get_there" "text",
    "research_source" "text",
    "city_list" "text"[] GENERATED ALWAYS AS ("public"."normalize_city_list"("city")) STORED,
    "category_list" "text"[] GENERATED ALWAYS AS ("public"."normalize_category_list"("category")) STORED,
    "redemption_instructions" "text",
    "delivery_mode" "text",
    "coverage_confidence" "text",
    "original_source_url" "text",
    "merchant_id" "uuid",
    "display_category_list" "text"[] GENERATED ALWAYS AS ("public"."display_category_list"("category")) STORED,
    "display_city_list" "text"[] GENERATED ALWAYS AS ("public"."display_city_list"("city")) STORED,
    CONSTRAINT "benefits_coverage_confidence_check" CHECK (("coverage_confidence" = ANY (ARRAY['confirmada'::"text", 'estimada'::"text", 'desconocida'::"text"]))),
    CONSTRAINT "benefits_delivery_mode_check" CHECK (("delivery_mode" = ANY (ARRAY['online'::"text", 'presencial'::"text", 'online_y_presencial'::"text"]))),
    CONSTRAINT "benefits_status_check" CHECK (("status" = ANY (ARRAY['pendiente_revision'::"text", 'activo'::"text", 'inactivo'::"text"])))
);


--
-- Name: COLUMN "benefits"."delivery_mode"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."benefits"."delivery_mode" IS 'Como se redime: online (sin dependencia geografica), presencial (requiere sede fisica), o ambos.';


--
-- Name: COLUMN "benefits"."coverage_confidence"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."benefits"."coverage_confidence" IS 'Que tan confiable es la cobertura geografica declarada en city/city_list - confirmada, estimada, desconocida. Gatea el trigger check_benefit_city_coverage cuando se endurezca (fase aparte, todavia no aplicada).';


--
-- Name: COLUMN "benefits"."original_source_url"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."benefits"."original_source_url" IS 'Link a la fuente original de este beneficio (para comparar/completar datos) - solo uso interno del panel admin, nunca se muestra a usuarios finales.';


--
-- Name: benefactor_city_coverage; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

-- (materialized view, no admite OR REPLACE ni IF NOT EXISTS - se crea tal cual la primera vez)
CREATE MATERIALIZED VIEW "public"."benefactor_city_coverage" AS
 SELECT "b"."source_program_id",
    "z"."city",
    "min"("z"."city_display") AS "city_display",
    "count"(*) AS "benefit_count"
   FROM ("public"."benefits" "b"
     CROSS JOIN LATERAL UNNEST("b"."city_list", "b"."display_city_list") "z"("city", "city_display"))
  WHERE ("b"."status" = 'activo'::"text")
  GROUP BY "b"."source_program_id", "z"."city"
  WITH NO DATA;


--
-- Name: benefit_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."benefit_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "benefit_id" "uuid" NOT NULL,
    "admin_user_id" "uuid" NOT NULL,
    "task_id" "uuid",
    "audited_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: benefit_location_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."benefit_location_links" (
    "benefit_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: benefit_audit_status; Type: VIEW; Schema: public; Owner: -
--

CREATE OR REPLACE VIEW "public"."benefit_audit_status" AS
 SELECT "id" AS "benefit_id",
        CASE
            WHEN (NOT (EXISTS ( SELECT 1
               FROM "public"."benefit_audit_log" "l"
              WHERE ("l"."benefit_id" = "b"."id")))) THEN 'sin_auditar'::"text"
            WHEN (("delivery_mode" = ANY (ARRAY['presencial'::"text", 'online_y_presencial'::"text"])) AND (("merchant_id" IS NULL) OR (NOT (EXISTS ( SELECT 1
               FROM "public"."benefit_location_links" "bll"
              WHERE ("bll"."benefit_id" = "b"."id")))))) THEN 'sin_auditar'::"text"
            ELSE 'auditado'::"text"
        END AS "audit_status",
    ( SELECT "max"("l"."audited_at") AS "max"
           FROM "public"."benefit_audit_log" "l"
          WHERE ("l"."benefit_id" = "b"."id")) AS "last_audited_at",
    (("delivery_mode" <> ALL (ARRAY['presencial'::"text", 'online_y_presencial'::"text"])) OR (("merchant_id" IS NOT NULL) AND (EXISTS ( SELECT 1
           FROM "public"."benefit_location_links" "bll"
          WHERE ("bll"."benefit_id" = "b"."id"))))) AS "meets_condition"
   FROM "public"."benefits" "b";


--
-- Name: benefit_exposures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."benefit_exposures" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "benefit_id" "uuid" NOT NULL,
    "shown_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "channel" "text" DEFAULT 'chat_web'::"text" NOT NULL
);


--
-- Name: benefit_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."benefit_locations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "benefit_id" "uuid",
    "maps_url" "text" NOT NULL,
    "lat" double precision,
    "lng" double precision,
    "is_primary" boolean DEFAULT false NOT NULL,
    "source_confidence" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "city" "text",
    "city_list" "text"[] GENERATED ALWAYS AS (
CASE
    WHEN (("city" IS NULL) OR (TRIM(BOTH FROM "city") = ''::"text")) THEN NULL::"text"[]
    ELSE ARRAY["lower"(TRIM(BOTH FROM "city"))]
END) STORED,
    "name" "text",
    "address" "text" NOT NULL,
    "merchant_id" "uuid" NOT NULL,
    CONSTRAINT "benefit_locations_source_confidence_check" CHECK (("source_confidence" = ANY (ARRAY['confirmada'::"text", 'estimada'::"text"])))
);


--
-- Name: TABLE "benefit_locations"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "public"."benefit_locations" IS 'Sedes geolocalizadas por beneficio (punto de reclamo fisico). Llenado progresivo - lat/lng nullable hasta resolverse.';


--
-- Name: COLUMN "benefit_locations"."city"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."benefit_locations"."city" IS 'Ciudad de esta sede puntual (una sede = una ciudad, a diferencia de benefits.city que puede listar varias). Nullable hasta que se cargue.';


--
-- Name: benefit_ratings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."benefit_ratings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "benefit_id" "uuid" NOT NULL,
    "rating" smallint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "benefit_ratings_rating_check" CHECK (("rating" = ANY (ARRAY[1, 2, 3])))
);


--
-- Name: city_regions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."city_regions" (
    "city" "text" NOT NULL,
    "department" "text" NOT NULL,
    "country" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "event_type" "text" NOT NULL,
    "payload" "jsonb",
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "events_event_type_check" CHECK (("event_type" = ANY (ARRAY['onboarding_started'::"text", 'onboarding_completed'::"text", 'benefit_shown'::"text", 'benefit_clicked'::"text", 'session_returned'::"text", 'session_started'::"text", 'feedback_given'::"text", 'city_interest_declared'::"text", 'city_detected'::"text", 'location_permission_granted'::"text", 'business_search_miss'::"text", 'business_search_out_of_city'::"text"])))
);


--
-- Name: merchant_provisional_nit_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE IF NOT EXISTS "public"."merchant_provisional_nit_seq"
    START WITH 9999999000
    INCREMENT BY 1
    MINVALUE 9999999000
    MAXVALUE 9999999999
    CACHE 1;


--
-- Name: merchants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."merchants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "nit" "text" DEFAULT ("nextval"('"public"."merchant_provisional_nit_seq"'::"regclass"))::"text" NOT NULL,
    "merged_into" "uuid",
    "nit_provisional" boolean GENERATED ALWAYS AS ((("length"("nit") = 10) AND ("nit" ~~ '9999999%'::"text"))) STORED,
    CONSTRAINT "merchants_nit_formato" CHECK (("nit" ~ '^[0-9]{9,10}$'::"text"))
);


--
-- Name: profile_learning_fields; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."profile_learning_fields" (
    "field_key" "text" NOT NULL,
    "priority" integer NOT NULL,
    "prompt_text" "text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL
);


--
-- Name: programs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."programs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "type" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "programs_type_check" CHECK (("type" = ANY (ARRAY['caja_compensacion'::"text", 'tarjeta_credito'::"text", 'fidelizacion'::"text", 'membresia'::"text", 'institucion_educativa'::"text", 'cooperativa'::"text"])))
);


--
-- Name: user_cities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."user_cities" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "city" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: user_profile_learning_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."user_profile_learning_state" (
    "user_id" "uuid" NOT NULL,
    "field_key" "text" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "answered" boolean DEFAULT false NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: user_programs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."user_programs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "program_id" "uuid" NOT NULL,
    "declared_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "tipo_relacion" "text",
    "verificado" boolean DEFAULT false NOT NULL,
    "es_principal" boolean DEFAULT false NOT NULL,
    "connected_at" timestamp with time zone,
    "prioridad" smallint DEFAULT 1 NOT NULL,
    CONSTRAINT "user_programs_prioridad_check" CHECK (("prioridad" = ANY (ARRAY[1, 2, 3])))
);


--
-- Name: COLUMN "user_programs"."prioridad"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."user_programs"."prioridad" IS 'Prioridad 1-3 que el usuario le da a este benefactor (mas estrellas = mas prioridad al mostrar sus beneficios en el tab Conectados) - reemplaza es_principal en la UI de "Mis conexiones".';


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE IF NOT EXISTS "public"."users" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "phone_hash" "text" NOT NULL,
    "name" "text",
    "age_range" "text",
    "gender" "text",
    "city" "text",
    "consent_given_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_active_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    "location_permission_granted" boolean DEFAULT false NOT NULL,
    "last_business_search_at" timestamp with time zone,
    "level" integer DEFAULT 1 NOT NULL,
    "birth_date" "date",
    "whatsapp_number" "text",
    "last_lat" double precision,
    "last_lng" double precision,
    "location_captured_at" timestamp with time zone,
    "avatar" "text" DEFAULT 'negro'::"text",
    CONSTRAINT "users_gender_check" CHECK (("gender" = ANY (ARRAY['femenino'::"text", 'masculino'::"text", 'otro'::"text", 'prefiero_no_decir'::"text"])))
);


--
-- Name: COLUMN "users"."last_lat"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."users"."last_lat" IS 'Ultima latitud real capturada por geolocalizacion del navegador (permiso concedido). Nullable.';


--
-- Name: COLUMN "users"."last_lng"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."users"."last_lng" IS 'Ultima longitud real capturada por geolocalizacion del navegador. Ver last_lat.';


--
-- Name: COLUMN "users"."location_captured_at"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "public"."users"."location_captured_at" IS 'Cuando se capturo el ultimo last_lat/last_lng.';


--
-- Name: admin_task_benefits admin_task_benefits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_task_benefits"
    ADD CONSTRAINT "admin_task_benefits_pkey" PRIMARY KEY ("task_id", "benefit_id");


--
-- Name: admin_tasks admin_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_tasks"
    ADD CONSTRAINT "admin_tasks_pkey" PRIMARY KEY ("id");


--
-- Name: admin_users admin_users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_email_key" UNIQUE ("email");


--
-- Name: admin_users admin_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id");


--
-- Name: affinities affinities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."affinities"
    ADD CONSTRAINT "affinities_pkey" PRIMARY KEY ("id");


--
-- Name: affinities affinities_user_id_category_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."affinities"
    ADD CONSTRAINT "affinities_user_id_category_key" UNIQUE ("user_id", "category");


--
-- Name: app_settings app_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."app_settings"
    ADD CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key");


--
-- Name: benefit_audit_log benefit_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_audit_log"
    ADD CONSTRAINT "benefit_audit_log_pkey" PRIMARY KEY ("id");


--
-- Name: benefit_exposures benefit_exposures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_exposures"
    ADD CONSTRAINT "benefit_exposures_pkey" PRIMARY KEY ("id");


--
-- Name: benefit_location_links benefit_location_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_location_links"
    ADD CONSTRAINT "benefit_location_links_pkey" PRIMARY KEY ("benefit_id", "location_id");


--
-- Name: benefit_locations benefit_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_locations"
    ADD CONSTRAINT "benefit_locations_pkey" PRIMARY KEY ("id");


--
-- Name: benefit_ratings benefit_ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_ratings"
    ADD CONSTRAINT "benefit_ratings_pkey" PRIMARY KEY ("id");


--
-- Name: benefit_ratings benefit_ratings_user_id_benefit_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_ratings"
    ADD CONSTRAINT "benefit_ratings_user_id_benefit_id_key" UNIQUE ("user_id", "benefit_id");


--
-- Name: benefits benefits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefits"
    ADD CONSTRAINT "benefits_pkey" PRIMARY KEY ("id");


--
-- Name: city_regions city_regions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."city_regions"
    ADD CONSTRAINT "city_regions_pkey" PRIMARY KEY ("city");


--
-- Name: events events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_pkey" PRIMARY KEY ("id");


--
-- Name: merchants merchants_nit_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."merchants"
    ADD CONSTRAINT "merchants_nit_key" UNIQUE ("nit");


--
-- Name: merchants merchants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."merchants"
    ADD CONSTRAINT "merchants_pkey" PRIMARY KEY ("id");


--
-- Name: events no_duplicate_session_started; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "no_duplicate_session_started" EXCLUDE USING "gist" ("user_id" WITH =, "numrange"("public"."epoch_seconds"("occurred_at"), ("public"."epoch_seconds"("occurred_at") + (30)::numeric), '[]'::"text") WITH &&) WHERE (("event_type" = 'session_started'::"text"));


--
-- Name: profile_learning_fields profile_learning_fields_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."profile_learning_fields"
    ADD CONSTRAINT "profile_learning_fields_pkey" PRIMARY KEY ("field_key");


--
-- Name: programs programs_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."programs"
    ADD CONSTRAINT "programs_name_key" UNIQUE ("name");


--
-- Name: programs programs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."programs"
    ADD CONSTRAINT "programs_pkey" PRIMARY KEY ("id");


--
-- Name: user_cities user_cities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_cities"
    ADD CONSTRAINT "user_cities_pkey" PRIMARY KEY ("id");


--
-- Name: user_cities user_cities_user_id_city_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_cities"
    ADD CONSTRAINT "user_cities_user_id_city_key" UNIQUE ("user_id", "city");


--
-- Name: user_profile_learning_state user_profile_learning_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_profile_learning_state"
    ADD CONSTRAINT "user_profile_learning_state_pkey" PRIMARY KEY ("user_id", "field_key");


--
-- Name: user_programs user_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_programs"
    ADD CONSTRAINT "user_programs_pkey" PRIMARY KEY ("id");


--
-- Name: user_programs user_programs_user_id_program_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_programs"
    ADD CONSTRAINT "user_programs_user_id_program_id_key" UNIQUE ("user_id", "program_id");


--
-- Name: users users_phone_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_phone_hash_key" UNIQUE ("phone_hash");


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_pkey" PRIMARY KEY ("id");


--
-- Name: idx_admin_users_auth_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_admin_users_auth_user_id" ON "public"."admin_users" USING "btree" ("auth_user_id");


--
-- Name: idx_affinities_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_affinities_user" ON "public"."affinities" USING "btree" ("user_id");


--
-- Name: idx_benefactor_city_coverage_pk; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_benefactor_city_coverage_pk" ON "public"."benefactor_city_coverage" USING "btree" ("source_program_id", "city");


--
-- Name: idx_benefit_locations_benefit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefit_locations_benefit_id" ON "public"."benefit_locations" USING "btree" ("benefit_id");


--
-- Name: idx_benefit_locations_city; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefit_locations_city" ON "public"."benefit_locations" USING "btree" ("city");


--
-- Name: idx_benefit_locations_city_list; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefit_locations_city_list" ON "public"."benefit_locations" USING "gin" ("city_list");


--
-- Name: idx_benefit_ratings_benefit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefit_ratings_benefit_id" ON "public"."benefit_ratings" USING "btree" ("benefit_id");


--
-- Name: idx_benefit_ratings_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefit_ratings_user_id" ON "public"."benefit_ratings" USING "btree" ("user_id");


--
-- Name: idx_benefits_active_program; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_active_program" ON "public"."benefits" USING "btree" ("source_program_id") WHERE ("status" = 'activo'::"text");


--
-- Name: idx_benefits_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_category" ON "public"."benefits" USING "btree" ("category");


--
-- Name: idx_benefits_category_list_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_category_list_gin" ON "public"."benefits" USING "gin" ("category_list");


--
-- Name: idx_benefits_city; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_city" ON "public"."benefits" USING "btree" ("city");


--
-- Name: idx_benefits_city_list_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_city_list_gin" ON "public"."benefits" USING "gin" ("city_list");


--
-- Name: idx_benefits_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_status" ON "public"."benefits" USING "btree" ("status");


--
-- Name: idx_benefits_title_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_title_trgm" ON "public"."benefits" USING "gin" ("title" "public"."gin_trgm_ops");


--
-- Name: idx_benefits_validity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_benefits_validity" ON "public"."benefits" USING "btree" ("valid_from", "valid_until");


--
-- Name: idx_events_type_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_events_type_time" ON "public"."events" USING "btree" ("event_type", "occurred_at");


--
-- Name: idx_events_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_events_user" ON "public"."events" USING "btree" ("user_id");


--
-- Name: idx_exposures_user_benefit; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_exposures_user_benefit" ON "public"."benefit_exposures" USING "btree" ("user_id", "benefit_id", "shown_at");


--
-- Name: idx_user_programs_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_user_programs_user" ON "public"."user_programs" USING "btree" ("user_id");


--
-- Name: idx_users_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_users_deleted_at" ON "public"."users" USING "btree" ("deleted_at") WHERE ("deleted_at" IS NULL);


--
-- Name: idx_users_last_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_users_last_active" ON "public"."users" USING "btree" ("last_active_at");


--
-- Name: benefit_ratings trg_benefit_ratings_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE OR REPLACE TRIGGER "trg_benefit_ratings_updated_at" BEFORE UPDATE ON "public"."benefit_ratings" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


--
-- Name: benefits trg_check_benefit_city_coverage; Type: TRIGGER; Schema: public; Owner: -
--

CREATE OR REPLACE TRIGGER "trg_check_benefit_city_coverage" BEFORE INSERT OR UPDATE ON "public"."benefits" FOR EACH ROW EXECUTE FUNCTION "public"."check_benefit_city_coverage"();


--
-- Name: users trg_compute_age_range; Type: TRIGGER; Schema: public; Owner: -
--

CREATE OR REPLACE TRIGGER "trg_compute_age_range" BEFORE INSERT OR UPDATE OF "birth_date" ON "public"."users" FOR EACH ROW EXECUTE FUNCTION "public"."compute_age_range"();


--
-- Name: benefit_location_links trg_links_recompute_city; Type: TRIGGER; Schema: public; Owner: -
--

CREATE OR REPLACE TRIGGER "trg_links_recompute_city" AFTER INSERT OR DELETE ON "public"."benefit_location_links" FOR EACH ROW EXECUTE FUNCTION "public"."trg_links_recompute_city"();


--
-- Name: benefit_locations trg_locations_city_recompute; Type: TRIGGER; Schema: public; Owner: -
--

CREATE OR REPLACE TRIGGER "trg_locations_city_recompute" AFTER UPDATE OF "city" ON "public"."benefit_locations" FOR EACH ROW EXECUTE FUNCTION "public"."trg_locations_city_recompute"();


--
-- Name: benefits trg_refresh_benefactor_city_coverage; Type: TRIGGER; Schema: public; Owner: -
--

CREATE OR REPLACE TRIGGER "trg_refresh_benefactor_city_coverage" AFTER INSERT OR DELETE OR UPDATE ON "public"."benefits" FOR EACH STATEMENT EXECUTE FUNCTION "public"."refresh_benefactor_city_coverage"();


--
-- Name: city_regions trg_refresh_benefactor_city_coverage_on_regions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE OR REPLACE TRIGGER "trg_refresh_benefactor_city_coverage_on_regions" AFTER INSERT OR DELETE OR UPDATE ON "public"."city_regions" FOR EACH STATEMENT EXECUTE FUNCTION "public"."refresh_benefactor_city_coverage"();


--
-- Name: admin_task_benefits admin_task_benefits_benefit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_task_benefits"
    ADD CONSTRAINT "admin_task_benefits_benefit_id_fkey" FOREIGN KEY ("benefit_id") REFERENCES "public"."benefits"("id");


--
-- Name: admin_task_benefits admin_task_benefits_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_task_benefits"
    ADD CONSTRAINT "admin_task_benefits_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "public"."admin_tasks"("id");


--
-- Name: admin_tasks admin_tasks_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_tasks"
    ADD CONSTRAINT "admin_tasks_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "public"."admin_users"("id");


--
-- Name: admin_tasks admin_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_tasks"
    ADD CONSTRAINT "admin_tasks_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id");


--
-- Name: admin_tasks admin_tasks_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_tasks"
    ADD CONSTRAINT "admin_tasks_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id");


--
-- Name: admin_users admin_users_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: affinities affinities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."affinities"
    ADD CONSTRAINT "affinities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: benefit_audit_log benefit_audit_log_admin_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_audit_log"
    ADD CONSTRAINT "benefit_audit_log_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "public"."admin_users"("id");


--
-- Name: benefit_audit_log benefit_audit_log_benefit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_audit_log"
    ADD CONSTRAINT "benefit_audit_log_benefit_id_fkey" FOREIGN KEY ("benefit_id") REFERENCES "public"."benefits"("id");


--
-- Name: benefit_audit_log benefit_audit_log_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_audit_log"
    ADD CONSTRAINT "benefit_audit_log_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "public"."admin_tasks"("id");


--
-- Name: benefit_exposures benefit_exposures_benefit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_exposures"
    ADD CONSTRAINT "benefit_exposures_benefit_id_fkey" FOREIGN KEY ("benefit_id") REFERENCES "public"."benefits"("id") ON DELETE CASCADE;


--
-- Name: benefit_exposures benefit_exposures_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_exposures"
    ADD CONSTRAINT "benefit_exposures_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: benefit_location_links benefit_location_links_benefit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_location_links"
    ADD CONSTRAINT "benefit_location_links_benefit_id_fkey" FOREIGN KEY ("benefit_id") REFERENCES "public"."benefits"("id");


--
-- Name: benefit_location_links benefit_location_links_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_location_links"
    ADD CONSTRAINT "benefit_location_links_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."benefit_locations"("id");


--
-- Name: benefit_locations benefit_locations_benefit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_locations"
    ADD CONSTRAINT "benefit_locations_benefit_id_fkey" FOREIGN KEY ("benefit_id") REFERENCES "public"."benefits"("id") ON DELETE CASCADE;


--
-- Name: benefit_locations benefit_locations_city_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_locations"
    ADD CONSTRAINT "benefit_locations_city_fkey" FOREIGN KEY ("city") REFERENCES "public"."city_regions"("city") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: benefit_locations benefit_locations_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_locations"
    ADD CONSTRAINT "benefit_locations_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id");


--
-- Name: benefit_ratings benefit_ratings_benefit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_ratings"
    ADD CONSTRAINT "benefit_ratings_benefit_id_fkey" FOREIGN KEY ("benefit_id") REFERENCES "public"."benefits"("id") ON DELETE CASCADE;


--
-- Name: benefit_ratings benefit_ratings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefit_ratings"
    ADD CONSTRAINT "benefit_ratings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: benefits benefits_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefits"
    ADD CONSTRAINT "benefits_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id");


--
-- Name: benefits benefits_source_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."benefits"
    ADD CONSTRAINT "benefits_source_program_id_fkey" FOREIGN KEY ("source_program_id") REFERENCES "public"."programs"("id") ON DELETE RESTRICT;


--
-- Name: events events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL;


--
-- Name: merchants merchants_merged_into_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."merchants"
    ADD CONSTRAINT "merchants_merged_into_fkey" FOREIGN KEY ("merged_into") REFERENCES "public"."merchants"("id");


--
-- Name: user_cities user_cities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_cities"
    ADD CONSTRAINT "user_cities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: user_profile_learning_state user_profile_learning_state_field_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_profile_learning_state"
    ADD CONSTRAINT "user_profile_learning_state_field_key_fkey" FOREIGN KEY ("field_key") REFERENCES "public"."profile_learning_fields"("field_key");


--
-- Name: user_profile_learning_state user_profile_learning_state_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_profile_learning_state"
    ADD CONSTRAINT "user_profile_learning_state_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: user_programs user_programs_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_programs"
    ADD CONSTRAINT "user_programs_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE RESTRICT;


--
-- Name: user_programs user_programs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_programs"
    ADD CONSTRAINT "user_programs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: admin_task_benefits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."admin_task_benefits" ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."admin_tasks" ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."admin_users" ENABLE ROW LEVEL SECURITY;

--
-- Name: affinities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."affinities" ENABLE ROW LEVEL SECURITY;

--
-- Name: app_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."app_settings" ENABLE ROW LEVEL SECURITY;

--
-- Name: benefit_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."benefit_audit_log" ENABLE ROW LEVEL SECURITY;

--
-- Name: benefit_exposures; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."benefit_exposures" ENABLE ROW LEVEL SECURITY;

--
-- Name: benefit_location_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."benefit_location_links" ENABLE ROW LEVEL SECURITY;

--
-- Name: benefit_locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."benefit_locations" ENABLE ROW LEVEL SECURITY;

--
-- Name: benefit_ratings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."benefit_ratings" ENABLE ROW LEVEL SECURITY;

--
-- Name: benefits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."benefits" ENABLE ROW LEVEL SECURITY;

--
-- Name: events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."events" ENABLE ROW LEVEL SECURITY;

--
-- Name: merchants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."merchants" ENABLE ROW LEVEL SECURITY;

--
-- Name: profile_learning_fields; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."profile_learning_fields" ENABLE ROW LEVEL SECURITY;

--
-- Name: programs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."programs" ENABLE ROW LEVEL SECURITY;

--
-- Name: user_cities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."user_cities" ENABLE ROW LEVEL SECURITY;

--
-- Name: user_profile_learning_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."user_profile_learning_state" ENABLE ROW LEVEL SECURITY;

--
-- Name: user_programs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."user_programs" ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE "public"."users" ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA "public"; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";


--
-- Name: FUNCTION "city_scope_keys"("resolved_city" "text"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."city_scope_keys"("resolved_city" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."city_scope_keys"("resolved_city" "text") TO "service_role";


--
-- Name: FUNCTION "get_benefactor_coverage"("target_city" "text"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."get_benefactor_coverage"("target_city" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_benefactor_coverage"("target_city" "text") TO "service_role";


--
-- Name: FUNCTION "get_category_coverage"("program_ids" "uuid"[], "target_city" "text"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."get_category_coverage"("program_ids" "uuid"[], "target_city" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_category_coverage"("program_ids" "uuid"[], "target_city" "text") TO "service_role";


--
-- Name: FUNCTION "get_city_coverage"(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."get_city_coverage"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_city_coverage"() TO "service_role";


--
-- Name: FUNCTION "merge_merchants"("p_from" "uuid", "p_into" "uuid"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."merge_merchants"("p_from" "uuid", "p_into" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."merge_merchants"("p_from" "uuid", "p_into" "uuid") TO "service_role";


--
-- Name: FUNCTION "recompute_benefit_city_from_sedes"("p_benefit_id" "uuid"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."recompute_benefit_city_from_sedes"("p_benefit_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."recompute_benefit_city_from_sedes"("p_benefit_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "resolve_city_key"("target_city" "text"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."resolve_city_key"("target_city" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_city_key"("target_city" "text") TO "service_role";


--
-- Name: FUNCTION "resolve_city_scope"("target_city" "text"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."resolve_city_scope"("target_city" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_city_scope"("target_city" "text") TO "service_role";


--
-- Name: FUNCTION "search_benefits_by_title_similarity"("search_text" "text", "min_similarity" real, "match_limit" integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."search_benefits_by_title_similarity"("search_text" "text", "min_similarity" real, "match_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."search_benefits_by_title_similarity"("search_text" "text", "min_similarity" real, "match_limit" integer) TO "service_role";


--
-- Name: FUNCTION "set_principal_connection"("p_user_id" "uuid", "p_program_id" "uuid"); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."set_principal_connection"("p_user_id" "uuid", "p_program_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_principal_connection"("p_user_id" "uuid", "p_program_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "trg_links_recompute_city"(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."trg_links_recompute_city"() FROM PUBLIC;


--
-- Name: FUNCTION "trg_locations_city_recompute"(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION "public"."trg_locations_city_recompute"() FROM PUBLIC;


--
-- Name: TABLE "admin_task_benefits"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."admin_task_benefits" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."admin_task_benefits" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_task_benefits" TO "service_role";


--
-- Name: TABLE "admin_tasks"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."admin_tasks" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."admin_tasks" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_tasks" TO "service_role";


--
-- Name: TABLE "admin_users"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."admin_users" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."admin_users" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_users" TO "service_role";


--
-- Name: TABLE "affinities"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."affinities" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."affinities" TO "authenticated";
GRANT ALL ON TABLE "public"."affinities" TO "service_role";


--
-- Name: TABLE "app_settings"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."app_settings" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."app_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."app_settings" TO "service_role";


--
-- Name: TABLE "benefits"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefits" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefits" TO "authenticated";
GRANT ALL ON TABLE "public"."benefits" TO "service_role";


--
-- Name: TABLE "benefactor_city_coverage"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefactor_city_coverage" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefactor_city_coverage" TO "authenticated";
GRANT ALL ON TABLE "public"."benefactor_city_coverage" TO "service_role";


--
-- Name: TABLE "benefit_audit_log"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_audit_log" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."benefit_audit_log" TO "service_role";


--
-- Name: TABLE "benefit_location_links"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_location_links" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_location_links" TO "authenticated";
GRANT ALL ON TABLE "public"."benefit_location_links" TO "service_role";


--
-- Name: TABLE "benefit_audit_status"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_audit_status" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_audit_status" TO "authenticated";
GRANT ALL ON TABLE "public"."benefit_audit_status" TO "service_role";


--
-- Name: TABLE "benefit_exposures"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_exposures" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_exposures" TO "authenticated";
GRANT ALL ON TABLE "public"."benefit_exposures" TO "service_role";


--
-- Name: TABLE "benefit_locations"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_locations" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_locations" TO "authenticated";
GRANT ALL ON TABLE "public"."benefit_locations" TO "service_role";


--
-- Name: TABLE "benefit_ratings"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_ratings" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."benefit_ratings" TO "authenticated";
GRANT ALL ON TABLE "public"."benefit_ratings" TO "service_role";


--
-- Name: TABLE "city_regions"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."city_regions" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."city_regions" TO "authenticated";
GRANT ALL ON TABLE "public"."city_regions" TO "service_role";


--
-- Name: TABLE "events"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."events" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."events" TO "authenticated";
GRANT ALL ON TABLE "public"."events" TO "service_role";


--
-- Name: SEQUENCE "merchant_provisional_nit_seq"; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE "public"."merchant_provisional_nit_seq" TO "service_role";


--
-- Name: TABLE "merchants"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."merchants" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."merchants" TO "authenticated";
GRANT ALL ON TABLE "public"."merchants" TO "service_role";


--
-- Name: TABLE "profile_learning_fields"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profile_learning_fields" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profile_learning_fields" TO "authenticated";
GRANT ALL ON TABLE "public"."profile_learning_fields" TO "service_role";


--
-- Name: TABLE "programs"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."programs" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."programs" TO "authenticated";
GRANT ALL ON TABLE "public"."programs" TO "service_role";


--
-- Name: TABLE "user_cities"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."user_cities" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."user_cities" TO "authenticated";
GRANT ALL ON TABLE "public"."user_cities" TO "service_role";


--
-- Name: TABLE "user_profile_learning_state"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."user_profile_learning_state" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."user_profile_learning_state" TO "authenticated";
GRANT ALL ON TABLE "public"."user_profile_learning_state" TO "service_role";


--
-- Name: TABLE "user_programs"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."user_programs" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."user_programs" TO "authenticated";
GRANT ALL ON TABLE "public"."user_programs" TO "service_role";


--
-- Name: TABLE "users"; Type: ACL; Schema: public; Owner: -
--

GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."users" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."users" TO "authenticated";
GRANT ALL ON TABLE "public"."users" TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
-- (supabase_admin ya gestiona esto por defecto en cualquier proyecto nuevo; nuestro rol de conexion no puede alterarlo - ver encabezado) ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";


--
-- PostgreSQL database dump complete
--



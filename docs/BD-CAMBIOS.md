# Registro de cambios de base de datos — Admin

Registro cronológico, **de solo agregar** (nunca se edita una entrada pasada — si algo se corrige, se agrega una entrada nueva que lo diga), de los cambios de esquema/datos relevantes para el panel `/admin`. No reemplaza las migraciones versionadas de `supabase/*.sql` (que siguen siendo la fuente de verdad para lo que sí tiene archivo) — este registro cubre **todo lo demás**: lo ejecutado directo en el dashboard sin dejar archivo, con el detalle de qué se hizo, quién, cómo, el efecto real y cómo revertirlo si hiciera falta.

**Alcance:** cambios de base de datos relevantes para el admin, desde su Fase 3 (v2.0, sedes geolocalizadas) en adelante. Los cambios de la app pública anteriores a eso (esquema base, cobertura geográfica 1.5.0, etc.) ya están documentados en el README (`## Crecimiento del catálogo`, `## Esquema de Supabase`) y en sus propios archivos `supabase/*.sql` — no se duplican aquí.

**Regla desde BD 1.0.0 (Sprint 0, 2026-11-28 en adelante):** ya no hay cambios de esquema ejecutados "a mano" sin dejar archivo. Todo cambio futuro va primero como un archivo nuevo en `supabase/migrations/`, se aplica primero en `mia-dev` (nunca directo en producción) y se documenta aquí con una entrada nueva — el ambiente `mia-dev` y el ciclo de aprobación dev → producción están descritos en `docs/AMBIENTES.md`. Las entradas de este archivo anteriores a esa fecha siguen siendo válidas como registro histórico (cuando sí se hicieron cambios directos en el dashboard, antes de que existiera esta regla).

---

## 2026-07-30 — `delivery_mode` / `coverage_confidence` / `benefit_locations` (v2.0)

- **Qué:** agrega `benefits.delivery_mode` (`online`/`presencial`/`online_y_presencial`) y `benefits.coverage_confidence` (`confirmada`/`estimada`/`desconocida`); crea `public.benefit_locations` (sedes geolocalizadas, `benefit_id`, `maps_url`, `lat`/`lng` nullable, `is_primary`, `source_confidence`), con RLS activo sin policies desde su creación; agrega `users.last_lat`/`last_lng`/`location_captured_at`.
- **Archivo:** `supabase/2026.07.30-mia_delivery_mode_and_locations.sql` (versionado).
- **Por quién y cómo:** migración SQL aplicada a mano en el SQL Editor de Supabase.
- **Efecto:** 100% aditivo — nada del código leía estas columnas todavía al momento de aplicarse, cero cambio de comportamiento visible.
- **Cómo revertir:** `DROP TABLE benefit_locations` (perdería cualquier sede ya cargada) y `ALTER TABLE benefits DROP COLUMN delivery_mode, DROP COLUMN coverage_confidence` — no recomendado una vez hay datos reales dependiendo de estas columnas (ver entradas siguientes).

## 2026-07-30 — Gate "Colombia sin confirmar" + degradación de 20 beneficios (v2.0, Fase 4)

- **Qué:** extiende el trigger `check_benefit_city_coverage` (creado en `2026.07.27-mia_geographic_hierarchy.sql`): un beneficio `activo` cuya cobertura se reduce a `['colombia']` se degrada solo a `pendiente_revision` salvo que sea `delivery_mode='online'` o `coverage_confidence='confirmada'`. Junto con esto, un `UPDATE` puntual degradó los 20 casos ya identificados como `coverage_confidence='desconocida'` (Tributi + 19 de Coomeva).
- **Archivo:** `supabase/2026.07.30-mia_coverage_confidence_gate.sql` (versionado).
- **Por quién y cómo:** SQL Editor, con confirmación explícita de Gustavo antes de ejecutar (es el único paso de esa fase con consecuencia visible real para un usuario final).
- **Efecto:** esos 20 beneficios dejaron de mostrarse a usuarios finales hasta que se confirmara su dirección real. Siguen en `pendiente_revision` hoy (verificado en la auditoría del 2026-10-14: 19 de Coomeva + el caso de Tributi).
- **Cómo revertir el `UPDATE` puntual:** no quedó un respaldo de cuáles 20 filas eran antes de la degradación más allá del propio archivo SQL (que las identifica por `coverage_confidence='desconocida'` en ese momento) — revertir el trigger no reactiva esos beneficios solo, haría falta un `UPDATE` manual fila por fila confirmando cada dirección real primero.

## 2026-07-31 — `admin_users` (Admin Fase 1)

- **Qué:** crea `public.admin_users` (`auth_user_id` → `auth.users`, `full_name`, `role` admin/analista, `email` único, `is_active`), RLS activo sin policies.
- **Archivo:** `supabase/2026.07.31-mia_admin_users.sql` (versionado).
- **Efecto:** base del sistema de identidad del panel admin, separado de `public.users` (beneficiarios finales).
- **Cómo revertir:** `DROP TABLE admin_users` — rompería el login de todo el panel admin; no aplicable sin un reemplazo.

## 2026-07-31 — `original_source_url` + rename de `research_source` (Admin Fase 2)

- **Qué:** agrega `benefits.original_source_url` (solo uso interno, nunca visible a usuarios finales); renombra la etiqueta `research_source = 'carga_manual'` a `'Carga Asistida por Claude Cowork'` en los 404 beneficios que la tenían.
- **Archivo:** `supabase/2026.07.31-mia_admin_source_url.sql` (versionado).
- **Efecto:** sin impacto visible para usuarios finales (campo interno).

## 2026-07-31 — `benefit_locations.city` (Admin Fase 3, múltiples sedes)

- **Qué:** agrega `benefit_locations.city` (nullable) y la columna generada `city_list` (`text[]`, normalizada a minúsculas) con índice GIN, mismo patrón que `benefits.city_list`.
- **Archivo:** `supabase/2026.07.31-mia_benefit_locations_city.sql` (versionado).
- **Efecto:** aditivo — una sede sin `city` simplemente no aparecía en ningún filtro por ciudad hasta completarse.

## 2026-08-01 — `merchants` / `benefit_location_links` / `admin_tasks` / `admin_task_benefits` / `benefit_audit_log` / vista `benefit_audit_status` (Admin v2.0/v2.1)

- **Qué:** comercio compartido (`merchants`, `benefit_location_links` como tabla puente beneficio↔sede) y sistema de tareas + auditoría (`admin_tasks`, `admin_task_benefits`, `benefit_audit_log`, vista `benefit_audit_status`).
- **Archivo:** **ninguno versionado** — creados directo en el dashboard de Supabase (confirmado por `grep` sobre `supabase/`: 0 resultados para estas tablas). Es la misma deuda que ya señalaba el README antes de esta versión.
- **Efecto:** son la base de datos real de v2.0 (Fase 3, comercio compartido) y v2.1 (auditoría + tareas) — en producción y en uso desde entonces.
- **Cómo revertir:** no recomendable — borraría el historial completo de auditorías y tareas reales.

## 2026-10-15 — Normalización de ciudad en 4 sedes

- **Qué:** `UPDATE benefit_locations SET city = 'cali' WHERE city = 'Cali'` sobre 4 filas: `cfebf317-77d7-4cba-bdbe-d457e48dd744` (Época), `64f97c2f-5b65-4af9-92d2-b1f439a09180` (Hotel 122 Pance), `278f8723-d8bc-4000-937a-dd8b3ad39c0f` (VIDAA, duplicada sin coordenadas), `f46e879e-a7de-446e-a215-dc89e3b6bce6` (VIDAA).
- **Archivo:** ninguno — `UPDATE` puntual ejecutado por Gustavo desde su sesión de chat, con su autorización.
- **Efecto:** esas 4 sedes dejaron de ser las únicas con una ciudad fuera del formato normalizado (minúsculas) que usa `city_regions` — desbloqueó poder exigir después la llave foránea (ver 2026-10-18).
- **Cómo revertir:** `UPDATE benefit_locations SET city = 'Cali' WHERE id IN (...)` sobre esos mismos 4 ids — pero revertirlo rompería la llave foránea agregada después si `'Cali'` (con mayúscula) no existe en `city_regions.city`.

## 2026-10-16 — Modelo de NIT en comercios

- **Qué:**
  - Secuencia `merchant_provisional_nit_seq` (rango `9999999000`–`9999999999`, solo `service_role` puede usarla).
  - `merchants.nit` (texto, obligatorio, único, 9 o 10 dígitos, `DEFAULT` = siguiente valor de la secuencia).
  - `merchants.merged_into` (nullable, comercio vigente si éste fue fusionado).
  - `merchants.nit_provisional` (columna generada: `true` si el NIT tiene 10 dígitos y empieza por `9999999`).
  - Función `merge_merchants(p_from uuid, p_into uuid)` — mueve beneficios y sedes de `p_from` a `p_into` y marca `p_from.merged_into = p_into`, en una transacción; no borra nada; solo `service_role` puede ejecutarla.
  - Agrupación de los 404 beneficios existentes por título completo normalizado: 5 se vincularon a comercios ya existentes (los 10 que ya tenían NIT `9999999000`–`9999999009`, asignados en orden alfabético); se crearon 382 comercios nuevos (NIT `9999999010`–`9999999391`); 387 beneficios quedaron vinculados en este paso.
- **Archivo:** ninguno — ejecutado directo en el SQL Editor por Gustavo.
- **Efecto verificado:** 392 comercios totales, **0 beneficios sin `merchant_id`** (de 404), secuencia en `9999999392`. Todos los 392 comercios con `nit_provisional = true` (ninguno tiene todavía un NIT real cargado ni ninguna fusión ejecutada — confirmado vía API el 2026-10-18: los 5 comercios "Smart Fit" siguen separados, todos provisionales, `merged_into` nulo).
- **Cómo revertir:** no recomendable una vez agrupados los beneficios — perdería el trabajo de agrupación. Si hiciera falta deshacer solo la función/secuencia sin tocar los datos: `DROP FUNCTION merge_merchants`, `DROP SEQUENCE merchant_provisional_nit_seq` (fallaría si algún `DEFAULT` todavía la referencia), `ALTER TABLE merchants DROP COLUMN nit_provisional, DROP COLUMN merged_into, DROP COLUMN nit`.

## 2026-10-18 — Trigger de cobertura desde sedes + llave foránea de ciudad

- **Qué:**
  - Función `recompute_benefit_city_from_sedes` + triggers `trg_links_recompute_city` (sobre `benefit_location_links`) y `trg_locations_city_recompute` (sobre `benefit_locations`) — recalculan `benefits.city` desde las sedes vinculadas cada vez que cambia un vínculo o la ciudad de una sede. **Solo actúan cuando hay al menos una sede con ciudad vinculada** — no blanquean la cobertura de un convenio que todavía no tiene sedes (sigue siendo manual, ver `docs/ADMIN.md` sección 1).
  - Llave foránea `benefit_locations_city_fkey` (`benefit_locations.city → city_regions.city`, `ON UPDATE CASCADE`, `ON DELETE RESTRICT`) + índice `idx_benefit_locations_city`.
  - **Recálculo aplicado una sola vez** a los 11 convenios que ya tenían sedes vinculadas en ese momento: 10 pasaron de `"Cali, Colombia"` a `"Cali"` (9 de USB Cali y "La Sevillana Parrilla" de Coomeva), y "La Sevillana" con USB Cali pasó de `"Cali, Palmira, Jamundí, Candelaria, Yumbo"` a `"Cali, Jamundí, Yumbo"`.
- **Archivo:** ninguno — ejecutado directo en el SQL Editor por Gustavo desde su sesión de chat.
- **Efecto verificado** (vía API, solo lectura, el 2026-10-18): el `benefits.id = 52b8ea2f-c1d0-4f59-a3ef-8b6cf10e440b` ("La Sevillana", USB Cali) tiene hoy `city = "Cali, Jamundí, Yumbo"`, exactamente lo reportado. La fila hermana con Comfandi (mismo comercio, `id = acb4ccc2-c763-48ef-892f-f8a8216724a9`) sigue con `"Cali, Palmira, Jamundí, Candelaria, Yumbo"` sin cambios — confirma que el trigger opera por descuento, no por comercio, y ese descuento no estaba entre los 11 recalculados.
- **Consecuencia práctica para el código del admin:** `src/lib/admin/coverage.ts` (preview en el cliente, item C2 de Admin v2.3) y el trigger ahora calculan lo mismo — deberían coincidir siempre. El preview del cliente se mantiene porque muestra el cambio *antes* de guardar, cosa que el trigger (que solo corre al escribir) no puede hacer.
- **Cómo revertir:**
  - Trigger: `DROP TRIGGER trg_links_recompute_city ON benefit_location_links`, `DROP TRIGGER trg_locations_city_recompute ON benefit_locations`, `DROP FUNCTION recompute_benefit_city_from_sedes`.
  - Llave foránea: `ALTER TABLE benefit_locations DROP CONSTRAINT benefit_locations_city_fkey` (y el índice si se quiere, `DROP INDEX idx_benefit_locations_city`).
  - **Los 11 `benefits.city` recalculados no vuelven solos al texto anterior** — no quedó un respaldo automático. Si hiciera falta restaurar el texto previo de "La Sevillana · USB Cali", es exactamente `"Cali, Palmira, Jamundí, Candelaria, Yumbo"` (citado arriba); los otros 10 no tienen su texto previo exacto registrado en este documento — revisar el historial de auditoría de Supabase (si lo tiene habilitado) antes de intentar revertirlos a mano.

---

## 2026-11-28 — Base de datos 1.0.0: primer volcado completo versionado (Sprint 0, S0-02)

- **Qué:** extracción completa, de solo lectura, del esquema real de producción con `pg_dump` (instalado localmente vía PostgreSQL 17, sin Docker) a través del *session pooler* de Supabase (la conexión directa requiere IPv6, no disponible en esta red). Guardado en `supabase/migrations/20261128144052_bd_1_0_0_base.sql`.
- **Nota de alcance:** a diferencia de las entradas anteriores de este archivo (acotadas al admin), esta captura es del esquema `public` **completo** — incluye tablas de la app pública (`users`, `benefits`, `events`, etc.), no solo las del panel admin.
- **Resuelve R6 de DI-TECH-001** ("esquema no reproducible"): por primera vez queda un archivo versionado que reproduce, de punta a punta, los 6 objetos que antes solo vivían en el dashboard (`merchants`, `benefit_location_links`, `admin_tasks`, `admin_task_benefits`, `benefit_audit_log`, la vista `benefit_audit_status`), el modelo de NIT (2026-10-16) y el trigger de cobertura + llave foránea (2026-10-18).
- **Diferencias encontradas frente a lo ya documentado** (nunca mencionadas antes en ningún README/doc/archivo `.sql`):
  - `user_programs.prioridad` (`smallint`, `DEFAULT 1`, `CHECK IN (1,2,3)`) — tiene comentario propio en la base: "reemplaza `es_principal` en la UI de 'Mis conexiones'". `es_principal` sigue existiendo en la tabla (no se borró), aparentemente en desuso.
  - `users.avatar` (`text`, `DEFAULT 'negro'`) — corresponde a la selección de avatar del perfil (`ProfileSheet.tsx`, ya inventariado en DI-TECH-001 como "Perfil... avatar", pero la columna en sí nunca había quedado registrada en ningún documento de esquema).
- **Ajustes necesarios para que el archivo se pueda re-aplicar tal cual** (documentados también en el encabezado del propio archivo; ninguno cambia el comportamiento de producción):
  1. `search_path` de sesión cambiado de `''` (lo que deja `pg_dump` por determinismo) a `'public'` — `normalize_city_list()` usa `'unaccent'::regdictionary` sin calificar esquema, y al crear las columnas generadas `STORED` que la usan, Postgres necesita resolverla de inmediato.
  2. Los 12 `ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin"` quedan comentados — el rol con el que se aplica la migración no tiene permiso para alterarlos, y cualquier proyecto Supabase nuevo ya trae su propio equivalente de fábrica.
  3. Las 3 extensiones reales de la app (`btree_gist`, `pg_trgm`, `unaccent`, confirmadas por consulta directa como instaladas en el esquema `public`) se agregaron a mano al inicio del archivo — `pg_dump --schema=public` no emite `CREATE EXTENSION` aunque la extensión viva ahí. (Las demás extensiones del proyecto — `pgcrypto`, `pg_stat_statements`, `uuid-ossp`, `supabase_vault` — son de fábrica de Supabase, no hace falta recrearlas.)
- **Defectos conocidos conservados tal cual** (fidelidad, no corrección — regla explícita del Sprint 0): `city_regions` sigue siendo la única tabla sin RLS habilitado (confirmado en el volcado: las otras 19 tienen `ENABLE ROW LEVEL SECURITY`, ninguna tiene `CREATE POLICY` — cero policies en todo el esquema, patrón ya documentado en `docs/ADMIN.md`).
- **Verificado end-to-end:** aplicado contra `mia-dev` (proyecto nuevo, vacío) el mismo día — 0 errores. Conteo de objetos idéntico entre producción y `mia-dev` tras aplicar: 20 tablas, 1 vista, 1 vista materializada, 251 funciones, 7 triggers, 51 índices, 3 extensiones relevantes.
- **Cómo revertir:** este archivo no modifica producción (es un volcado, no una migración que se corrió ahí) — no hay nada que revertir en producción. En `mia-dev`, revertir es `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` y volver a aplicar (o dejarlo vacío).

---

## 2026-11-28 — Sprint 0 (S0-04): catálogo real cargado en `mia-dev`

- **Qué:** copia de solo lectura en producción, vía `pg_dump --data-only` tabla por tabla (respetando el orden de llaves foráneas) seguido de `psql` contra `mia-dev`: `programs`, `city_regions`, `app_settings`, `profile_learning_fields`, `merchants`, `benefits`, `benefit_locations`, `benefit_location_links`. **No se copiaron** `users`, `events`, `benefit_exposures`, `benefit_ratings`, `affinities`, `user_programs`, `user_cities`, `user_profile_learning_state`, `admin_users`, `admin_tasks`, `admin_task_benefits`, `benefit_audit_log` (regla explícita del sprint — nada de datos personales ni de administración en `mia-dev`).
- **Mismo problema de `search_path` que en la migración base (ver entrada anterior), pero esta vez en la copia de *datos*, no de esquema:** `pg_dump --data-only` también incluye `SELECT pg_catalog.set_config('search_path', '', false)`, y las columnas generadas `city_list`/`category_list` de `benefits` (que usan `unaccent` sin calificar esquema) fallan al insertarse con ese `search_path` vacío. Se resolvió filtrando esa línea a `'public'` dentro del propio flujo (`pg_dump ... | sed "s/set_config('search_path', '', false)/set_config('search_path', 'public', false)/" | psql ...`) antes de cada copia de datos. Ningún cambio en producción — es un ajuste del proceso de copia, no del esquema ni los datos en sí.
- **Nota aparte, no relacionada con lo anterior:** un primer intento de copiar `merchants` falló una sola vez con `invalid byte sequence for encoding "UTF8"` — se investigó a fondo y **no se encontró ningún dato realmente inválido** en producción (los 392 nombres de comercio son UTF-8 válido, confirmado carácter por carácter); el reintento inmediato copió los 392 sin problema. Se trató como un fallo transitorio de la conexión (pooler), no como un defecto de datos.
- **Sincronización de la secuencia de NIT provisional:** tras copiar `merchants`, `merchant_provisional_nit_seq` se ajustó con `setval` al máximo NIT numérico ya usado (`9999999391`, igual que producción) — sin esto, crear un comercio nuevo en `mia-dev` sin NIT habría chocado con un NIT ya copiado.
- **Verificado end-to-end:** conteo idéntico a producción en las 8 tablas (4/37/1/3/392/404/50/54) y en el desglose de activos por benefactor (Comfandi 48, Comfenalco 185 activo + 1 pendiente_revision, Coomeva 55 activo + 19 pendiente_revision, USB Cali 96) — coincidencia exacta, fila por fila.
- **Cómo revertir:** no aplica a producción (solo lectura ahí). En `mia-dev`: `TRUNCATE` de las 8 tablas en orden inverso de FK, o `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` y volver a aplicar la migración base + esta carga.

---

## 2026-12-09 — Base de datos 1.1.0: Sprint 1, Entrega 1.1 "Estabilizar y base" (S1-A7)

- **Qué:** migración consolidada única, cubre todos los cambios de BD de la Entrega 1.1:
  - `policy_acceptances` (nueva, insert-only) y `ai_failures` (nueva) — ambas con RLS activo sin policies, mismo patrón que toda tabla nueva desde BD 1.0.0.
  - Seeds en `app_settings`: `policy_version='1.0'`, `mia_query_limit='10'`, `mia_query_cooldown_hours='2'`.
  - `users.mia_query_count_in_window` (`integer`, `DEFAULT 0`) y `users.mia_query_last_at` (`timestamptz`, nullable) — soportan el límite de 10 consultas / 2h de enfriamiento por usuario.
  - `benefits.benefit_type` (`text`, `NOT NULL`, `DEFAULT 'por_clasificar'`) + `CHECK` con 8 valores (`descuento_porcentual`, `descuento_monto_fijo`, `dos_por_uno`, `producto_gratis`, `envio_gratis`, `acceso_exclusivo`, `otro`, `por_clasificar`). Backfill de los 404 beneficios existentes por regex de porcentaje sobre `conditions` (mismo criterio que `extractMaxDiscountPercent`): 381 `descuento_porcentual`, 23 `por_clasificar`. Solo `descuento_porcentual` es seleccionable desde el admin hoy — los otros 6 nombres están propuestos en `DI-DEL-002` pero sin confirmación de producto, por eso no aparecen en ninguna interfaz todavía.
  - `events_event_type_check` ampliado con 5 valores nuevos: `registro_iniciado`, `registro_completo`, `consulta_mia`, `limite_mia_alcanzado`, `busqueda_sin_resultado` (analítica de funnel, S1-A5).
  - `get_category_coverage` y `search_benefits_by_title_similarity` (funciones `SECURITY DEFINER`) — se les agregó `and (b.valid_until is null or b.valid_until >= current_date)` para que un beneficio vencido deje de contarse/aparecer en búsqueda por título.
  - Vista materializada `benefactor_city_coverage` — recreada (no admite `ALTER` de cuerpo) con el mismo filtro de vencidos agregado al `WHERE`; se recrearon también su índice único y sus 3 `GRANT`, y se ejecutó `REFRESH` al final.
- **Archivo:** `supabase/migrations/20261209120000_bd_1_1_0_sprint1_estabilizar.sql` (versionado).
- **Limitación conocida, documentada en el propio archivo:** `benefactor_city_coverage` solo se refresca por trigger cuando se inserta/actualiza/borra una fila de `benefits` o `city_regions` — no por el simple paso del tiempo. Un beneficio puede vencer sin que nadie edite su fila, y hasta que eso pase los contadores agregados que dependen de esta vista (`get_benefactor_coverage`, `get_city_coverage`) pueden seguir contándolo un rato. Los listados reales que ve el usuario (`discovery.ts`, `businessSearch.ts`) no dependen de esta vista y ya filtran vencidos directamente contra `benefits` — no están afectados por esta limitación.
- **Verificado end-to-end en `mia-dev`:** 0 errores al aplicar. `benefit_type` quedó en 381/23 (porcentual/por_clasificar) sobre los 404 beneficios existentes. Seeds de `app_settings` confirmados (`policy_version=1.0`, `mia_query_limit=10`, `mia_query_cooldown_hours=2`). `benefactor_city_coverage` con 52 filas tras el `REFRESH`.
- **Aplicada en producción el 2026-12-09**, con aprobación explícita del fundador (sección 9 de `DI-DEL-002`), tras verificación previa de solo lectura (sin `benefit_type`, mismo `CHECK` de eventos, 404 beneficios, sin los 3 valores nuevos de `app_settings`, igual que antes de aplicar en `mia-dev`). 0 errores. Resultado idéntico al de `mia-dev`: `benefit_type` 381/23, los 3 seeds de `app_settings` presentes, `benefactor_city_coverage` con 52 filas.
- **Cómo revertir:** no recomendable una vez haya datos reales de `policy_acceptances`/`ai_failures`/consultas registradas. Si hiciera falta antes de eso: recrear `benefactor_city_coverage` sin el filtro de vencidos (ver definición en BD 1.0.0), `CREATE OR REPLACE` las 2 funciones sin el filtro, revertir el `CHECK` de `events` a la lista de BD 1.0.0, `ALTER TABLE benefits DROP COLUMN benefit_type` (perdería la clasificación ya hecha), `ALTER TABLE users DROP COLUMN mia_query_count_in_window, DROP COLUMN mia_query_last_at`, `DELETE FROM app_settings WHERE key IN (...)`, `DROP TABLE policy_acceptances`, `DROP TABLE ai_failures`.

---

## 2026-12-09 — Base de datos 1.2.0: Sprint 1, Entrega 1.2 "Agente vigilante" (Fase 2, tras DI-TECH-002 v2)

- **Qué:** migración consolidada única, cubre todos los cambios de BD de la Entrega 1.2 (diseño completo en `docs/DI-TECH-002-agente-vigilante.md`):
  - `benefactor_sources` (nueva): fuentes del benefactor (`pagina_publica`/`documento_cargado`), `is_public` para controlar si un documento cargado expone el botón "Ver condiciones oficiales".
  - `programs.review_frequency` (`semanal`/`mensual`, default `semanal`), `review_active` (`boolean`, default `true`), `last_reviewed_at`.
  - `benefactor_source_snapshots` (nueva): copia + hash de cada lectura de una fuente, con `fetch_error` para lecturas fallidas.
  - `benefits.source_identity_key` (único junto con `source_program_id`), `verified_at`, `consecutive_absences` (`default 0`), `last_confirmed_source_id`.
  - `mia_categories` (nueva, vocabulario controlado) — **16 categorías aprobadas por el CEO**, sembradas con `sort_order` (1-15, "Otros"=999 para que siempre aparezca al final).
  - `category_equivalences` (nueva, única por `program_id` + texto normalizado) — sembrada desde los textos reales que ya existen en `benefits.category_list` hoy: **41 filas** generadas automáticamente, ninguna a mano.
  - `merchants.mia_category_id`, `merchants.image_url`, `merchants.mia_category_set_by`/`mia_category_set_at` (para la reclasificación manual desde `/admin`, con registro de quién y cuándo).
  - `agent_runs` (nueva): historial de ejecuciones del agente, con `status` incluyendo `detenida_por_costo` y `detenida_por_tiempo`.
  - `benefactor_profile` (nueva): perfil aprendido por benefactor (`jsonb`, con los límites de tamaño descritos en DI-TECH-002 v2 §2.9).
  - `agent_proposals` (nueva): propuestas pendientes de revisión humana — lo único que el agente escribe directo.
  - Se confirmó que **no hizo falta tocar `benefits.status`**: `'inactivo'` ya estaba en el `CHECK` desde BD 1.0.0, y tanto MIA (`businessSearch.ts`, `discovery.ts`) como el admin ya lo excluyen correctamente en todo filtro beneficiario-facing — verificado por lectura directa del código, no se asumió.
- **Backfill de `merchants.mia_category_id` (regla aprobada):** cada comercio toma la categoría MIA de sus beneficios vía `category_equivalences`; si todos sus beneficios coinciden en una sola categoría se asigna esa, si no hay ninguna equivalencia o apuntan a categorías distintas cae en "Otros". Resultado real en `mia-dev`: 386 comercios asignados por coincidencia directa + 6 por ambigüedad a "Otros" en el primer paso, **83 comercios en "Otros" en total** tras el fallback final (0 quedaron sin categoría). Distribución completa: Moda 54, Gastronomía 45, Educación 41, Deporte y actividad física 32, Belleza y bienestar 23, Entretenimiento 22, Salud 21, Hogar 20, Mascotas 17, Supermercados 11, Autos y motos 9, Tecnología 7, Viajes y turismo 4, Servicios empresariales 2, Infantil 1, **Otros 83**.
- **Archivo:** `supabase/migrations/20261209180000_bd_1_2_0_sprint1_agente_vigilante.sql` (versionado).
- **Error durante la aplicación, corregido antes de confirmar:** la primera corrida falló en el backfill (`DISTINCT is not implemented for window functions` — Postgres no admite `COUNT(DISTINCT ...) OVER (...)`). Se corrigió a `COUNT(*) OVER (PARTITION BY merchant_id)` sobre el resultado ya agrupado por `(merchant_id, mia_category_id)` — equivalente correcto, ya que cada fila agrupada es una categoría distinta por comercio. Todo lo anterior a esa línea ya había aplicado limpio (es idempotente: `IF NOT EXISTS`/`ON CONFLICT DO NOTHING` en cada paso), así que se volvió a correr el archivo completo sin efectos secundarios.
- **Verificado end-to-end en `mia-dev`:** 0 errores tras la corrección. 16 categorías, 41 equivalencias, 0 comercios sin `mia_category_id` (392/392 asignados).
- **No aplicada en producción** — pendiente de PAUSA 3 (cierre de Entrega 1.2) y aprobación explícita del fundador.
- **Cómo revertir (solo aplicable en `mia-dev`, nada de esto llegó a producción):** `DROP TABLE agent_proposals, benefactor_profile, agent_runs, category_equivalences, mia_categories, benefactor_source_snapshots, benefactor_sources CASCADE`, `ALTER TABLE merchants DROP COLUMN mia_category_id, DROP COLUMN image_url, DROP COLUMN mia_category_set_by, DROP COLUMN mia_category_set_at`, `ALTER TABLE benefits DROP COLUMN source_identity_key, DROP COLUMN verified_at, DROP COLUMN consecutive_absences, DROP COLUMN last_confirmed_source_id`, `ALTER TABLE programs DROP COLUMN review_frequency, DROP COLUMN review_active, DROP COLUMN last_reviewed_at`.

---

## Estado de datos tras todos los cambios de arriba (verificado 2026-10-18, vía API de solo lectura)

404 beneficios (384 `activo`, 20 `pendiente_revision`) · 392 comercios (todos con `merged_into` nulo, ninguna fusión ejecutada) · 50 sedes · 54 vínculos sede↔descuento · 9 auditorías · 2 usuarios admin · 2 tareas · 9 beneficios de tarea. De los 404 descuentos, solo 11 tienen sedes vinculadas (los recalculados arriba) — los otros 393 siguen con cobertura manual.

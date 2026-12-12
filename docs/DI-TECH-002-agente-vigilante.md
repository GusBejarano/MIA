# DI-TECH-002 v5 — Diseño del agente vigilante (Entrega 1.2)

**Fecha:** 2026-12-11
**Reemplaza:** la sección "Diseño del agente" / Entrega 1.2 de `DI-TECH-S1 v1`, y las versiones v1/v2/v3 de este documento.
**Responde a (v2):** la respuesta de producto y CEO a DI-TECH-002 · PAUSA 1 (2026-12-09): enfoque aprobado, con 8 ajustes y 3 puntos a precisar, listados abajo con su solución. Las secciones 0-8 son v2 sin cambios (ya aprobadas, ya construidas y desplegadas en `mia-dev`).
**Responde a (v3):** el pedido de producto "Ajuste de producto a la Entrega 1.2 · Agente explorador" (2026-12-10) — ya construido y desplegado, sección 9 sin cambios en este addendum.
**Responde a (v4):** el pedido de producto "Ajuste de producto a la Entrega 1.2 · Reconciliación inicial y vista previa" (2026-12-11): la primera corrida real de USB Cali (sección 9) propuso sus 96 beneficios encontrados como "nuevo" en el 100% de los casos — el catálogo cargado a mano antes del agente no tiene `source_identity_key`, así que no había forma de reconocerlo. Este addendum agrega la sección 10 (reconciliación inicial + vista previa de propuestas rediseñada). **Ya construido, probado contra USB Cali real y desplegado en `dev` — ver resultado en 10.7.**

Vocabulario de este documento: Benefactor, Convenio, Comercio, Sede/Canal, Beneficio, Beneficiario. Nunca "afiliado". Sin menciones públicas de gamificación, MIACoins ni FIND ME.

---

## 0. Qué se verificó antes de diseñar (S1-SYNC2)

- `dev` y `main` idénticos en contenido; BD 1.1.0 viva y poblada en `mia-dev` (404/404 beneficios clasificados).
- No existe hoy ninguna tabla `agent_*`, `catalog_review*`, `benefactor_*`, `mia_categor*` ni `category_equival*` en `mia-dev`.
- No hay ningún bucket de Supabase Storage creado en `mia-dev` (`storage.buckets` vacío).
- `pg_trgm` **ya está habilitada** en `mia-dev` (`select extname from pg_extension` lo confirma) — no hace falta crear la extensión, solo usarla (ver ajuste 8).
- `benefits.status` solo tiene dos valores reales hoy: `activo`, `pendiente_revision`.
- Existe ya `admin_task_benefits` (`task_id`, `benefit_id`) uniendo `admin_tasks` con beneficios — se reutiliza (ver punto "por_vencer").

---

## 1. Respuestas a las preguntas de datos (sin cambios respecto a v1)

### 1.1 `category` vs `category_list`/`display_category_list`

Es lo mismo, derivado: `category_list` normaliza (minúsculas, sin tilde), `display_category_list` solo recorta espacios. **No hay vocabulario controlado hoy.** Evidencia real actualizada (conteo completo sobre beneficios `activo`/sin status):

| Categoría visible (texto del benefactor) | # beneficios |
|---|---|
| Convenios | 69 |
| Gastronomía | 47 |
| Moda | 43 |
| Educación | 21 |
| Salud | 21 |
| Acondicionamiento Físico | 19 |
| Entretenimiento | 17 |
| Mascotas | 17 |
| Educacion | 16 |
| Hogar | 16 |
| Salud y Belleza | 12 |
| Bienestar | 11 |
| Acondicionamiento fisico | 10 |
| Autos y Motos | 9 |
| Formación | 8 |
| Recreación | 8 |
| Otros servicios | 7 |
| Deporte | 5 |
| Hogar y construccion | 5 |
| Supermercado | 5 |
| Tecnología | 5 |
| Supermercados | 4 |
| Gastronomia | 3 |
| Hoteles y turismo | 3 |
| Servicios Empresariales | 2 |
| Hoteles y Turismo | 1 |
| Infantil | 1 |
| Otros | 1 |
| Retiro Kupi | 1 |
| Salud y belleza | 1 |

30 valores de visualización para lo que son, en la práctica, muchos menos conceptos reales (ver ajuste 5 para la lista propuesta de Categorías MIA).

### 1.2 Cobertura de `image_url` / `original_source_url`

`image_url`: 336/404 (83%). `original_source_url`: 9/404 (2%). El agente debe dejar siempre trazabilidad a la fuente (ver ajuste 3).

### 1.3 `merchants` hoy

Columnas reales: `id, name, created_at, nit, merged_into, nit_provisional`. Sin foto ni categoría por comercio — ambas nuevas en BD 1.2.0.

### 1.4 `affinities`

Se escribe, no se lee. Fuera de alcance (Capa 3, diferido a Sprint 2).

---

## 2. Modelo de datos — BD 1.2.0

### 2.1 Fuentes del benefactor — tabla `benefactor_sources`

Igual que v1: `id, program_id, mechanism (pagina_publica|documento_cargado), url, storage_path, label, is_active, created_at`.

Storage: bucket `benefactor-sources` en Supabase Storage (ya incluido en `@supabase/supabase-js`, sin dependencia nueva), **solo admins**, creado por mí en `mia-dev` ahora; en producción solo con tu aprobación explícita cuando llegue el momento.

### 2.2 Programación de revisión — columnas nuevas en `programs`

Igual que v1: `review_frequency (semanal|mensual) default semanal`, `review_active boolean default true`, `last_reviewed_at timestamptz`.

### 2.3 Snapshots de cada revisión de una fuente — tabla `benefactor_source_snapshots`

Igual que v1, con un cambio en cómo se calcula `content_hash` (**ajuste 7**):

- **`pagina_publica`:** el hash se calcula sobre el **texto limpio** del contenido (se quita HTML/scripts/estilos/menús/pie de página/banners de cookies, se normalizan espacios), no sobre el HTML completo. Así, un cambio de publicidad, de fecha en el pie de página, o de orden de un menú de navegación **no** dispara una llamada a la IA — solo un cambio real en el contenido de beneficios la dispara.
- **`documento_cargado`:** el hash se calcula sobre los bytes crudos del archivo (no hay HTML que limpiar). Esto es una simplificación consciente: si el benefactor resube el mismo PDF con solo un cambio de metadata (por ejemplo, la fecha de "modificado" del archivo), se dispara una llamada a la IA de todas formas. Es un costo mínimo y poco frecuente (un Haiku 5.5 extra, céntimos de dólar) — se documenta aquí como una ineficiencia conocida y aceptada, no oculta.

### 2.4 Identidad estable y verificación del beneficio — columnas nuevas en `benefits`

| Columna | Tipo | Nota |
|---|---|---|
| `source_identity_key` | text, nullable | comercio resuelto + título normalizado. Único junto con `source_program_id` |
| `verified_at` | timestamptz, nullable | **(ajuste 2)** ver abajo |
| `consecutive_absences` | int default 0 | se resetea a 0 en cuanto el beneficio vuelve a aparecer |
| `last_confirmed_source_id` | uuid fk nullable → `benefactor_sources.id` | **nueva**: qué fuente fue la última en confirmar la existencia de este beneficio |

**`verified_at` (ajuste 2) se actualiza en dos momentos, no solo uno:**

1. Al aprobar una propuesta sobre el beneficio (igual que en v1).
2. **Cuando una revisión lee una fuente sin cambios (hash igual) y el beneficio sigue "vivo" por esa fuente** — es decir: si `benefits.last_confirmed_source_id = S` y en esta revisión el hash de `S` no cambió, se actualiza `verified_at = now()` para todos los beneficios `status = 'activo'` con `last_confirmed_source_id = S`, sin gastar IA. Esto es lo que permite que "Verificado el [fecha]" (ver ajuste 4) se mantenga actualizado semana a semana aunque la fuente no haya cambiado, en vez de quedarse congelado en la última vez que hubo un cambio real.

`last_confirmed_source_id` se fija/actualiza cada vez que se aprueba una propuesta sobre ese beneficio, tomando la fuente del `source_snapshot_id` de la propuesta aprobada.

### 2.5 Categorías dobles — `mia_categories`, `category_equivalences`, `merchants.mia_category_id`

**Ajuste 1:** la clave de equivalencia es **por benefactor**, no global.

| Tabla/columna | Nota |
|---|---|
| `mia_categories` (`id`, `name`, `slug`, `created_at`) | vocabulario controlado, único global |
| `category_equivalences` (`id`, `program_id` fk → `programs.id`, `benefactor_category_text` normalizado, `mia_category_id` fk) | **único en (`program_id`, `benefactor_category_text`)**, no solo en el texto. Dos benefactores distintos que ambos escriben "Convenios" pueden necesitar equivalencias distintas (uno puede tener suficiente detalle para reclasificar, otro no) |
| `merchants.mia_category_id` | fk nullable → `mia_categories.id` |

**Ajuste 5 — Categorías MIA iniciales propuestas** (a partir de la tabla de la sección 1.1, uniendo variantes de tilde/mayúscula/singular-plural y **excluyendo los cajones genéricos**, que no son categorías reales sino falta de detalle del benefactor):

| Categoría MIA propuesta | Variantes del benefactor que se le equiparán |
|---|---|
| Gastronomía | Gastronomía, Gastronomia |
| Moda | Moda |
| Educación | Educación, Educacion, Formación |
| Salud y Belleza | Salud, Salud y Belleza, Salud y belleza, Bienestar |
| Acondicionamiento Físico | Acondicionamiento Físico, Acondicionamiento fisico, Deporte |
| Entretenimiento | Entretenimiento, Recreación |
| Mascotas | Mascotas |
| Hogar | Hogar, Hogar y construccion |
| Autos y Motos | Autos y Motos |
| Supermercados | Supermercado, Supermercados |
| Tecnología | Tecnología |
| Hoteles y Turismo | Hoteles y turismo, Hoteles y Turismo |
| Servicios Empresariales | Servicios Empresariales |
| Infantil | Infantil |

**Sin equivalencia automática propuesta** (quedan pendientes de revisión manual, beneficio por beneficio, porque la etiqueta no dice nada del beneficio real): "Convenios" (69 beneficios, mayoría USB Cali), "Otros", "Otros servicios", "Retiro Kupi" (este último parece una categoría interna de un benefactor específico, no un tipo de beneficio).

**Esta lista y sus equivalencias no se cargan a `mia_categories`/`category_equivalences` hasta que la apruebes explícitamente** — queda planteada aquí como propuesta de Fase 2, no como dato ya insertado.

### 2.6 Foto del comercio — `merchants.image_url`

Igual que v1.

### 2.7 Trazabilidad al aprobar — `benefits.original_source_url` (ajuste 3)

Al aprobar una propuesta, además de actualizar los campos del beneficio, se fija `benefits.original_source_url`:

- Si la fuente es `pagina_publica` → la `url` de la fuente, tal cual.
- Si la fuente es `documento_cargado` → **no** se expone el `storage_path` directo (el bucket es privado, solo-admin). Se guarda una URL interna de la propia app, ej. `/beneficios/{benefit_id}/condiciones-oficiales`, que al ser visitada resuelve en el servidor una URL firmada de Storage de corta duración y redirige/sirve el archivo. Así el documento es visible para cualquiera con el enlace (beneficiario incluido, vía el botón "Ver condiciones oficiales" de la app — ajuste 4) sin tener que hacer público el bucket completo.

### 2.8 Historial de ejecuciones del agente — tabla `agent_runs`

Igual que v1, con un estado nuevo para el límite de tiempo de Netlify (ver sección 3):

`status` check (`en_progreso`, `completada`, `fallida`, `detenida_por_costo`, **`detenida_por_tiempo`**).

Columnas iguales a v1: `id, program_id, started_at, finished_at, triggered_by (programada|manual), sources_reviewed, changes_detected, proposals_created, input_tokens, output_tokens, cost_usd, error_detail`.

### 2.9 Perfil del benefactor — tabla `benefactor_profile` (precisado)

| Columna | Tipo |
|---|---|
| `id` | uuid pk |
| `program_id` | uuid fk único → `programs.id` |
| `profile` | jsonb |
| `version` | int |
| `updated_at` | timestamptz |

**Qué guarda `profile` exactamente:**

```json
{
  "extraction_notes": "Texto breve acumulado: patrones aprendidos de este benefactor.",
  "known_patterns": { "formato_fecha": "DD/MM/AAAA", "omite_telefono": true },
  "correction_examples": [
    { "campo": "valid_until", "antes": "31/12/26", "despues": "2026-12-31" }
  ]
}
```

- `extraction_notes`: resumen en prosa, con un **límite duro de ~2.000 caracteres**. No crece sin control: se reescribe (no se le va agregando texto indefinidamente) cada vez que se resume.
- `correction_examples`: lista de **máximo 10** elementos — al llegar al 11, se descarta el más antiguo.
- `known_patterns`: pares clave-valor simples, sin límite estricto pero en la práctica son pocos (formato de fecha, qué campos suele omitir, etc.).

**Cómo se usa en la siguiente extracción:** al construir el prompt de extracción para un benefactor, se incluye `extraction_notes` + los `correction_examples` como ejemplos de pocos disparos ("few-shot"), antes del contenido de la fuente. El tamaño total queda acotado (≈2.000 caracteres + 10 ejemplos cortos), así que no infla el costo por revisión de forma relevante.

**Cómo se actualiza:** cada vez que un humano usa "Corregir y aprobar" sobre una propuesta (edita algo antes de aprobar), se guarda esa corrección puntual en `correction_examples`. Periódicamente (cada N correcciones nuevas, ej. cada 5, o una vez por semana, lo que ocurra primero) se dispara una sola llamada a Sonnet 5.5 que relee `extraction_notes` + las correcciones nuevas y devuelve un `extraction_notes` actualizado y reescrito (no un apéndice) — ahí se incrementa `version`. Esta llamada es poco frecuente (no por revisión), así que su costo es despreciable frente al tope de USD 0.50 por revisión.

### 2.10 Propuestas del agente — tabla `agent_proposals`

Igual que v1: `id, run_id, program_id, proposal_type (nuevo|cambio|por_vencer|inactivar), benefit_id, merchant_id, proposed_data, previous_data, confidence, confidence_reason, source_snapshot_id, status (pendiente|aprobada|corregida_y_aprobada|rechazada), reviewed_by, reviewed_at, created_at`.

**Qué pasa al aprobar cada tipo, en concreto:**

- **`nuevo`**: se crea la fila en `benefits` (y en `merchants` si el comercio también es nuevo) con `proposed_data`, `verified_at = now()`, `original_source_url` fijado (2.7), `last_confirmed_source_id` fijado.
- **`cambio`**: se actualiza la fila existente de `benefits` con los campos de `proposed_data`, mismo fijado de `verified_at`/`original_source_url`/`last_confirmed_source_id`.
- **`inactivar`**: se cambia `benefits.status` a un valor de inactivo (nunca se borra la fila — el beneficio sigue existiendo en la base, solo deja de mostrarse).
- **`por_vencer` (precisado):** este tipo **no modifica el beneficio**. Aprobarlo crea una fila en la tabla ya existente `admin_tasks` (reutilizada, sin tabla nueva) — ej. con `category` describiendo "seguimiento de vencimiento" y `program_id` del benefactor — enlazada al beneficio vía la tabla ya existente `admin_task_benefits`. Es decir: aprobar un "por_vencer" genera una tarea para que una persona del equipo contacte al benefactor sobre la renovación; el beneficio solo cambia cuando, en una revisión futura, la fuente confirme una nueva fecha (eso llega como una propuesta `cambio` aparte).

---

## 3. Cómo corre el agente (precisado: límites reales de Netlify)

Dato verificado contra la documentación de Netlify (2026-12-09):

- Una **Scheduled Function** estándar tiene un límite de ejecución de **30 segundos** — insuficiente para leer varias fuentes y llamar a la IA.
- Una **Background Function** corre hasta **15 minutos**, disponible en todos los planes (incluido el gratuito). Si falla, Netlify reintenta automáticamente (1 minuto después, y de nuevo 2 minutos más tarde si vuelve a fallar).

**Arquitectura resultante (corrige el diseño de v1):**

- La **Scheduled Function** (cron, ligera, cabe en 30s) **no hace el trabajo pesado** — solo consulta qué benefactores con `review_active = true` ya cumplieron su `review_frequency`, y por cada uno dispara una **Background Function** (invocación HTTP con `background = true`, respuesta inmediata 202).
- La **Background Function** es la que de verdad recorre las fuentes del benefactor, calcula hashes, llama a la IA si hace falta, y genera las propuestas — con hasta 15 minutos de margen.
- **"Probar revisión"** en el panel llama **directamente** a la misma Background Function (mismo código, sin pasar por el cron), para un solo benefactor.

**Qué pasa con un PDF grande (o muchas fuentes) que no alcance en 15 minutos:**

- Cada fuente se procesa de punta a punta antes de pasar a la siguiente (como en v1) — nada queda a medias dentro de una fuente.
- Antes de empezar cada fuente nueva, la función revisa el tiempo transcurrido. Si ya pasaron ~13 minutos (margen de seguridad antes del límite de 15), **se detiene limpiamente**: marca el `agent_run` como `detenida_por_tiempo`, deja registradas las fuentes ya procesadas, y no toca las que quedaron pendientes.
- Como la detección de cambio es por hash y es idempotente, **no se pierde ni se duplica nada**: las fuentes pendientes simplemente se vuelven a intentar en la próxima corrida (programada o manual), y las que ya se revisaron esta vez no se reprocesan si no cambiaron.
- En la práctica, un documento único (aunque sea grande) se lee en una sola llamada a la API —Claude admite PDFs de forma nativa— y tarda segundos, no minutos; el límite de 15 minutos solo sería un riesgo real para un benefactor con muchísimas fuentes cambiando todas a la vez el mismo día, un caso raro.

---

## 4. Ciclo de revisión

1. **Detectar cambio (sin IA):** por fuente activa, se descarga el contenido, se limpia (si es `pagina_publica`) y se hashea (ver 2.3). Si el hash es igual al último guardado:
   - se actualiza `programs.last_reviewed_at`,
   - y se actualiza `verified_at = now()` en los beneficios `activo` cuyo `last_confirmed_source_id` sea esa fuente (ajuste 2) — sin gastar IA.
   - Si es distinto, sigue al paso 2.
2. **Extraer con el perfil:** se envía el contenido (o el PDF directo) a **Haiku 5.5**, junto con `extraction_notes` + `correction_examples` del `benefactor_profile` (2.9), pidiendo la lista estructurada de beneficios.
3. **Emparejar contra el catálogo** (ajuste 8, usando `pg_trgm`, ya habilitado en `mia-dev`):
   - coincidencia exacta de `source_identity_key` → candidato a `cambio`.
   - sin coincidencia exacta, pero mismo `merchant_id` **y** título con similitud alta (`similarity(title, candidato) > 0.5`, vía `pg_trgm`) contra un beneficio existente que esta ronda no apareció → también candidato a `cambio` (evita proponer un "nuevo" + una "ausencia" cuando el benefactor solo reformuló el mismo beneficio).
   - sin ninguna coincidencia → candidato a `nuevo`.
   - un beneficio `activo` que no apareció en ninguna fuente leída con éxito esta ronda → sube `consecutive_absences` (con la excepción del punto 4 siguiente); en 2 consecutivas → candidato a `inactivar`.
4. **Regla de fuente no leída (ajuste 6):** si **alguna** fuente activa de un benefactor no se pudo leer en esta revisión (error de red, documento corrupto, etc.), **ningún beneficio de ese benefactor suma `consecutive_absences` en esta revisión** — no hay suficiente información para concluir ausencia. Se registra el fallo en `agent_runs.error_detail` y se reintenta en la siguiente corrida.
5. **Validar y puntuar confianza:** igual que v1 (`alto`/`medio`/`bajo`), sin aprobación automática en ningún nivel.
6. **Segunda pasada en confianza baja:** los candidatos `bajo` se reenvían a **Sonnet 5.5** con más contexto para una segunda opinión antes de insertarse como propuesta — sigue sin ser aprobación automática, solo mejora la calidad de lo que ve el humano.
7. **Proponer:** se inserta la fila en `agent_proposals`.

---

## 5. Pantallas de administración a construir

- **Benefactores → Fuentes:** alta/edición/inactivación de `benefactor_sources`, frecuencia de revisión.
- **Revisiones:** historial de `agent_runs` (incluye el nuevo estado `detenida_por_tiempo`), botón "Probar revisión".
- **Propuestas pendientes:** bandeja de `agent_proposals`, diff `previous_data` vs `proposed_data`, enlace a la fuente, confianza, Aprobar / Corregir y aprobar / Rechazar.
- **Categorías MIA:** vocabulario controlado y cola de equivalencias nuevas (incluye cargar la lista inicial de la sección 2.5, una vez aprobada).
- **Informe de vigencia por categoría del benefactor:** igual que v1.

---

## 6. S1-B9 — App 2.7.0 (beneficiario), ajuste 4

Se agrega al alcance de esta entrega, del lado de la app del beneficiario:

- **Búsqueda y filtros por Categoría MIA** (no por el texto crudo del benefactor) — usa `merchants.mia_category_id`.
- **Insignia "Verificado el [fecha]"** — usa `benefits.verified_at` (ya se mantiene fresco aunque la fuente no cambie, ver 2.4).
- **Botón "Ver condiciones oficiales"** — usa `benefits.original_source_url` (2.7); si está vacío (beneficio aún no pasó por el agente), el botón no se muestra.
- **Foto del comercio con respaldo:** se muestra `merchants.image_url` si existe; si no, se usa `benefits.image_url` (el campo que ya existe hoy, con 83% de cobertura) como respaldo — así no hay huecos visuales mientras se va poblando la foto de comercio.

---

## 7. Costos estimados (sin cambios respecto a v1)

Haiku 5.5 (USD 0.10/0.50 por millón de tokens, entrada/salida) para extracción; Sonnet 5.5 (USD 2.00/10.00) solo para la segunda pasada sobre confianza baja. Caso USB Cali: ~USD 0.02 una primera carga completa, ~USD 0.003–0.005 una revisión normal, hasta ~USD 0.08 en el peor caso con segunda pasada — bien por debajo del tope de USD 0.50, que queda como control de seguridad en código (`detenida_por_costo`), no como gasto esperado.

---

## 8. Riesgos y fuera de alcance

Igual que v1, más:

- **Documentos privados y el botón público:** el mecanismo de URL firmada (2.7) depende de que la ruta interna de la app esté bien protegida contra enumeración (un `benefit_id` no debe permitir adivinar otros); se construirá con el mismo cuidado que las rutas de recuperación de contraseña del panel admin.
- **pg_trgm con falsos positivos:** un umbral de similitud de título (0.5) puede, en casos raros, emparejar dos beneficios distintos del mismo comercio que por coincidencia tienen títulos parecidos. Mitigado por: nunca es automático, el humano ve el diff antes de aprobar.

---

## 9. Agente explorador — exploración guiada por IA (addendum v3)

Hoy cada `benefactor_sources` es una página o documento dado de alta a mano. Para un benefactor como USB Cali, con decenas de páginas y un PDF por beneficio, eso no escala. Este addendum agrega un modo de **exploración**: desde una única URL semilla, la IA decide qué enlaces seguir, como lo haría una persona — no hay una regla fija de "sigue todo lo que tenga /beneficios/ en la ruta".

### 9.1 Marcar una fuente como semilla de exploración

Columnas nuevas en `benefactor_sources` (solo tienen sentido cuando `mechanism = 'pagina_publica'`):

| Columna | Tipo | Nota |
|---|---|---|
| `explore` | boolean default false | si es `true`, esta fuente es una **semilla**: no se trata como una página única a hashear, sino como el punto de partida de una exploración |
| `parent_source_id` | uuid fk nullable → `benefactor_sources.id` | solo en sub-fuentes descubiertas por exploración: apunta siempre a la semilla (no a la página intermedia que enlazó hacia ella — la cadena completa de navegación vive en el mapa de la sección 9.3, no en la BD relacional) |
| `explore_max_pages` | int default 200 | tope de páginas distintas visitadas por corrida de exploración |
| `explore_max_pdf_mb` | int default 10 | tope de tamaño por PDF; uno más grande se descarta (queda en "descartadas", 9.3) sin leerlo |
| `explore_pause_ms` | int default 500 | pausa entre visitas sucesivas al mismo dominio (cortesía con el sitio del benefactor, evita parecer un ataque) |
| `explore_cost_cap_usd` | numeric default 2.00 | tope de costo de IA **de la exploración**, separado del tope de USD 0.50 de la revisión semanal (ver 9.5) |
| `explore_frequency` | text (`mensual`\|`semanal`) default `mensual` | cada cuánto se repite una exploración **completa** (no confundir con la revisión semanal normal de las sub-fuentes ya mapeadas, 9.4) |
| `last_explored_at` | timestamptz nullable | cuándo terminó la última exploración completa |

Solo estas columnas son nuevas; una semilla sigue siendo una fila de `benefactor_sources` como cualquier otra (mismo `program_id`, misma tabla).

### 9.2 Cómo decide la IA qué enlaces seguir

Por cada página visitada durante una exploración:

1. Se descarga el HTML, se limpia a texto (igual que 2.3) y, aparte, se extraen todos los `<a href>` de esa misma página (texto ancla + URL resuelta a absoluta), **filtrados primero por código a solo las del mismo dominio del benefactor** — la IA nunca ve ni puede proponer seguir un enlace externo.
2. Ese texto limpio + la lista de enlaces candidatos (con su texto ancla) se envían a **Haiku 5.5** en un solo prompt, pidiendo clasificar la página en una de tres categorías:
   - `tiene_beneficios`: la página en sí describe uno o más beneficios concretos.
   - `lleva_a_beneficios`: no tiene beneficios ella misma, pero por su contenido/estructura (ej. un índice de categorías, un menú de "Convenios") es razonable seguir explorando desde aquí.
   - `descartar`: no tiene relación (noticias, admisiones, contacto, prensa, trabaja con nosotros, etc.).
3. Si la clasificación es `lleva_a_beneficios`, la misma llamada devuelve **la sublista de enlaces que vale la pena seguir**, cada uno con una razón breve (para el informe de descartadas, 9.3). La IA puede descartar enlaces de la misma página que a simple vista parecen irrelevantes (ej. "Política de privacidad" dentro del pie de página), sin necesidad de visitarlos.
4. Si la clasificación es `tiene_beneficios`, en esa misma pasada ya se envía el contenido a extracción normal (Haiku 5.5, igual que el paso 2 del ciclo existente en la sección 4) — no se visita la página dos veces.

Un PDF enlazado se detecta por `content-type`/extensión antes de descargar el cuerpo completo (para poder aplicar el tope de tamaño de 9.1 sin bajar el archivo entero si excede el límite); si pasa el filtro de tamaño, se lee como **documento PDF nativo** (bloque de documento de la API de Claude, igual que ya soporta `extractBenefits` para `documento_cargado` — sin librería nueva) y se clasifica igual que una página: puede ser `tiene_beneficios` directamente.

### 9.3 El mapa del benefactor

El resultado de cada exploración se guarda en `benefactor_profile.profile` (misma tabla de 2.9, no una tabla nueva), bajo una clave nueva `site_map`:

```json
{
  "site_map": {
    "seed_source_id": "uuid",
    "last_explored_at": "2026-12-10T...",
    "paginas_con_beneficios": [
      { "source_id": "uuid", "url": "https://usbcali.edu.co/.../pagina-x", "descubierta_via": "https://usbcali.edu.co/mas-beneficios" }
    ],
    "pdf_encontrados": [
      { "source_id": "uuid", "url": "https://usbcali.edu.co/.../beneficio-y.pdf", "descubierta_via": "https://usbcali.edu.co/.../pagina-x", "tamano_mb": 1.2 }
    ],
    "descartadas": [
      { "url": "https://usbcali.edu.co/noticias", "motivo": "seccion de noticias, sin relacion con beneficios" },
      { "url": "https://usbcali.edu.co/.../folleto-grande.pdf", "motivo": "PDF de 14 MB, excede el tope de 10 MB" }
    ],
    "paginas_visitadas_total": 87,
    "detenida_por": null
  }
}
```

Cada entrada de `paginas_con_beneficios`/`pdf_encontrados` corresponde 1 a 1 con una fila real nueva en `benefactor_sources` (`parent_source_id` = la semilla, `url` = la URL exacta de esa página o PDF, `content_hash` calculado igual que en 2.3 según su tipo) — esas son las **sub-fuentes** que de ahí en adelante entran al ciclo de revisión normal de la sección 4, exactamente igual que una fuente dada de alta a mano. `descartadas` **no** genera filas en `benefactor_sources` — vive solo en el JSON, para el informe de operación (9.8); no tiene sentido revisarlas de nuevo en cada corrida semanal, solo se reconsideran en la siguiente exploración completa (9.4), porque el contenido de una página descartada puede cambiar con el tiempo.

### 9.4 Revisión semanal vs. re-exploración completa

- **Revisión semanal** (igual que hoy, sección 4): va directo a las sub-fuentes ya mapeadas (`benefactor_sources` con `parent_source_id` = la semilla), sin volver a decidir navegación. Si el hash de una sub-fuente cambió, se extrae de nuevo (gasta del tope de USD 0.50 semanal, sin cambios respecto a v2).
- **Enlaces nuevos encontrados en una página ya mapeada:** si una sub-fuente de tipo página (no PDF) cambió de hash en la revisión semanal, además de re-extraer sus beneficios se vuelve a correr el paso 9.2 (clasificación + enlaces) sobre su contenido actual. Si aparecen enlaces que no están ya en el mapa, se exploran (mismo mecanismo de 9.2), acotado por el mismo tope de páginas/costo de exploración (9.1) — **no** por el tope semanal de USD 0.50. Si una página no cambió de hash, no se revisan sus enlaces (se asume que la estructura sigue igual), así que esto no agrega costo en la mayoría de las revisiones semanales.
- **Re-exploración completa:** por defecto mensual (`explore_frequency`), recorre el sitio desde la semilla otra vez completo (ignorando el mapa anterior para la navegación, aunque sí reutiliza los hashes ya guardados de las sub-fuentes que no cambiaron, para no gastar IA de más). Sirve para encontrar páginas nuevas que no se llegan a descubrir solo por "enlaces nuevos en páginas ya mapeadas" (ej. una sección totalmente nueva del sitio). También disponible bajo demanda con un botón **"Explorar de nuevo"** en el panel admin, que fuerza esta re-exploración completa sin esperar a `explore_frequency`.

### 9.5 Topes de costo y de tiempo

- **Costo de exploración:** `explore_cost_cap_usd` (default USD 2.00) es un tope **acumulado por corrida de exploración** (inicial, mensual, o manual vía "Explorar de nuevo"), separado del tope de USD 0.50 de la revisión semanal — cubre tanto las llamadas de clasificación/navegación (9.2) como la extracción de beneficios de las páginas/PDF que resultan `tiene_beneficios` durante esa misma exploración. Se revisa antes de visitar cada página nueva, igual que hoy se revisa antes de cada fuente en la revisión semanal (sección 3).
- **Tiempo:** la exploración corre dentro de la misma Background Function (hasta 15 min reales, sección 3). Si se acerca al límite de tiempo antes de agotar el tope de páginas o de costo, se detiene limpio igual que hoy (`detenida_por_tiempo`), dejando el mapa parcial guardado (lo ya visitado no se repite en la siguiente corrida) y registrando en `site_map.detenida_por` el motivo ("tiempo").
- **Páginas:** si se llega a `explore_max_pages` antes de agotar tiempo o costo, la corrida **no es un error** — se detiene y se marca `agent_runs.status = 'completada'` (parcial), con `site_map.detenida_por = "limite_de_paginas"` y el resto de la frontera de enlaces pendientes guardada para continuar en la siguiente corrida de exploración, sin repetir lo ya visitado (misma lógica de reanudación idempotente que ya existe para fuentes no exploradas, sección 3).

### 9.6 Trazabilidad al aprobar

Sin cambios de diseño respecto a 2.7: `original_source_url` se fija con la `url` de la **sub-fuente específica** (la página o el PDF exacto de donde salió ese beneficio en particular), no con la URL de la semilla — esto ya funciona porque cada sub-fuente descubierta por exploración es una fila de `benefactor_sources` con su propia `url`, igual que una fuente dada de alta a mano.

### 9.7 Ausencias con exploración

Extiende la regla del ajuste 6 (sección 4, paso 4) al caso granular de sub-fuentes: un beneficio solo suma `consecutive_absences` si **(a)** su sub-fuente específica (la página o el PDF del mapa del que salió) se intentó leer en esta corrida y ya no está enlazada desde la página que antes la enlazaba, o responde con error (404/410/etc.), **y (b)** la página semilla de ese benefactor se leyó con éxito en esta misma corrida. Si la semilla falló, no se concluye nada sobre ninguna sub-fuente suya (igual espíritu que hoy: sin suficiente información, no hay ausencia). Si la sub-fuente ya no está enlazada **pero su URL todavía responde directamente** (ej. un PDF que sigue publicado pero ya no referenciado desde ningún menú), igual cuenta como señal de ausencia — lo que importa es si sigue siendo parte navegable del catálogo del benefactor, no solo si el archivo existe.

### 9.8 Informe de operación

Nueva vista en el panel (dentro de Vigilante, pestaña **Revisiones**, al expandir el detalle de una corrida de exploración — reutiliza el detalle por benefactor que ya existe) mostrando, por corrida: páginas visitadas, páginas con beneficios, PDF leídos, secciones descartadas (URL + motivo, de `site_map.descartadas`), beneficios encontrados, y costo real — todo se lee de `benefactor_profile.profile.site_map` + `agent_proposals`/`agent_runs` de esa corrida; no requiere tabla nueva para el informe en sí.

### 9.9 Alcance y lo que no cambia

- Solo aplica a `mechanism = 'pagina_publica'` con `explore = true`. Una fuente `documento_cargado` o una `pagina_publica` sin `explore` sigue funcionando exactamente igual que en v2 (sección 2.1, 2.3) — este addendum no es obligatorio para benefactores donde dar de alta cada fuente a mano ya es manejable.
- Las categorías MIA, el perfil de extracción (2.9), el emparejamiento `pg_trgm` (4.3), y todo el resto del ciclo de revisión y de las propuestas (sección 2.10, 4, 5) se aplican sin cambios a las sub-fuentes descubiertas por exploración — para el resto del sistema, una sub-fuente es una `benefactor_sources` más.

---

## 10. Reconciliación inicial y vista previa de propuestas (addendum v4)

### 10.1 Disparador

Al arrancar `runBenefactorReview(programId)`, si el benefactor tiene algún beneficio `status = 'activo'` con `source_identity_key is null`, la corrida completa entra en **modo reconciliación**: toda propuesta que se construya (fuentes normales y sub-fuentes de exploración, sección 9) pasa primero por el emparejamiento difuso de 10.2 en vez de ir directo a la comparación por identidad exacta. No es una corrida separada ni un botón nuevo — es automático, y deja de activarse solo cuando ya no quedan beneficios activos sin `source_identity_key` para ese benefactor (se van resolviendo a medida que se aprueban sus propuestas `confirmar`/`cambio`).

### 10.2 Emparejamiento (comercio + título)

Función SQL `find_reconciliation_match(programId, merchantName, title)` (pg_trgm, igual mecanismo que `find_absent_benefit_match` del ajuste 8, sección 4): compara el comercio y el título del hallazgo contra los beneficios activos del benefactor que todavía no tienen `source_identity_key`, y devuelve hasta 5 candidatos con similitud de comercio, de título, y un puntaje combinado (60 % comercio / 40 % título).

- **Similitud alta en ambos campos** (comercio ≥ 0.7, título ≥ 0.5): se acepta sin gastar IA.
- **Similitud ambigua** (comercio ≥ 0.3 pero no ambos altos): Haiku 5.5 decide comparando el par completo (comercio+título del hallazgo vs. comercio+título del candidato) — ver "casos dudosos" en el pedido de producto. El prompt le pide explícitamente tratar como beneficios **distintos** un título existente tipo "placeholder" (título = nombre del comercio, sin contenido real — el caso real de USB Cali) frente a un hallazgo con contenido específico, para no fusionar ambos por error.
- **Sin candidato por encima del mínimo, o Haiku dice que no es el mismo:** se trata como sin emparejamiento razonable y cae al flujo normal (`buildProposalDraft`), que para un benefactor en reconciliación siempre termina en "nuevo" (no hay `source_identity_key` exacto ni ausencias previas que disparen el emparejamiento difuso de ausencias).
- Dentro de una misma corrida, un beneficio existente ya reclamado por un hallazgo no puede ser reclamado por otro (`claimedBenefitIds`).
- El `merchant_id` del comercio ya resuelto por el emparejamiento se guarda en la propuesta y se usa tal cual al aprobarla — nunca se vuelve a buscar por nombre exacto (ver corrección en 10.6), porque el punto del emparejamiento difuso es justamente que el texto no tiene por qué coincidir.

### 10.3 Resultado en cuatro grupos

1. **`confirmar`** (tipo de propuesta nuevo, BD 1.2.2): el emparejamiento encontró el mismo beneficio y ningún campo cambió. Al aprobarla (una por una o en bloque) se le fija `source_identity_key`, `verified_at`, `original_source_url` y `last_confirmed_source_id` — nunca cambia contenido.
2. **`cambio`**: mismo emparejamiento, pero algún campo (título, categoría, condiciones, vigencia, dirección, ciudad) difiere — se aplica igual que cualquier "cambio" normal.
3. **`nuevo`**: sin emparejamiento razonable (sección 10.2).
4. **"No encontrado en la fuente"** (reutiliza el tipo `inactivar` existente, con su propio `confidence_reason`): beneficios activos sin `source_identity_key` que ningún hallazgo de esta corrida reclamó. **No suman `consecutive_absences`** — quedan listos para revisión manual, y la regla de dos ausencias (ajuste 6) empieza a aplicarles desde la siguiente revisión normal, una vez ya tengan `source_identity_key`.

### 10.4 Las propuestas de antes de reconciliar

Nuevo estado `reemplazada` (BD 1.2.2) en `agent_proposals`: al activarse el modo reconciliación, todas las propuestas `pendiente` de ese benefactor se marcan `reemplazada` (nunca se borran) antes de generar las nuevas — evita que las 96 propuestas "nuevo" de la primera corrida (sin saber del catálogo existente) queden mezcladas con las de la reconciliación.

### 10.5 Vista previa de Propuestas pendientes

Pestaña **Propuestas** rediseñada: contador por tipo (nuevo/cambio/confirmar/inactivar/por vencer) y filtros por tipo y por confianza. `confirmar` se muestra como lista compacta con selección múltiple y "Aprobar seleccionados" (una falla no bloquea las demás). El resto sigue como tarjeta: `cambio` resalta los campos que cambiaron ("Actual" vs. "Propuesto · Cambió"), `inactivar` muestra el aviso "Dejará de mostrarse", y todas tienen un botón "Ver fuente" (resuelve la URL o el documento real de la fuente) y los datos técnicos (JSON completo) plegados bajo "Ver datos técnicos" en vez de siempre visibles.

Nota de alcance: no se reutilizó literalmente el componente de tarjeta de la app del beneficiario (es una interfaz de chat en otra pila de renderizado) — se construyó una tarjeta nativa del panel admin con la misma información (comercio, categoría, condiciones, fuente) y el mismo criterio visual (antes/después resaltado, aviso de inactivación).

### 10.6 Dos correcciones que salieron de esto

- **`merchant_id` al aplicar una propuesta:** `applyBenefitUpsert` volvía a resolver el comercio por `ILIKE` exacto contra `merchants.name` en vez de usar el `merchant_id` que la propuesta ya trae — inofensivo en el flujo normal (el texto siempre coincidía), pero habría creado comercios duplicados en reconciliación (el punto del emparejamiento difuso es que el texto *no* coincide). Ahora se usa el `merchant_id` de la propuesta cuando existe.
- **Breadcrumb "undefined" en el detalle de beneficio** (bug visto en dev, ej. "undefined › USB Cali › Gastronomía"): `viewDetailId` (tarjeta tocada desde el home) entra al motor de chat antes de que se resuelva el stage de ubicación, así que en la sesión de fondo `profile.city` podía quedar vacío aunque el usuario ya tuviera ciudad guardada de antes. Se resuelve ahora contra el perfil guardado en vez de interpolar `undefined`.
- Versión del panel admin actualizada (`ADMIN_VERSION`, mostrada en el layout) para reflejar lo entregado en Entrega 1.2 hasta ahora.

### 10.7 Resultado real de la primera reconciliación de USB Cali

Corrida en `dev` el 2026-12-11 contra los 96 beneficios activos reales de USB Cali (0 con `source_identity_key` al empezar). Resultado final, en propuestas pendientes:

| Grupo | Propuestas pendientes |
|---|---|
| `confirmar` | 0 |
| `cambio` | 1 |
| `nuevo` | 114 |
| `inactivar` ("no encontrado en la fuente") | 95 |
| **Total** | **210** |

> **⚠️ Corrección (v5, DI-TECH-S1.2 corrección v1, 2026-12-11):** la lectura de abajo ("94 son placeholder") es **incorrecta** y queda retractada — validado en vivo contra la fuente: los beneficios de USB Cali **no son placeholders**, tienen contenido real (título = nombre del comercio o del programa, categoría, condiciones, instrucciones de reclamo). El verdadero problema era que la extracción ponía el **texto del descuento** en `title` en vez del nombre del comercio/programa, y el emparejamiento comparaba por título antes que por comercio — con eso roto, casi nada emparejaba aunque el comercio sí existiera. Ver sección 11 (corrección completa) y nunca usar esta conclusión en lógica nueva.

Lectura (incorrecta, ver nota arriba): de los 96 beneficios activos de hoy, 94 son "placeholder" (`title` = nombre del comercio, sin contenido real — ver hallazgo de la Entrega 1.2 inicial) y el sitio real tiene contenido mucho más rico que esos 94 renglones (páginas con varios beneficios por comercio, ej. 8 tipos de beca distintos de la propia USB Cali) — por diseño, Haiku trata un placeholder sin contenido y un hallazgo con contenido real como beneficios **distintos** (sección 10.2), así que casi todo cayó en `nuevo` en vez de fusionarse por error con el placeholder. Al aprobar cada `nuevo`, el placeholder viejo del mismo comercio se inactivaba solo (función `inactivatePlaceholderDuplicate`, **eliminada en v5** — nunca se inactiva nada sin aprobación humana explícita de una propuesta `inactivar`). Los 95 `inactivar` son placeholders que ningún hallazgo de esta corrida reclamó todavía — quedan para revisión manual, sin contar como ausencia.

**Costo de la corrida final limpia (completa, sin cortes):** USD 0.6366 (334 441 tokens de entrada, 75 737 de salida). El benefactor es grande (~107 páginas/PDF) y tuvo que reconciliar todo su contenido por primera vez — no es comparable al costo semanal normal (ese sí vuelve a ser casi gratis, el cache de hash sigue aplicando igual que siempre).

**Dos bugs reales encontrados y corregidos durante esta prueba** (los tres commits después del addendum):
1. El atajo de "página ya mapeada, sin cambios" no le daba ninguna oportunidad de reconciliar a esas sub-fuentes — todo caía en "no encontrado" solo por no haber cambiado de contenido.
2. Un benefactor grande no reconcilia en una sola corrida (tope de 13 min); sin una marca de "esta corrida ya era de reconciliación", cada reintento volvía a marcar como reemplazadas las propuestas del intento anterior y nunca avanzaba. Se agregó `agent_runs.is_reconciliation` (BD 1.2.3).
3. El chequeo de "ya se reconcilió esta página" usaba `maybeSingle()`, que falla en silencio cuando una página tiene más de un beneficio (ej. la página de becas) — duplicaba esas páginas en cada reintento. Se corrigió a traer todas las filas.

Las 210 propuestas quedaron pendientes en `dev` — **las 210 se marcaron `reemplazada` al ejecutar la corrección v5** (nunca borradas), ver sección 11.1.

---

## 11. Corrección de reconciliación, aprendizaje acumulativo y vista previa con tarjetas (addendum v5)

Ejecutado a partir de "Prompt para Claude Code — Entrega 1.2: corrección de reconciliación, aprendizaje acumulativo y vista previa con tarjetas" (DI-TECH-S1.2 corrección v1, 2026-12-11) — ver nota de corrección en 10.7.

### 11.1 Detener y revertir

- `inactivatePlaceholderDuplicate` (función + su llamada en `applyBenefitUpsert`) se eliminó por completo de `proposalActions.ts`. Nada se inactiva ya sin una propuesta `inactivar` aprobada explícitamente por un humano — sin excepciones ni efectos secundarios de aprobar otros tipos.
- Las 210 propuestas pendientes de USB Cali (de la reconciliación inicial v4) se marcaron `reemplazada` por SQL directo (nunca se borran).
- Verificado por consulta: los 96 beneficios de USB Cali siguen `status = 'activo'` — ninguna prueba de esta sesión alteró el catálogo real.

### 11.2 Contrato de extracción

`EXTRACTION_INSTRUCTIONS` (`claudeAgentClient.ts`) y `ExtractedBenefit` (`types.ts`) quedan así:

- **`title`**: el nombre con el que el beneficiario reconoce el beneficio — el nombre del comercio (ej. "Sushi Green") o del programa cuando tiene nombre propio (ej. "Estrella Cero"). **Nunca** el texto del descuento.
- El valor del descuento va **solo** en `conditions`, en texto libre. No existe ni se crea una columna numérica de porcentaje: la insignia "Hasta X%" de la app del beneficiario (`BenefitGrid.tsx`, `NearbyList.tsx`) ya se calcula leyendo el patrón `NN%` directamente de `conditions` vía `extractMaxDiscountPercent` (`src/lib/mia/discovery.ts`) — ese mecanismo no cambia, solo se documenta aquí.
- **`redemptionInstructions`** (campo nuevo, de extremo a extremo: `ExtractedBenefit` → `proposed_data.redemptionInstructions` → `benefits.redemption_instructions` al aprobar): cómo se reclama el beneficio en la práctica.
- `categoryText`, `validUntil`, `address`, `city`: sin cambios respecto a v4.

### 11.3 Emparejamiento por comercio primero

Reemplaza el emparejamiento "comercio + título combinado" de 10.2 (la función SQL `find_reconciliation_match` queda sin uso, no se borra). Nuevo flujo (`reconciliationMatch.ts`, `reviewCycle.ts::tryReconcile`):

1. **Resolver el comercio**: exacto (`ILIKE`, igual que siempre) y, si no hay, difuso (`find_merchant_by_trgm`, pg_trgm sobre `merchants.name` completa — comercio compartido entre benefactores).
2. Si el comercio no existe en el catálogo → `nuevo` (y de paso se crea el comercio, como siempre).
3. Si existe, `find_benefit_candidates_for_merchant(programId, merchantId, title)` trae **todos** los beneficios activos de ese comercio en este benefactor (sin `source_identity_key`), rankeados por similitud de título contra el hallazgo.
4. Si no queda ningún candidato disponible esta corrida (otro hallazgo del mismo comercio ya se quedó con todos) → `nuevo`.
5. Si queda alguno, el comercio **ya coincidió** → nunca `nuevo`: se empareja con el mejor candidato (`confirmar`/`cambio` según si cambió algún campo). Con un solo candidato disponible no hace falta IA. Con varios candidatos y el comercio no exacto o el título ambiguo, Haiku decide cuál de los candidatos del comercio es el hallazgo (`reconciliationTieBreak`, reescrito: ya no asume que un título "placeholder" es distinto — esa premisa quedó retractada, sección 10.7).
6. "No encontrado en la fuente" (10.3.4) sigue igual — no cuenta ausencia en esta reconciliación.

### 11.4 Aprendizaje acumulativo

- **Manual global** (`agent_global_manual`, BD 1.2.4): versionado, nunca se borra una versión — revertir inserta una versión nueva que copia el contenido de la elegida (`globalManual.ts`). Sembrado en v1 con el contrato de extracción (11.2) + 12 beneficios reales ya aprobados de USB Cali, incluido Sushi Green. Cada extracción (`extractBenefits`) combina la versión vigente del manual global con el perfil propio del benefactor (`buildProfileContext`).
- **Clasificación de una corrección** (GLOBAL vs. BENEFACTOR): al "Corregir y aprobar", por cada campo corregido se sugiere un alcance (`suggestCorrectionScope` / `suggestScope` en el admin — regla simple sin IA: `title`/`merchantName` sugieren GLOBAL, el resto BENEFACTOR) y el humano que corrige confirma o cambia esa sugerencia antes de guardar. Se guarda junto a la corrección (`correction_examples[].scope`).
- **Madurez por benefactor**: % de propuestas aprobadas sin corrección se calcula al vuelo desde `agent_proposals`/`agent_runs` (sin tabla propia — `maturity.ts::getReviewMaturityHistory`), por las últimas revisiones con contenido revisado. A partir de dos revisiones consecutivas ≥ 90 % aparece en el admin el botón **"Marcar como maduro"** — decisión exclusiva del CEO (`benefactor_profile.is_mature`/`marked_mature_at`/`marked_mature_by`, BD 1.2.4). Solo entonces se consolidan sus lecciones GLOBALES (Sonnet 5.5, `consolidateGlobalManual`) en una nueva versión del manual, con tope de ejemplos (`GLOBAL_MANUAL_EXAMPLES_MAX = 30`) para que no crezca sin control.
- Secuencia: USB Cali entrena primero. El siguiente benefactor arranca ya con el manual global vigente (incluido lo que USB Cali aportó); si USB Cali se revisa otra vez después, usa el manual vigente en ese momento (incluido lo que benefactores posteriores hayan aportado) más su propio perfil.

### 11.5 Vista previa con tarjetas

Corrige 10.5 — ahora sí es la tarjeta real, no una imitación:

- **Adaptador** `src/app/admin/vigilante/proposalPreview.ts::toProposedPreviewMessage` convierte `proposed_data` al mismo tipo `DetailSheetMessage` que consume la app del beneficiario (clonado del patrón ya aprobado `previewMessage.ts::toPreviewMessage`, usado en `CatalogExplorer.tsx`/`TaskDetailView.tsx`). La foto sale de `merchants.image_url` y, si no hay, de `benefits.image_url` (`data.ts::loadProposalPhotoMap`).
- La tarjeta **"actual"** (para comparar en `cambio`/`inactivar`) no se reconstruye desde `previous_data` (en `inactivar` solo guarda `{status:"activo"}`) — se resuelve el beneficio real con `getBenefitFull` y el adaptador ya existente `toPreviewMessage` (`data.ts::loadCurrentBenefitMessages`).
- **Mismo componente, sin copia ni imitación**: `AdminBenefitGrid` (grilla de tarjetas, ya usado en el preview admin de `CatalogExplorer.tsx`) + `DetailSheet` (el mismo componente de detalle de la app del beneficiario). Por tipo:
  - `nuevo`: grilla de tarjetas propuestas; clic → `DetailSheet` de la propuesta.
  - `cambio`: grilla + lista de acciones con las líneas "Cambió: `campo` `antes` → `después`" resaltadas (borde rojo); dentro del detalle, una barra fija permite alternar "Propuesto"/"Actual" sobre el mismo `DetailSheet`, con los mismos "Cambió" visibles en la barra.
  - `inactivar`: tarjeta actual (vía `getBenefitFull`) con el aviso "Dejará de mostrarse".
  - `confirmar`: grilla pequeña con casilla de selección y "Aprobar seleccionados".
- Si falta un campo que la tarjeta necesita (foto, categoría, condiciones), la tarjeta se renderiza igual con una línea "Falta: `campo`" dentro de la descripción.
- Botones por propuesta: **Ver fuente** · **Aprobar** · **Corregir** (con el selector de alcance global/benefactor por campo corregido) · **Rechazar**. El JSON completo queda plegado bajo "Ver datos técnicos".
- Filtros por tipo y por confianza, con contadores por grupo — sin cambios respecto a 10.5.

### 11.6 Prueba y entrega

Prueba de 10 beneficios de USB Cali (incl. Sushi Green), sin crear propuestas: los 10 emparejaron por comercio con título idéntico (similitud 1.00) al catálogo existente — costo USD 0.0108. Aprobado por el CEO para correr la reconciliación completa.

Reconciliación completa de USB Cali (8 corridas hasta converger, costo total USD 0.419): resultado inicial **cambio=25, nuevo=30, inactivar=71, confirmar=0** (210 pendientes vs. el resultado roto anterior de la v5 original) — comparado contra 0 confirmar/1 cambio/114 nuevo/95 inactivar de antes de esta corrección.

### 11.7 Corrección DI-TECH-S1.2 (2026-12-11): sin inactivar en reconciliación, confirmar funcional, tarjetas obligatorias

El resultado de 11.6 seguía incumpliendo reglas del producto. Corrección aplicada en la misma sesión:

- **Inactivar prohibido en la reconciliación inicial**: `markReconciliationNotFound` (que generaba una propuesta "inactivar" por cada beneficio no encontrado) se eliminó por completo. Las 71 propuestas "inactivar" que ya había generado se marcaron `reemplazada` (nunca se borran). Un beneficio no encontrado ahora solo aparece en una lista informativa, calculada en vivo (`loadUnreconciledBenefits`, `data.ts`) — **nunca se persiste como propuesta** y no tiene ninguna acción posible desde ahí. Si de verdad desaparece de la fuente, es la regla normal de ausencias (`applyAbsenceRules`, dos revisiones consecutivas sin encontrarlo) la que eventualmente propone inactivarlo, exactamente igual que para cualquier otro benefactor ya reconciliado.
- **Reglas de comparación para que "confirmar" funcione** (`src/lib/agent/fieldCompare.ts`, usado por `tryReconcile` en `reviewCycle.ts`): un campo propuesto vacío/null nunca reemplaza al existente (antes `category`/`address` en null se mostraban como "cambio" contra un valor real existente); diferencias de solo formato (tildes, mayúsculas, puntuación, "Cali" vs. "Cali, Colombia", "#5-56" vs. "Nº 5-56") se normalizan antes de comparar `address`/`city`; el título tolera reformulaciones/acortamientos del mismo comercio (se le quitan sufijos legales como S.A.S./Ltda. y se compara por contención de palabras) — el título existente siempre se conserva salvo un cambio real de nombre. `conditions`/`redemption_instructions` **no** usan contención de substring (un texto más largo casi siempre trae información real nueva, no solo relleno de formato) — ahí solo se suprime la diferencia si es puramente de formato.
- Recalculadas las 25 propuestas "cambio" existentes con las reglas nuevas (sin volver a llamar a la IA, con `scripts/recompute-cambio-proposals.ts`): 2 pasaron a "confirmar" (Sushi Green, Chacalacas — en la primera pasada una regla de substring demasiado amplia los había colapsado por error contra "confirmar" perdiendo contenido real nuevo del PDF; corregido con `scripts/fix-recompute-regression.ts` antes de reportar, quedaron en "cambio" con la diferencia real de `conditions`). Resultado final tras la corrección: **cambio=25 (ninguno con falsos positivos de categoría/dirección), nuevo=30, inactivar=0 (nunca se genera aquí), confirmar=0 pendientes** (los 2 recalculados resultaron con diferencia real, no con cero diferencias) — 71 beneficios quedan en la lista informativa "No encontrado en la fuente".
- **Tarjetas reales obligatorias**: la bandeja de "cambio" ahora muestra Actual/Propuesta lado a lado con un componente compartido nuevo (`src/components/mia/MiniBenefitCard.tsx`, reusa `BenefitThumbnail` real) y resalta en rojo el elemento que cambió (ej. el badge "Hasta X%", derivado de `conditions` con la misma heurística de toda la app) directamente sobre la tarjeta, además de la lista de texto "Cambió: `campo` `antes` → `después`" debajo. Clic en cualquier tarjeta abre el detalle completo real (`DetailSheet.tsx`, el mismo que usa el beneficiario) vía el adaptador ya existente. Ver razonamiento completo (por qué no se reusa literalmente `BenefitCarousel.tsx`/`CardCarouselMessage` y qué se construyó en su lugar) en el reporte de esta sesión.

---

## Cambios pendientes de tu aprobación

**De v2:** ya resueltos — la lista de Categorías MIA (16 categorías, sección 2.5) fue aprobada y cargada; Fase 2 completa, desplegada en `mia-dev`, en pruebas (S1-H).

**De v3 (sección 9):** ya resuelto — construido, desplegado y probado contra USB Cali real.

**De v4 (sección 10):** ya construido, probado contra USB Cali real y desplegado en `dev` — nada pendiente de aprobación, revisar en dev (ver 10.7).

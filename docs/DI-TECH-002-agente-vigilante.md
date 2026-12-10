# DI-TECH-002 v2 — Diseño del agente vigilante (Entrega 1.2)

**Fecha:** 2026-12-09
**Reemplaza:** la sección "Diseño del agente" / Entrega 1.2 de `DI-TECH-S1 v1`, y la versión v1 de este documento.
**Responde a:** la respuesta de producto y CEO a DI-TECH-002 · PAUSA 1 (2026-12-09): enfoque aprobado, con 8 ajustes y 3 puntos a precisar, listados abajo con su solución. **No se ha escrito ni una línea de código de Fase 2.**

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

## Cambios pendientes de tu aprobación antes de Fase 2

1. La lista de Categorías MIA propuesta en la sección 2.5 (no se carga hasta que la confirmes).
2. Todo lo demás de este documento ya incorpora los 8 ajustes y las 3 precisiones que pediste.

¿Apruebas DI-TECH-002 v2 para arrancar la Fase 2, o la lista de categorías de la sección 2.5 necesita cambios primero?

# Prompt para Claude Code — MIA Admin v2.3.0 (prompt único)

> **Este es el único prompt de este trabajo.** Reemplaza a todos los anteriores (cierre de v2.1, v2.2.0, v2.3.0 separado, auditoría, sedes múltiples). Contiene todo lo que debes construir, en orden, paso a paso. Sale como **una sola versión: Admin v2.3.0**.
>
> **Qué debes construir, en ocho líneas:**
> 1. Cerrar los pendientes de seguridad y bugs de la v2.1 (permisos por rol, mensajes, errores).
> 2. Una nueva opción **"Pagos"** en el menú (solo admin).
> 3. Las **sedes con ciudad de una lista** y la lista de sedes agrupada por ciudad (todas las ciudades).
> 4. La **cobertura del convenio (`Ciudad(es)`) calculada desde las sedes**.
> 5. El **NIT del comercio** (provisional o real) visible en la pestaña Datos.
> 6. La **fusión asistida** de empresas duplicadas.
> 7. Un botón **"+ Nuevo Convenio"** en el Catálogo que empieza por el NIT.
> 8. Versión Admin 2.3.0, documentación y un lanzamiento ordenado con el visto bueno de Gustavo.
>
> **La base de datos del NIT y de las sedes ya está aplicada** (sección 1). Lo único de base de datos que queda por ejecutar son dos archivos SQL que Gustavo te entrega, en el paso de lanzamiento (Fase 6).
>
> ---
> **ESTADO ACTUAL (reanudación del 2026-10-18) — lee esto primero:**
> - Una sesión anterior se interrumpió por un problema de cuenta (saldo y cupo), **no por falta de instrucciones**. Un informe de solo lectura confirmó que **solo S1 tiene código**, en el árbol de trabajo y sin commit: `src/lib/admin/access.ts` y `src/lib/admin/guards.ts` (nuevos) y cambios en `auditActions.ts`, `catalogActions.ts`, `tasksActions.ts` y `users/actions.ts`. Compila, pasa lint y el build funciona. **Todo lo demás está sin iniciar:** F3, F4, B1, B2, B3, P1, C1–C3, N1–N5, versión, documentación, migraciones y lanzamiento.
> - **Tu primer paso:** revisa ese código de S1, commitéalo como `S1` **agregando solo esos archivos por nombre**.
> - **Higiene de git (obligatoria):** **nunca** uses `git add -A`, `git add .` ni `git commit -a`. En el árbol hay 5 documentos de la raíz que aparecen borrados y una carpeta `Auditorias/` sin seguir: son una reorganización de Gustavo. **No los toques, no los restaures y no los incluyas en ningún commit.**
> - **Sin herramientas nuevas:** **no instales ningún framework de pruebas ni ninguna dependencia nueva.** El proyecto no tiene pruebas automáticas y así se queda. Verifica cada ítem con `tsc`, `lint`, el `build` al cierre de cada fase y la prueba manual en el sitio `dev`, y describe en una línea cómo lo verificaste.
> - **Trabaja en `dev`** (hoy `origin/main` = `origin/dev` = `ecb9cd4`, producción desde el 10 de agosto). No crees una rama nueva. Haz `git pull` en tu `main` local, que estaba desactualizado.
> - **Si la sesión se corta de nuevo:** al empezar, lee `git log --oneline` para saber qué ítems ya están hechos (cada commit lleva el código del ítem) y continúa con el siguiente. **Commitea cada ítem apenas termine**, para que un corte no pierda trabajo.
> - **Ahorra cupo:** no releas archivos enormes sin necesidad; corre `tsc` y `lint` por ítem y `build` solo al terminar cada fase.
> - Pagos y "+ Nuevo Convenio" **siguen vigentes**: constrúyelos.

---

## 1. CONTEXTO

MIA es el agente conversacional de **Descuentos Inteligentes**. El módulo `/admin` está en producción con: auth y 2FA, Catálogo (Ciudad → Benefactor → Categoría → grid), panel de Detalle de Beneficio (pestañas Datos y Sedes), auditoría, tareas y usuarios. Estado real verificado entre el 2026-10-14 y el 2026-10-16:

- **Producción es `main@ecb9cd4`** (10 de agosto), el mismo commit que `dev`. Haz `git fetch` antes de cualquier cosa y trabaja en `dev` (hoy idéntico a `main`).
- **App pública y admin son un solo build** y comparten `package.json` (2.5.0). El header del admin muestra hoy `v2.5.0 · ecb9cd4`, que es la versión de la app, no la del admin.
- **Un único proyecto de Supabase** (`dgyxrccimhgwzlshrhvv`). `dev` y producción escriben en la misma base.
- **Seguridad:** RLS activo sin policies; todo el admin usa `service_role` desde Server Actions; el control admin/analista vive en el código de servidor.
- Hoy las Server Actions del catálogo y de la auditoría solo exigen una sesión de `admin_users` activo, **no rol**: un analista autenticado podría invocarlas sobre cualquier beneficio.

**Vocabulario acordado (úsalo en la interfaz y en el código):**
- **Beneficio / comercio / empresa:** la empresa, identificada por su **NIT**. Vive en `merchants`.
- **Convenio:** una empresa con un benefactor. No tiene tabla propia: es la combinación `merchants` + `programs`.
- **Descuento:** cada fila de `benefits` (lo que la app muestra como tarjeta). **Un convenio puede tener varios descuentos** (p. ej. Mc Group Cali tiene 3 con Comfandi). No hay restricción de un solo descuento por convenio.
- **Ciudad de la sede:** dónde está físicamente la sede. **Cobertura del descuento (`Ciudad(es)`):** el consolidado de las ciudades de sus sedes vinculadas. La "ciudad del convenio" es solo el filtro de navegación del Catálogo y **no se guarda en ningún campo nuevo**.

**Ya ejecutado en producción por la sesión de chat de Gustavo, con su autorización (NO lo repitas):**
1. **2026-10-15:** `UPDATE` que normalizó la ciudad de 4 sedes ("Cali" → "cali"). Hoy **0 sedes** tienen una ciudad fuera de `city_regions`.
2. **2026-10-16 — modelo de NIT en comercios:**
   - `merchants.nit`: texto, **obligatorio y único**, 9 o 10 dígitos (`merchants_nit_formato`), con **DEFAULT = siguiente valor** de la secuencia `merchant_provisional_nit_seq` (9999999000–9999999999). Un `INSERT` en `merchants` sin NIT recibe el siguiente provisional.
   - `merchants.nit_provisional`: columna **generada** (verdadero si el NIT tiene 10 dígitos y empieza por `9999999`). `merchants.merged_into`: comercio que lo absorbió (nulo si está vigente).
   - **Agrupación hecha:** los 404 beneficios ya tienen `merchant_id`. Se agrupó por título completo normalizado: 5 se vincularon a comercios existentes y se crearon 382 comercios nuevos. **Hoy hay 392 comercios, todos con NIT provisional** (9999999000 a 9999999391; la secuencia sigue en 9999999392). Sedes (50), vínculos (54), estados (384 activos / 20 pendientes) y auditorías no cambiaron.
   - **Función `merge_merchants(p_from uuid, p_into uuid)`** (solo `service_role` puede ejecutarla): mueve los beneficios y las sedes de `p_from` a `p_into` y marca `p_from.merged_into = p_into`, en una sola transacción. **No borra nada.** Devuelve `{beneficios_movidos, sedes_movidas}`.
   - Consecuencia: las empresas están separadas **por título completo**. Smart Fit son hoy 5 comercios (`Smart Fit`, `- Buenaventura`, `- Cali`, `- Jamundí`, `- Palmira`); Mc Group Cali son 3. Se fusionarán al cargar los NIT reales.

**Pendiente de ejecutar (los entrega Gustavo; se corren en la Fase 6, con su visto bueno):**
- `2026.10.15-mia_cobertura_convenio_desde_sedes.sql`: función y triggers que mantienen `benefits.city` desde las sedes vinculadas.
- `2026.10.15-mia_sedes_ciudad_normalizar_y_fk.sql`, **solo la PARTE 2**: llave foránea `benefit_locations.city → city_regions.city`. La PARTE 1 ya se ejecutó.

---

## 2. REGLAS

### A. Protección de datos y proceso (aplican a todo)

1. **Nunca borres ni propongas borrar datos.** Nada de `DELETE`, `TRUNCATE`, `DROP`. Los comercios fusionados **se conservan** (`merged_into`). Datos de prueba intactos: la sede "EDS Copia / probando" (`5e5e62ce-812c-4fbd-9371-14b43610c5e5`), la sede duplicada sin coordenadas de VIDAA, la cuenta "Analista Gustavo", la tarea activa de prueba y los comercios de prueba. Son ejemplos intencionales.
2. **Nada a `main` sin autorización explícita de Gustavo en el chat.** No lo infieras. Su flujo: se sube a `dev` (despliega primero) y, con su autorización, `main` toma el mismo commit. No cambies ese flujo ni propongas otro.
3. **No toques la app pública**: nada en `src/app/**` fuera de `admin`, nada en `src/lib/mia/**`, ni su `package.json` ni su etiqueta de versión.
4. **No instales dependencias nuevas** (ni de pruebas ni de ningún tipo) sin consultar a Gustavo. **No escribas en la base real para probar.** **La fusión es difícil de revertir:** no la ejecutes contra datos reales; la construyes y Gustavo la usa en producción sobre casos reales (p. ej. Smart Fit). Una prueba manual con escritura solo con aprobación previa de Gustavo, sobre registros de prueba, reportando exactamente qué escribiste.
5. **No inventes ni asumas.** Si no puedes verificar algo, escribe "NO VERIFICADO". Si una instrucción contradice lo que encuentras en el código, **detente y pregunta**. No inventes valores para `research_source` ni `raw_data` en registros nuevos: déjalos sin valor.
6. **Un commit por ítem**, con el código del ítem en el mensaje (S1, P1, C1, N2…), para poder mapear y revertir cada cambio.
7. **No ejecutes de nuevo** el SQL ya aplicado (sección 1). Cualquier cambio de base de datos que descubras necesario: **muéstraselo a Gustavo antes** de correrlo.

### B. Orden de trabajo, paso a paso

#### Fase 0 — Preparación
1. `git fetch` y `git pull` en tu `main` local. Trabaja en `dev` (= `origin/main` = `ecb9cd4`); no crees una rama nueva. Confirma en Netlify el commit de producción y repórtalo.
2. Registra una **línea base propia de conteos** (solo lectura, vía API): `benefits`, `merchants`, `benefit_locations`, `benefit_location_links`, `admin_users`, `admin_tasks`, `admin_task_benefits`, `benefit_audit_log`. Referencia del 2026-10-16: 404 / 392 / 50 / 54 / 2 / 2 / 9 / 9 (pueden crecer por trabajo en curso; no uses cifras de documentos anteriores).
3. Lee el README, `supabase/` y el código del admin. No esperes confirmación para empezar, salvo que algo contradiga este prompt.

#### Fase 1 — Seguridad y cierre de la v2.1

**S1 — Cerrar el hueco de rol en las Server Actions.** *(El código base ya existe sin commit; ver ESTADO ACTUAL. Revísalo, complétalo si falta algo del criterio y commitéalo.)*
1. **Inventario** de **todas** las Server Actions en `src/app/admin/**`: acción → guard actual → guard requerido.
2. **Guards.** *Solo admin:* gestión de usuarios, crear tarea, la vista Pagos, el listado completo del catálogo (`loadBenefitsAction` y los listados de ciudades y benefactores del catálogo), y todas las acciones de la Fase 4 (crear convenio, buscar empresa, editar NIT, fusionar). *Admin, o analista con acceso al beneficio:* guardar beneficio, marcar auditado y las acciones de sedes. Un analista tiene acceso a un beneficio solo si está en `admin_task_benefits` de una tarea con `assigned_to` = su `admin_users.id` (cualquier estado de tarea, para no cambiar el comportamiento actual). Acciones que reciben solo `locationId` o `merchantId`: resuelve el acceso por un beneficio de sus tareas que use ese comercio; si no hay, rechazar. `searchMerchants`: admin y analista con al menos una tarea.
3. Un solo helper `requireBenefitAccess(benefitId)`, análogo a `requireTaskAccess`.
4. Verificación: revisa en el código que un analista fuera de su alcance sea rechazado, que dentro de su alcance y el admin queden permitidos y que un usuario inactivo sea rechazado. Ningún flujo legítimo cambia. Gustavo lo comprueba a mano en `dev` con la cuenta de analista.

**F3 — Botón "👁️ Usuario Final" en la vista de tarea.** Hoy solo existe en el Catálogo (en `TaskDetailView.tsx:137` hay un `<span className="w-4" />`). Mismo comportamiento que en el Catálogo.

**F4 — Mensaje de auditoría cuando `delivery_mode` es NULL.** Distingue tres casos: sin definir → "Define cómo se entrega este beneficio en la pestaña Datos, sección Cobertura, para poder auditarlo"; presencial u online_y_presencial sin comercio o sin sedes → el mensaje actual; condición cumplida → botón habilitado. No cambies la regla de la vista `benefit_audit_status`, solo el mensaje.

**Bugs y deuda técnica:**
- **B1.** `stripAccents` en `src/lib/admin/coverageGate.ts` quedó sin escapes Unicode y borra dígitos y la letra `f`. Debe ser `/[\u0300-\u036f]/g`. Verifica que "Jamundí" dé "jamundi" y que un texto con "f" y dígitos no pierda caracteres.
- **B2.** `extractLatLngFromMapsUrl` está duplicada (`catalog.ts` y `SedesTab.tsx`). Muévela a un módulo puro compartido sin `server-only` (p. ej. `src/lib/admin/mapsUrl.ts`) y úsala en ambos sitios. Mismo comportamiento.
- **B3.** `redirectTo` de la invitación está fijo a producción (`users/actions.ts`): léelo de una variable de entorno con **producción como valor por defecto**.
- **No tocar `source_confidence`**: columna de solo escritura que nada lee. Solo documéntalo.

#### Fase 2 — Nueva opción "Pagos" (solo admin)

**P1.** Cuarta opción del menú, junto a Catálogo, Tareas y Usuarios (Convenios no existe como pantalla). El analista nunca la ve ni puede invocar su acción.
- **Una fila por tarea:** Analista · "Benefactor · Ciudad · Categoría" · **Inicio** (fecha de asignación, `America/Bogota`) · **Fin** (fecha de la última auditoría de la tarea; "—" si no hay) · **Auditados** · **Por auditar** · **% de cumplimiento** con barra.
- **Filtros:** analista (todos o uno) y rango de fechas desde/hasta.
- **El rango cuenta solo las auditorías hechas dentro de él.** *Auditados* = beneficios distintos de la tarea con una auditoría en `benefit_audit_log` (con ese `task_id`) dentro del rango. *Por auditar* = los que siguen pendientes hoy. *% de cumplimiento* = auditados del rango ÷ total de beneficios de la tarea. Con rango activo solo se listan las tareas con al menos una auditoría dentro; sin rango, todas.
- **Fila de totales** al pie. **Detalle desplegable** al hacer clic en una fila: cada beneficio de la tarea con "Auditado · fecha de su última auditoría en esa tarea" o "Por auditar".
- **Solo lectura, sin exportación.** Las auditorías sin tarea (`task_id` nulo) no aparecen.
- Fuentes: `admin_tasks`, `admin_task_benefits`, `benefit_audit_log`, `admin_users`, `programs`. Estilo visual igual al actual de Tareas (tarjetas blancas, pestañas con subrayado).

#### Fase 3 — Ciudades por sede y cobertura calculada

**C1 — Pestaña Sedes: ver todas las ciudades, agrupadas.**
- Quita el filtro por ciudad de navegación en `listMerchantLocations`: la pestaña muestra **todas las sedes del comercio de todas las ciudades**.
- **Agrupa por ciudad**, ordenando los grupos por **total de sedes del comercio en esa ciudad, de mayor a menor** (empate: alfabético por nombre visible). Encabezado: `Ciudad · N sedes · M en este convenio`.
- Dentro de un grupo, primero las sedes marcadas y luego por nombre. Los grupos con más de 5 sedes muestran 5 y un enlace "Ver N sedes más de <Ciudad>".
- **Cada fila muestra la ciudad** como chip junto a la insignia "Geolocalizada" o "Sin coordenadas". Conserva ✎, ✕, la casilla y todo el diseño actual.
- **Caja de cobertura arriba:** "Cobertura de este convenio · calculada desde las sedes" con `Cali (13) · Jamundí (2) · Yumbo (1)` (sedes vinculadas por ciudad, mayor primero). Reemplaza el texto "N de M sedes… en <ciudad>".
- **Avisos** al marcar o desmarcar (el vínculo se guarda en el momento, como hoy): primera sede de una ciudad → "Este convenio empezará a mostrarse en <Ciudad>."; última sede de una ciudad → "Este convenio dejará de mostrarse en <Ciudad>."; primera sede vinculada de un convenio con cobertura manual → "Al vincular la primera sede, la cobertura deja de ser manual y pasa a calcularse desde las sedes. Dejarán de mostrarse en: <ciudades declaradas sin sede>."

**C2 — `Ciudad(es)` en la pestaña Datos.**
- Si el descuento tiene **al menos una sede vinculada con ciudad**: campo **de solo lectura** con el consolidado y la etiqueta "Calculado desde las sedes". Si el texto guardado en `benefits.city` difiere, muestra debajo "Hoy en la base: …" y qué ciudades dejarían o empezarían de mostrarse. **El patch de "Guardar cambios" no debe enviar `city`** en este caso, para no pisar el valor calculado.
- Si **no** tiene sedes (online o aún sin sedes): editable como hoy, con la etiqueta "Manual (sin sedes vinculadas)".
- El consolidado se calcula en el cliente desde las sedes cargadas, de modo que funcione aunque el trigger aún no esté aplicado.

**C3 — Formulario de sede: la ciudad es una lista.**
- El campo Ciudad pasa de texto libre a un **desplegable con todas las ciudades de `city_regions`** (etiqueta = `display_name`, valor = `city`, orden alfabético), obligatorio. Debajo: "Lista de ciudades registradas. Si no aparece, debe agregarse en la base de datos."
- Al **editar** una sede ya vinculada y cambiar su ciudad, muestra "Al guardar, la cobertura del convenio quedaría: <consolidado>" y, si una ciudad nace o desaparece, "Empezará/Dejará de mostrarse en <Ciudad>."
- Mantén Nombre, Dirección, link de Maps con "Extraer", Lat/Lng, "Guardar sede" y "Cancelar" exactamente como están. **No cambies la extracción de coordenadas.**

#### Fase 4 — NIT y convenios (N1 a N5)

**N1 — Capa de datos del comercio.**
- Los tipos y consultas de `merchants` incluyen `nit`, `nit_provisional` y `merged_into`.
- **Toda búsqueda o listado de comercios excluye los fusionados** (`merged_into is null`). Si un beneficio apuntara a un comercio fusionado, resuélvelo siguiendo `merged_into` hasta el vigente.
- `searchMerchants` devuelve también el NIT, si es provisional, el número de descuentos y los benefactores con los que ya tiene convenio.

**N2 — Botón "+ Nuevo Convenio" en el Catálogo (solo admin).**
- Botón **junto a los filtros**; los filtros y las tarjetas **no cambian**. Se desactiva hasta que haya **ciudad y benefactor** elegidos ("Elige una ciudad y un benefactor"). Usa el **benefactor** del filtro y el nombre visible de la **ciudad** del filtro como cobertura inicial manual (hasta que se vinculen sedes).
- Abre el **mismo panel real de Detalle de Beneficio** (Datos y Sedes, mismos campos y botones), en blanco. **Lo primero es el NIT del beneficio** (9 o 10 dígitos, sin dígito de verificación; no lo calcules ni lo valides). El resto se habilita según el resultado de la búsqueda:
  1. **NIT existente, sin descuentos con este benefactor:** "NIT encontrado: <nombre>. Ya tiene convenios con: <benefactores>". Carga los datos del beneficio **tomados del descuento más reciente de ese comercio (por `created_at`)**: categoría, imagen, sitio web y redes. **No copies** condiciones, tipo de acceso, cómo disfrutarlo ni vigencias: son propias de cada convenio. El **Título es editable** y viene con el nombre de la empresa (un convenio puede tener varios descuentos con títulos distintos). **Antes de guardar**, la pestaña Sedes muestra las sedes del comercio (todas las ciudades, agrupadas como en C1) **en solo lectura**, con el aviso "Guarda el convenio para vincular sedes"; las casillas se habilitan **después de guardar**.
  2. **NIT existente que ya tiene descuentos con este benefactor:** lista esos descuentos (título, estado, vigencia, si está auditado) con **"Abrir este descuento"** y **"Agregar otro descuento a este convenio"**, que sigue como el caso 1.
  3. **NIT no registrado:** antes de crear una empresa nueva, muestra **sugerencias por nombre** entre los comercios vigentes con **NIT provisional** de nombre parecido (búsqueda por palabras con `ilike` sobre el nombre sin tildes, máximo 10). Si elige una: **"Asignar el NIT <nit> a «<nombre>» y continuar"** (actualiza `merchants.nit` y sigue como el caso 1). Si elige **"Es una empresa nueva"**: formulario en blanco; la empresa se crea **al guardar** (no antes, para no dejar comercios huérfanos) con el NIT escrito, que **debe ser un NIT real** (no dentro del rango 9999999000–9999999999).
  4. **NIT dentro del rango provisional:** se permite para **buscar** una empresa existente (es lo que muestra su campo NIT), pero **no** para crear una empresa nueva.
- **Campos propios de este convenio** (resaltados): Estado (por defecto `pendiente_revision`, como el selector actual), Ciudad(es) (manual hasta que haya sedes; luego la calcula el sistema), Modo de entrega, Vigente desde / hasta, Condiciones, Tipo de acceso, Cómo disfrutarlo y **Link oficial de las políticas** (`original_source_url`, solo uso interno).
- **Obligatorios para guardar un descuento nuevo:** NIT, título, categoría y link oficial (los beneficios corporativos requieren un link oficial donde se acceda a las políticas). Los demás no bloquean; las reglas de cobertura del trigger existente siguen aplicando si el estado es `activo`.
- **Guardar:** "Guardar cambios" **crea primero** el descuento (y el comercio solo si la empresa es nueva) y el panel pasa al **modo de edición normal del descuento ya guardado**, con Sedes habilitada (vincular funciona como hoy, ya con un `benefit_id` real). "Marcar como auditado" funciona **igual que hoy**; no se audita automáticamente al crear.
- Valores al insertar: `source_program_id` = benefactor del filtro; `merchant_id` = el comercio; el resto, del formulario. `updated_at` se asigna explícitamente (no hay trigger).

**N3 — "NIT del comercio" en la pestaña Datos + fusión asistida.**
- Bloque **"Comercio"** con el nombre y el campo **"NIT del comercio"**, con etiqueta **"Provisional"** (ámbar) o **"Real"** (verde) según `nit_provisional`, y un botón "Editar NIT". Lo edita **solo el admin**; el analista lo ve de solo lectura.
- **Validación al guardar un NIT real:** 9 dígitos (o 10 si trae dígito de verificación; no lo calcules), **fuera del rango provisional**. Si choca con la unicidad (código `23505` o consulta previa), **no es un error: son la misma empresa** y se ofrece la **fusión asistida**.
- **Fusión asistida:** "Este NIT ya pertenece a «<X>» (<benefactores> · N descuentos · M sedes). Si «<A>» es la misma empresa, se fusionan." Resumen: "Se moverá a «<X>»: N descuentos y M sedes. «<A>» queda marcada como fusionada: no se borra y deja de aparecer en las búsquedas. Revisa luego si quedan sedes duplicadas (misma dirección)." Botones **Fusionar** / **Cancelar**.
  - Al confirmar, llama a **`merge_merchants(p_from = comercio que se edita, p_into = comercio que ya tiene el NIT real)`** mediante `rpc` con la clave de servicio, desde un Server Action de admin. **No hagas esas actualizaciones por tu cuenta**: la función las hace en una transacción.
  - Después, muestra el resultado (beneficios y sedes movidos) y la lista **"Otras empresas con nombre parecido que siguen separadas"** (comercios vigentes con NIT provisional cuyo nombre empieza con las dos primeras palabras del comercio que se conservó, p. ej. Smart Fit), con un botón **Fusionar** por cada una (misma confirmación; el destino es el comercio que se conservó). Avisa de las sedes duplicadas del comercio destino (misma dirección normalizada) **solo como información**: no las borres ni las fusiones.
- Si el NIT no choca, simplemente se guarda y la etiqueta cambia a "Real".

**N4 — Ajuste de la pestaña Sedes al nuevo modelo.**
- Todo beneficio ya tiene comercio, así que **el flujo "sin comercio" deja de ser el principal**. Arriba de la pestaña muestra **"Comercio: <nombre> · NIT <nit> [Provisional/Real]"**.
- **Quita** de esta pestaña buscar/vincular un comercio existente y "Crear comercio nuevo" (el comercio lo determina el NIT). Déjalas solo como respaldo si `merchant_id` fuera nulo.
- **Migración asistida desde el campo legacy:** si el comercio **no tiene sedes** y el beneficio tiene `address` **y** `how_to_get_there`, ofrece **"Usar dirección/link actuales como primera sede"**. La acción usa el comercio **existente** (ya no crea comercio), normaliza la ciudad contra `city_regions` (`lower(unaccent(trim()))`) y, si no coincide con ninguna ciudad, **no crea la sede** y muestra: "La ciudad «X» no está en la lista de ciudades. Agrégala a la base de datos antes de continuar." Nunca escribas una ciudad no normalizada: la llave foránea la rechazaría.
- Mantén todo lo de C1 a C3.

**N5 — Permisos de lo nuevo.** Solo admin: crear convenio, buscar empresa por NIT o por nombre, editar NIT y fusionar (cada Server Action usa el guard de rol admin). El analista **ve** el NIT (viene con los datos del beneficio) pero no puede editarlo, fusionar ni invocar esas acciones. Verificación: en el código, analista rechazado en cada una, admin permitido y usuario inactivo rechazado.

#### Fase 5 — Versionamiento, documentación y migraciones

1. **Versión del admin:** crea `src/lib/admin/version.ts` con `export const ADMIN_VERSION = "2.3.0"` como única fuente. El header de `/admin` muestra `Admin v2.3.0 · <ENV_PREFIX><BUILD_HASH>`, conservando la lógica actual de prefijo y hash de `next.config.ts`. **No modifiques el `package.json` ni la etiqueta de la app.**
2. **Tags locales** (push solo con autorización): `admin-v2.0.0` sobre `9c5aef9`, `admin-v2.1.0` sobre `102eb0d` y `admin-v2.3.0` sobre el commit final. No existe un release 2.2.0: lo que se planeó para él va dentro de la 2.3.0.
3. **`CHANGELOG.md`** (sección Admin) con v2.0.0, v2.1.0 y v2.3.0, reconstruido desde `git log`: v2.0 = `37fcdcc`, `14f6d6e`, `62a4ef9`, `b20aca1`, `9c5aef9` + fixes `36cc0b4`, `08107b8`, `2748433`; v2.1 = `360c2ad` + `f0ac619`, `9fc2a22`, `102eb0d`; v2.3.0 = los commits de este trabajo.
4. **README:** corrige la versión (distinguiendo App y Admin), elimina "Fase 3 pendiente de diseño", agrega `middleware.ts`, `src/app/admin/**` y `src/lib/admin/**` a "Estructura" y una sección Admin (rutas, roles, la decisión service_role sin policies, variables de entorno, flujo de despliegue). Deja en lugar visible que **`dev` y producción usan la misma base de datos**.
5. **`docs/ADMIN.md`** (documento vivo): módulos construidos; matriz de permisos resultante de S1 y N5; modelo de datos del admin; el **vocabulario** (empresa, convenio, descuento) y el **concepto de ciudad** de la sección 1; el **modelo de NIT** (provisional vs real, secuencia, restricciones, `nit_provisional`, `merged_into`); la regla de **fusión** (qué mueve y que no borra); la decisión de agrupar por título completo y por qué las empresas se fusionan al cargar NITs reales; decisiones tomadas (incluida la regla de no borrar y los datos de prueba intencionales); backlog.
6. **Migraciones:** Gustavo te entrega cuatro archivos SQL. Agrégalos a `supabase/` **sin modificar su contenido** y documenta en el README el orden y que corren a mano en el SQL Editor:
   - `2026.10.14-mia_admin_baseline_v2.1.sql`: documental, **no se ejecuta** (quita de él solo lo que ya exista en otra migración versionada).
   - `2026.10.15-mia_sedes_ciudad_normalizar_y_fk.sql`: PARTE 1 ya ejecutada el 2026-10-15; PARTE 2 pendiente (Fase 6).
   - `2026.10.15-mia_cobertura_convenio_desde_sedes.sql`: pendiente (Fase 6).
   - `2026.10.16-mia_comercios_nit_y_fusion.sql`: **ya ejecutado** el 2026-10-16 (trae la marca). No lo ejecutes.

#### Fase 6 — Lanzamiento (respétalo; pide el visto bueno de Gustavo en cada paso marcado ▶)

1. Desarrolla en `dev`. **El código debe funcionar antes y después** de aplicar el trigger y la llave foránea (compatible hacia atrás), porque `dev` y producción comparten la base.
2. Prueba en el sitio `dev` de Netlify.
3. ▶ Ejecuta `2026.10.15-mia_cobertura_convenio_desde_sedes.sql`, **partes 1 y 2** (función y triggers). **Muéstrale el SQL a Gustavo antes.** La **parte 3** (recalcular convenios existentes) **no la ejecutes** sin su visto bueno explícito.
4. ▶ Con su autorización, promueve a `main`. Confirma en Netlify el commit publicado.
5. ▶ Después de confirmar producción, ejecuta la **PARTE 2** de `2026.10.15-mia_sedes_ciudad_normalizar_y_fk.sql` (llave foránea).
6. Crea los tags localmente; push de tags solo con autorización.

### C. Fuera de alcance (backlog; no construir)

"Nuevo Descuento" con lectura de un link e IA; una pantalla "Convenios" separada (descartada); creación de convenios por analistas; reasignar, cancelar o reabrir tareas; `source_confidence`; cálculo del dígito de verificación del NIT; borrar o "limpiar" cualquier dato; aviso de duplicados al crear sedes y estados "en otro benefactor / sin asignar" (propuestos, no aprobados); RLS de `city_regions`; cualquier cambio de la app pública.

---

## 3. CONSIDERACIONES

- **Casos reales para probar a mano** (solo lectura, salvo que Gustavo apruebe un cambio): *La Sevillana* (comercio con convenios en Comfandi, Coomeva y USB Cali; 17 sedes: 14 en Cali, 2 en Jamundí, 1 en Yumbo; USB Cali declara también Palmira y Candelaria sin sedes allí), *Turk House* (USB Cali y Coomeva; 7 sedes) y *Smart Fit* (5 comercios separados; ideal para la fusión; **no la ejecutes tú contra datos reales**). *Mc Group Cali* son 3 comercios separados hoy (uno por título): el caso "ya tiene descuentos con este benefactor" **no** se puede reproducir con él hasta que se fusionen; usa *La Sevillana*.
- **El trigger no recalcula convenios existentes por sí solo.** Hasta que Gustavo ejecute la parte 3 del SQL de cobertura (si lo decide), esos convenios conservan su texto actual hasta que alguien cambie sus sedes; el primer cambio en *La Sevillana · USB Cali* haría perder Palmira y Candelaria.
- **El vínculo de una sede se guarda al instante** al marcar la casilla (como hoy), y con el trigger la cobertura cambia en ese momento. Los avisos informan de ese cambio.
- **El NIT provisional no es dato real.** El campo NIT de una empresa existente muestra su provisional, por eso la búsqueda acepta el provisional y la búsqueda por nombre existe para no duplicar empresas. El rango provisional tiene 1000 valores; hoy hay 392 usados, y los comercios nuevos con NIT real no consumen la secuencia.
- **Trigger y vista materializada:** cada `UPDATE` a `benefits.city` refresca `benefactor_city_coverage`. Es lo esperado con este volumen.
- **`dev` y producción comparten la base de datos:** cualquier prueba manual con escritura es sobre producción. Reporta cada escritura.
- **No tienes SQL directo.** La verificación de la base la hace la sesión de chat de Gustavo (solo SELECT). No busques otra vía.
- **Zona horaria `America/Bogota`. Textos en español.** Reutiliza el estilo existente (tarjetas blancas, pestañas con subrayado, insignias); sin librerías nuevas sin consultar.
- **Previews aprobados por Gustavo** (la interfaz debe parecerse): Pagos (tabla por tarea con barra de cumplimiento y detalle desplegable); Sedes (caja de cobertura, grupos por ciudad con la ciudad en cada fila, aviso al cambiar la ciudad); "+ Nuevo Convenio" (NIT primero, los 4 casos, sugerencias por nombre); "NIT del comercio" con etiqueta y fusión asistida (caso real Smart Fit).
- **Decisiones que Gustavo no reafirmó y conviene confirmar al construir:** que el link oficial sea obligatorio (hoy solo para crear), que solo el admin edite el NIT, y que el botón "+ Nuevo Convenio" no esté disponible para analistas (hoy el Catálogo es solo del admin).

---

## 4. CÓDIGO SUGERIDO

```ts
// version.ts — única fuente de verdad del admin
export const ADMIN_VERSION = "2.3.0";
// layout.tsx: const VERSION_LABEL = `Admin v${ADMIN_VERSION} · ${ENV_PREFIX}${BUILD_HASH}`;
```

```ts
// B1 — coverageGate.ts
function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
```

```ts
// S1 — esquema del helper (adaptar a los nombres reales)
export async function requireBenefitAccess(benefitId: string) {
  const user = await requireAdminUser();
  if (user.role === "admin") return user;
  const ok = await analystHasBenefit(user.id, benefitId); // admin_task_benefits ⨝ admin_tasks.assigned_to
  if (!ok) throw new Error("Sin acceso a este beneficio");
  return user;
}
```

```ts
// C1/C2 — función pura para el consolidado (adaptar a los tipos reales)
type Sede = { id: string; city: string | null; linked: boolean };
export function coverageFromSedes(sedes: Sede[], display: Record<string, string>) {
  const counts = new Map<string, number>();
  for (const s of sedes) if (s.linked && s.city) counts.set(s.city, (counts.get(s.city) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || display[a[0]].localeCompare(display[b[0]]))
    .map(([city, n]) => ({ city, name: display[city], n }));
}
// Texto de pantalla: items.map(i => `${i.name} (${i.n})`).join(" · ")
// Texto que guarda la base (lo hace el trigger): items.map(i => i.name).join(", ")
```

```ts
// N — validación del NIT (adaptar a los helpers del repo)
export function parseNit(raw: string): { ok: boolean; nit?: string; provisional?: boolean; error?: string } {
  const nit = raw.replace(/\D/g, "");               // solo dígitos; sin dígito de verificación
  if (nit.length < 9 || nit.length > 10) return { ok: false, error: "El NIT debe tener 9 o 10 dígitos" };
  const provisional = nit.length === 10 && nit.startsWith("9999999");
  return { ok: true, nit, provisional };
}
// Crear empresa nueva o guardar un NIT real: exigir !provisional. Buscar empresa existente: permitir ambos.
```

```ts
// N3 — fusión: la hace la función de base de datos, no varias llamadas sueltas
const { data, error } = await supabase.rpc("merge_merchants", { p_from: merchantAId, p_into: merchantXId });
// data = { beneficios_movidos, sedes_movidas }

// N2 caso 3 — sugerencias por nombre: comercios vigentes con NIT provisional
// from("merchants").select("id,name,nit").is("merged_into", null).eq("nit_provisional", true)
//   .ilike("name", `%${palabra}%`)   // por cada palabra del texto (sin tildes); máximo 10
```

**Orden de commits sugerido:** S1 → F4 → F3 → B1 → B2 → B3 → P1 → C3 → C1 → C2 → N1 → N4 → N3 → N2 → N5 (guards de cada acción, junto a su ítem) → versionamiento → documentación y migraciones.

**Entrega esperada:** no hagas merge ni deploy por tu cuenta. Entrégale a Gustavo un resumen con el hash de cada commit, el inventario de S1, cómo verificaste cada ítem, el estado de cada paso de la Fase 6 y cualquier decisión pendiente. Gustavo autorizará cada paso ▶ y luego pedirá la auditoría.

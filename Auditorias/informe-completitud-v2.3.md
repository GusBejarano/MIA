# Informe de completitud — MIA Admin v2.3.0

**Fecha:** 2026-10-18
**Rama:** `dev` · **HEAD:** `ecb9cd4a` (2026-08-10 23:45:11 -0500) — commit público de v2.5, **no hay ni un solo commit nuevo** entre `ecb9cd4` y `HEAD` (`git log --oneline ecb9cd4..HEAD` → vacío, porque `HEAD` **es** `ecb9cd4`).
**Estado del árbol de trabajo:** con cambios sin commitear (4 archivos modificados, 2 archivos nuevos sin seguir, 5 archivos borrados, 1 carpeta nueva sin seguir).

**Nota de transparencia (regla 6, "no inventes"):** antes de que me pidieras esta verificación, en esta misma conversación detecté y corregí un bug de compilación en `src/app/admin/users/actions.ts` (una llamada a `requireAdminCaller`, función ya eliminada, que debía ser `requireAdminRole`). Esa corrección ya está aplicada en el árbol de trabajo que audito aquí — no es el estado "tal cual quedó" la sesión interrumpida original, es un paso de reparación mío, hecho fuera de esta verificación de solo lectura. Lo señalo para que no se confunda con trabajo de la sesión anterior.

---

## Resumen

| Fase | ✅ | 🟡 | ❌ | ❓ |
|---|---|---|---|---|
| Fase 0 (preparación) | 0 | 0 | 1 | 0 |
| Fase 1 (S1, F3, F4, B1, B2, B3) | 0 | 1 | 5 | 0 |
| Fase 2 (P1) | 0 | 0 | 1 | 0 |
| Fase 3 (C1, C2, C3) | 0 | 0 | 3 | 0 |
| Fase 4 (N1–N5) | 0 | 0 | 5 | 0 |
| Fase 5 (Versión, Tags, Documentos, Migraciones) | 0 | 0 | 4 | 0 |
| Fase 6 (lanzamiento) | 0 | 0 | 2 | 2 |
| **Total** | **0** | **1** | **21** | **2** |

**Conclusión en una línea:** de las ~24 piezas pedidas, **23 no existen en el repositorio** (ni commiteadas ni en el árbol de trabajo) y **1 está parcial y sin commitear** (S1). No hay Fase 2, 3, 4 ni 5 iniciadas en absoluto.

---

## Detalle por ítem

| Ítem | Estado | Evidencia | Qué falta |
|---|---|---|---|
| **Fase 0** (partir de `origin/main`, línea base) | ❌ No iniciada | No existe ninguna rama `admin-v2.3*` ni similar (`git branch -a` → solo `dev`, `main`, `dev-backup-2026-07-14`). El trabajo (lo poco que hay) se hizo directo sobre `dev`, sin commits, sin branch dedicada, sin archivo de línea base en el repo. | Todo: crear la rama desde `origin/main`, documentar la línea base de conteos. |
| **S1** (permisos por rol) | 🟡 Parcial, sin commitear | `src/lib/admin/access.ts` y `src/lib/admin/guards.ts` (nuevos, sin seguir por git) implementan `requireAdminUser/Role/TaskAccess/BenefitAccess/MerchantAccess/LocationAccess/AnyTaskAccess`. Aplicados en `auditActions.ts`, `catalogActions.ts`, `tasksActions.ts`, `users/actions.ts` (diff visible con `git diff`). `requireBenefitAccess` sí se usa donde corresponde en catálogo/auditoría. | (1) **Nada commiteado** — vive solo en el árbol de trabajo. (2) **Cero pruebas automatizadas**: no existe script `test` en `package.json` (`npm run test` → "Missing script"), no hay ningún archivo `*.test.ts`/`*.spec.ts` en todo el repo — el propio comentario de `access.ts` dice que las reglas "tienen que poder probarse solas, con dobles", pero esa prueba nunca se escribió. (3) El criterio pide guards admin-only en **Pagos** y en las **acciones de la Fase 4** (N1–N5) — no se puede cumplir porque esas pantallas no existen (ver P1 y N1–N5 abajo). |
| **F3** (botón "Usuario Final" en vista de tarea) | ❌ No iniciado | `src/app/admin/tasks/[taskId]/TaskDetailView.tsx:135` sigue con `<span className="w-4" />` en el lugar del botón, exactamente como describía el informe del 2026-10-14. | Todo. |
| **F4** (mensaje de auditoría con 3 casos) | ❌ No iniciado | `src/app/admin/EditPanel.tsx:400-403`: el aviso sigue siendo un único texto fijo — *"Este beneficio es presencial y no tiene comercio/sedes vinculadas..."* — mostrado siempre que `meetsCondition` no sea `true`, sin distinguir si `delivery_mode` es `NULL`, si es presencial sin sedes, o si cumple. | Los 3 mensajes diferenciados. |
| **B1** (`stripAccents`) | ❌ No iniciado | `src/lib/admin/coverageGate.ts:8` sigue literal: `s.normalize("NFD").replace(/[0300-036f]/g, "")` — el bug (clase de caracteres sin `\u`) **sigue presente**, no se tocó. | El fix (`/[̀-ͯ]/g`) y la prueba con "Jamundí"/dígitos/"f". |
| **B2** (`extractLatLngFromMapsUrl` compartida) | ❌ No iniciado | Sigue duplicada: `src/lib/admin/catalog.ts:224` (export real) y `src/app/admin/SedesTab.tsx:21` (copia local, comentario explícito de que es "espejo mínimo... no se puede [compartir]"). | Unificar en un módulo compartido usable desde cliente y servidor, con prueba. |
| **B3** (`redirectTo` por env var) | ❌ No iniciado | `src/app/admin/users/actions.ts:36` sigue con el literal `"https://descuentosinteligentes.com/admin/auth/confirm"` hardcodeado. No hay variable nueva en `.env.example` / `.env.local.example`. | La variable de entorno con el dominio de producción como default. |
| **P1** (opción Pagos) | ❌ No iniciado | `grep -rniE "pagos|payments" src/app/admin src/lib/admin` → el único resultado es un comentario de `access.ts:51` que *menciona* "Pagos" como algo que el rol admin debería ver, no una implementación. No hay ruta, componente, ni Server Action. | Todo el módulo. |
| **C1** (sedes de todas las ciudades, agrupadas) | ❌ No iniciado | `listMerchantLocations` (`catalog.ts:384-430`) sigue acotando por `resolve_city_scope` + `.overlaps()` a la ciudad de navegación, igual que documentaba el informe anterior. | Todo: quitar el filtro de ciudad, agrupar, ordenar, chips, plegado. |
| **C2** (`Ciudad(es)` calculada) | ❌ No iniciado | `EditPanel.tsx:258`: `textField("Ciudad(es)", "city", form, setForm)` — sigue siendo un campo de texto libre editable, no de solo lectura ni calculado. | Todo. |
| **C3** (ciudad de sede como desplegable de `city_regions`) | ❌ No iniciado | `SedesTab.tsx:390-397`: `<input type="text">` libre para `editing.city`, sin `<select>` ni fuente en `city_regions`. | Todo. |
| **N1** (capa de datos NIT/fusión) | ❌ No iniciado | `grep -rniE "\bnit\b|merge_merchants|nit_provisional" src/` → 0 resultados funcionales (solo el mismo comentario de `access.ts:51`). `searchMerchants` (`catalog.ts:258-283`) solo trae `id, name`, sin NIT ni exclusión de fusionados. | Todo: tipos, filtros, `searchMerchants` extendido. |
| **N2** ("+ Nuevo Convenio") | ❌ No iniciado | Sin rastro en el código. | Todo. |
| **N3** (bloque NIT + fusión asistida) | ❌ No iniciado | Sin rastro en el código; no existe ninguna llamada a `rpc("merge_merchants", ...)` en `src/`. | Todo. |
| **N4** (ajuste pestaña Sedes) | ❌ No iniciado | `SedesTab.tsx` sigue con el flujo actual (buscar/crear comercio como paso principal), sin encabezado "Comercio · NIT". | Todo. |
| **N5** (permisos de lo nuevo) | ❌ No iniciado | No hay Server Actions nuevas que proteger (dependiente de N1–N4, inexistentes). | Todo. |
| **Versión** (`src/lib/admin/version.ts`, header `Admin v2.3.0`) | ❌ No iniciado | `src/lib/admin/version.ts` **no existe** (`test -f` → MISSING). El header de `/admin` sigue leyendo `NEXT_PUBLIC_APP_VERSION` desde `package.json` (sin cambios, confirmado: `git diff --stat ecb9cd4 -- package.json` → vacío). | El archivo, su uso en `layout.tsx`, y confirmar que `package.json`/etiqueta de la app pública siguen intactos (eso último sí se cumple hoy, por omisión). |
| **Tags** (`admin-v2.0.0`, `admin-v2.1.0`, `admin-v2.3.0`) | ❌ No iniciado | `git tag --list` → solo existe **`v1.0`**. Ninguno de los tres tags `admin-v*` existe, ni local ni en `origin` (`git ls-remote --tags origin` no se ejecutó pero `git fetch` ya trajo todas las refs y no aparecen). | Crear los tres tags (el de 2.3.0 no corresponde aún, porque el trabajo no está terminado). |
| **Documentos** (`CHANGELOG.md`, README, `docs/ADMIN.md`) | ❌ No iniciado | Los tres: `CHANGELOG.md` MISSING, `docs/ADMIN.md` MISSING (ni la carpeta `docs/` existe), y `README.md` sin tocar desde `e8685a0` (2026-07-31) — mismo estado "desactualizado" que ya señalaba el informe del 2026-10-14 (sección D.5). | Los tres documentos completos. |
| **Migraciones** (baseline, ciudad+FK, cobertura desde sedes, NIT+fusión) | ❌ No iniciado | `supabase/` tiene las mismas 18 migraciones de siempre (última: `2026.08.08-mia_category_accent_normalization.sql`); ningún archivo nuevo relacionado con NIT, fusión, FK de `merchants`, o cobertura-desde-sedes. `grep -rni "nit" supabase/` → 0 resultados relevantes. No hay archivo SQL nuevo en ningún lugar del repo (`find . -iname "*.sql"` fuera de `supabase/` → vacío). | Los 4 archivos y el README de orden de migraciones. |

---

## Cambios sin commit

| Archivo | Ítem | ¿A medias? |
|---|---|---|
| `src/lib/admin/access.ts` (nuevo, sin seguir) | S1 | No — el archivo en sí está completo y compila/lintea limpio. |
| `src/lib/admin/guards.ts` (nuevo, sin seguir) | S1 | No — completo, compila/lintea limpio. |
| `src/app/admin/auditActions.ts` (modificado) | S1 | No — migración a guards finos completa para este archivo. |
| `src/app/admin/catalogActions.ts` (modificado) | S1 | No — migración a guards finos completa para este archivo. |
| `src/app/admin/tasksActions.ts` (modificado) | S1 | No — migración a guards compartidos completa para este archivo. |
| `src/app/admin/users/actions.ts` (modificado) | S1 | **Sí, estaba a medias**: tenía una llamada a `requireAdminCaller` (función eliminada) en `setUserActiveAction`, que rompía `tsc --noEmit`. Lo corregí yo en este mismo chat (ver nota de transparencia arriba), antes de que me pidieras esta verificación. Es el archivo que coincide con la referencia del contexto ("el último archivo que se veía en edición era `updateUserRoleAction`") — la función justo debajo, `setUserActiveAction`, es la que tenía el rastro roto. |
| `202.06.23-Proyecto MIA.pdf`, `2026.07.10 - Brand Kit v2 - MIA.MD`, `auditoria-mia-2026.07.21.md`, `informe-extraccion-v2.0-2026.07.30.md`, `notas-v1.3-2026.07.22.md` (borrados de la raíz) | Ninguno — no pertenecen al alcance de v2.3 | Son 5 documentos de la raíz del repo, movidos a `Auditorias/` (aparecen ahí, sin seguir por git, junto con un informe nuevo `2026.10.14-informe-estado-admin.md`). No tocan código ni son parte de ningún ítem de este prompt; ver hallazgo en la sección de regresión. |
| `Auditorias/` (carpeta nueva, sin seguir) | Ninguno | Reorganización de documentación, no código — igual, fuera del alcance declarado de paths permitidos. |

**Qué está subido a `origin` vs. solo local:** nada de lo anterior está subido — todo es working-tree sin commitear. `origin/dev` y `dev` local están sincronizados en `ecb9cd4`. Dato relevante no pedido explícitamente pero que cambia el panorama: **`origin/main` ya no es el commit `102eb0d` que describía el informe del 2026-10-14** — ahora `origin/main` == `origin/dev` == `ecb9cd4` (confirmado con `git diff --stat origin/main origin/dev` → vacío). Es decir, en algún momento entre el 14 y el 18 de octubre, **la app pública v2.5 (`dev`) se promovió a `main` en el remoto** — pero como ningún commit de Admin v2.3 existe en ningún lado, esa promoción **no incluye nada de lo pedido en este prompt**. Tu `main` local está desactualizado respecto a `origin/main` (falta un `git pull`), por separado de este tema.

---

## Fase 6: estado del lanzamiento

| Paso | Estado | Evidencia |
|---|---|---|
| Deploy en `dev` con el trabajo de v2.3 | ❌ No aplica / no iniciado | No hay nada de v2.3 commiteado ni pusheado a `dev`, así que no hay nada que desplegar todavía. |
| SQL del trigger de cobertura ejecutado | ❓ No verificado | No tengo acceso SQL directo (por diseño de este prompt). No hay tampoco el archivo de migración correspondiente en el repo (ver ítem "Migraciones"), así que ni siquiera hay un script candidato para ejecutar. |
| Promoción a `main` | ❌ No, para v2.3 específicamente | Verificado por git (no por DB): `origin/main` sí se actualizó recientemente, pero a `ecb9cd4`, el mismo commit de `dev` que **ya existía el 2026-08-10** — es la promoción de la app pública v2.5, no de Admin v2.3. Ningún commit con trabajo de v2.3 llegó a `main`. |
| Llave foránea ejecutada | ❓ No verificado | Mismo motivo: sin acceso SQL y sin migración candidata en el repo. Gustavo debe confirmarlo con `SELECT` desde su sesión, como indica el prompt. |

---

## Calidad (comandos de verificación)

Ejecutados sobre el árbol de trabajo actual (con los cambios sin commitear de S1 ya incluidos):

- **`npx tsc --noEmit -p .`** → **limpio, sin errores** (exit 0). *(Nota: esto ya incluye la corrección de `requireAdminCaller` que hice antes de esta verificación — sin ella, fallaba con `TS2552` en `users/actions.ts:73`.)*
- **`npx eslint .`** → **limpio, sin errores ni warnings** (exit 0).
- **`npm run test`** → **no existe el script** (`npm error Missing script: "test"`). No hay ningún archivo `*.test.*` / `*.spec.*` en el repo. **0 pruebas en total, para 0 de los ítems** (incluido S1, que es el único con código).
- **`npm run build`** → **build exitoso** (`✓ Compiled successfully`, 27 páginas generadas, incluye todas las rutas de `/admin` actuales). Un primer intento falló con `EPERM: operation not permitted, rmdir ...\.next\static\...` — es un bloqueo de archivo típico de OneDrive sincronizando la carpeta `.next` (artefacto de build, en `.gitignore`), no un error de código; se resolvió borrando `.next` (carpeta de build, no versionada) y reconstruyendo. No se commiteó nada del build.

---

## Regresión y protección de datos

- **`git diff --name-status ecb9cd4` (todo lo cambiado respecto a la línea base, incluido lo sin commitear):**
  ```
  D  202.06.23-Proyecto MIA.pdf
  D  2026.07.10 - Brand Kit v2 - MIA.MD
  D  auditoria-mia-2026.07.21.md
  D  informe-extraccion-v2.0-2026.07.30.md
  D  notas-v1.3-2026.07.22.md
  M  src/app/admin/auditActions.ts
  M  src/app/admin/catalogActions.ts
  M  src/app/admin/tasksActions.ts
  M  src/app/admin/users/actions.ts
  ```
  más lo no rastreado: `Auditorias/`, `src/lib/admin/access.ts`, `src/lib/admin/guards.ts`.

  **Hallazgo:** los 5 archivos borrados de la raíz están **fuera de la lista de paths permitidos** (`src/app/admin/**`, `src/lib/admin/**`, `middleware.ts`, `next.config.ts`, `docs/`, `supabase/`, README, CHANGELOG). No son código de la app pública — son un PDF, un `.MD` de brand kit y 3 informes/notas de texto, movidos a `Auditorias/` — así que **no es un hallazgo grave de seguridad/funcionalidad**, pero técnicamente incumple la regla de "nada fuera de los paths permitidos" y vale la pena que lo confirmes como intencional.
  **`package.json` no aparece en el diff** (confirmado aparte con `git diff --stat ecb9cd4 -- package.json` → sin salida) — cumple la regla explícita de que no debía tocarse.
  **Ningún archivo de la app pública (fuera de admin) cambió.**

- **Búsqueda de `delete`/`truncate`/actualización masiva** en el código nuevo (`access.ts`, `guards.ts`, y los 4 Server Action files modificados): **0 resultados**. Los únicos `.from(...).update(...)` preexistentes (cambio de rol, activar/desactivar usuario) ya estaban acotados por `id` desde antes y no cambiaron en esta migración de guards.

---

## Decisiones o suposiciones que tomé por mi cuenta (no estaban en el prompt)

1. Interpreté el bug `requireAdminCaller` (ya corregido por mí en el chat, antes de este prompt) como parte del estado "actual" a auditar, no como algo que debía revertir para ver el estado "original" de la interrupción — me pareció más útil reportar el estado real del repo hoy, con nota explícita de qué corregí yo y cuándo.
2. Borré la carpeta `.next` (artefacto de build, no versionado) para poder completar `npm run build`, porque el primer intento falló por un bloqueo de archivo de OneDrive. No es una acción sobre código ni datos, pero técnicamente es un cambio en el sistema de archivos que el prompt no mencionaba explícitamente; lo señalo por transparencia.
3. Clasifiqué el borrado de los 5 archivos de la raíz y la carpeta `Auditorias/` como "fuera de alcance pero no grave" en vez de "hallazgo grave" — son documentos, no código funcional. Si prefieres que lo trate con el mismo peso que un cambio de código fuera de alcance, dímelo.

---

## Recomendación: qué ítems faltan, en qué orden

Dado que **solo S1 tiene código**, y está sin commitear y sin pruebas, el orden lógico es:

1. **Cerrar S1 de verdad primero** (ya tiene código): commitear lo de `access.ts`/`guards.ts`/los 4 Server Actions, y escribir las pruebas con dobles que el propio comentario de `access.ts` dice que debían existir (analista dentro/fuera de alcance, admin, usuario inactivo). Es la única pieza de seguridad real pendiente y ya está escrita.
2. **F3, F4, B1, B2, B3** (Fase 1, el resto): son los más pequeños y acotados — B1 en particular es un fix de una línea con riesgo cero, y ya está identificado con precisión.
3. **C1, C2, C3** (Fase 3): dependen de datos que ya existen (sedes, `city_regions`), ningún bloqueo de diseño nuevo.
4. **Fase 2 (P1) y Fase 4 (N1–N5)**: son los módulos más grandes y nuevos (Pagos, comercio con NIT/fusión) — convendría confirmar contigo si siguen vigentes antes de invertir tiempo, dado que ninguno tiene ni una línea de código todavía.
5. **Fase 5** (versión, tags, documentos, migraciones) solo tiene sentido una vez las fases anteriores estén realmente terminadas y commiteadas — hacerlo antes dejaría documentación y tags describiendo algo que no existe.
6. **Fase 6** no puede avanzar hasta que haya algo commiteado y pusheado que lanzar.

# Ambientes

Desde Sprint 0 (2026-11-28/12-02, resuelve R5/R6 de `Auditorias/2026.11.26-DI-TECH-001-diagnostico-as-is.md`) hay dos ambientes completos — app + base de datos — en vez de uno solo compartido.

## Resumen

| | Desarrollo | Producción |
|---|---|---|
| Rama de git | `dev` | `main` |
| Sitio | `https://dev.descuentosinteligentes.com` (branch subdomain de Netlify) | `https://descuentosinteligentes.com` |
| Proyecto Supabase | `mia-dev` (`lzulasnomzylzaebigfw`) | `MIA by Descuentos Inteligentes` (`dgyxrccimhgwzlshrhvv`) |
| Workspace de Anthropic | `mia-dev` | `MIA by Descuentos Inteligentes` |
| `.env.local` (local) | apunta aquí por defecto | solo vía `.env.prod-readonly.local` |

`mia-dev` es una copia fiel del esquema y el catálogo real de producción (benefactores, beneficios, sedes) — **sin ningún dato personal ni de administración** (no se copiaron `users`, `events`, `admin_users`, etc., ver `docs/BD-CAMBIOS.md` entrada S0-04). Se puede recrear desde cero aplicando `supabase/migrations/20261128144052_bd_1_0_0_base.sql` seguido de las migraciones posteriores.

## Variables de entorno por contexto (Netlify)

Cada variable del sitio en Netlify (`Site configuration → Environment variables`) tiene un valor distinto por `deploy context`:

| Variable | Production | Branch deploys / Preview Server & Agent Runners |
|---|---|---|
| `SUPABASE_URL` | producción | mia-dev |
| `SUPABASE_SERVICE_ROLE_KEY` | producción | mia-dev |
| `SUPABASE_PUBLISHABLE_KEY` | producción | mia-dev |
| `ANTHROPIC_API_KEY` | workspace de producción | workspace mia-dev |
| `BEDI_HASH_SALT` | mismo valor en ambos (salt compartido a nivel BEDI, no es secreto por ambiente) | |
| `ADMIN_INVITE_REDIRECT_URL` | vacío (usa el default de producción en código) | `https://dev.descuentosinteligentes.com` |

Local (`npm run dev`): `.env.local` apunta a **mia-dev** por defecto (igual que la rama `dev`). Los valores de producción viven aparte, en `.env.prod-readonly.local` (no versionado, ignorado por git vía el patrón `.env*` en `.gitignore`) — ese archivo es **solo para scripts manuales de lectura/comparación contra producción**, nunca para levantar la app.

## Paso 0 de cada sprint

Antes de empezar a trabajar en un sprint nuevo:

1. Confirmar que no hay drift sin documentar entre lo que hay en producción y lo último versionado en `supabase/migrations/` + `docs/BD-CAMBIOS.md` (comparación de solo lectura contra producción, usando `.env.prod-readonly.local`).
2. Si `mia-dev` quedó desactualizado frente a producción (por un sync de un sprint anterior, o por cambios manuales), aplicar ahí las migraciones que falten antes de empezar a desarrollar.
3. Todo el desarrollo del sprint ocurre en la rama `dev` contra `mia-dev` — nunca directo contra producción.

## Regla de aprobación: dev → producción

El ciclo de un sprint es:

1. Se desarrolla y se prueba todo en `dev` / `mia-dev`.
2. Al terminar, se junta un reporte de lo hecho (como `Versiones/SprintNN - Lo que se hizo.md`).
3. **Solo con un visto bueno explícito** del CEO se hace el deploy de lo mismo a producción: app (`dev` → `main`), BD (aplicar en producción las migraciones ya probadas en mia-dev) y, si aplica, panel admin.
4. Tras ese deploy, `dev` y producción vuelven a estar igualados (mismo esquema, mismo código) y se repite el ciclo con el siguiente sprint.

Ninguna acción con impacto visible en producción (push a `main`, crear/subir un tag, aplicar una migración ahí, borrar/modificar filas) se hace sin una autorización explícita y puntual para ese paso — "sigue" o un visto bueno genérico no cuenta como autorización para un paso específico de producción.

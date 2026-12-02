# Sprint 0 — Ambiente de desarrollo (dev/prod separados)

**Fecha:** 2026-11-28
**Origen:** `sprint-0-prompt-claude-code-ambiente-dev.md`, para resolver R5/R6 de `Auditorias/2026.11.26-DI-TECH-001-diagnostico-as-is.md` (BD compartida entre dev y producción, esquema no reproducible).
**Objetivo del sprint:** dejar de trabajar directo sobre producción. Crear un proyecto Supabase `mia-dev` como copia fiel de producción (esquema + catálogo real, sin datos personales), para que los siguientes sprints se desarrollen ahí y solo se sincronicen a producción con autorización explícita.
**Regla seguida en todo el sprint:** fidelidad, no corrección — `mia-dev` reproduce producción tal cual, incluyendo defectos conocidos (ej. `city_regions` sin RLS), sin arreglar nada de paso.

## Resumen por ítem

| Ítem | Estado | Detalle |
|---|---|---|
| S0-01 | Sin drift confirmado | Se verificó que no hay cambios sin documentar en producción. El tag `app-v2.5.0` sobre `187d4b9` queda pendiente de autorización explícita para crear y publicar (no se ha hecho). |
| S0-02 | ✅ Hecho | Esquema completo de producción extraído con `pg_dump` (PostgreSQL 17, sin Docker) vía *session pooler* de Supabase, versionado en `supabase/migrations/20261128144052_bd_1_0_0_base.sql`. Aplicado contra `mia-dev` con 0 errores; conteo de objetos idéntico a producción (20 tablas, 1 vista, 1 vista materializada, 251 funciones, 7 triggers, 51 índices, 3 extensiones). Detalle completo en `docs/BD-CAMBIOS.md` ("Base de datos 1.0.0"). |
| S0-03 | Parcial | Cuentas de prueba admin y analista creadas directamente en `mia-dev` vía API (sin invitación por correo, porque el sitio de dev aún no está conectado — eso es S0-05). Confirmado hoy: el login y el enrolamiento de doble factor (TOTP, Google Authenticator) funcionan correctamente contra `mia-dev`. Pendiente: confirmar en el dashboard de Supabase de `mia-dev` que "Allow new users to sign up" esté deshabilitado y que TOTP/Email estén habilitados como en producción. |
| S0-04 | ✅ Hecho | Catálogo real (programs, city_regions, app_settings, profile_learning_fields, merchants, benefits, benefit_locations, benefit_location_links) copiado de solo lectura desde producción a `mia-dev`. **No** se copiaron datos personales ni de administración (users, events, admin_users, etc.) — regla explícita del sprint. Verificado conteo idéntico fila por fila, incluyendo desglose por benefactor (Comfandi, Comfenalco, Coomeva, USB Cali). Secuencia de NIT provisional sincronizada. Detalle completo en `docs/BD-CAMBIOS.md` ("S0-04"). |
| S0-05 | No iniciado | Conectar el branch `dev` de Netlify al proyecto `mia-dev` (variables de entorno según `.env.example`, usando la API key de Anthropic del workspace `mia-dev`, no la de producción). Como paso intermedio, se levantó un servidor local (`npm run dev`) apuntando a `mia-dev` sin tocar `.env.local`, para no bloquear la prueba de 2FA mientras se agenda S0-05. |
| S0-06 | No iniciado | Pruebas de humo sobre el sitio de dev una vez esté conectado (S0-05); prueba manual de Gustavo; confirmar que no aparecen filas nuevas en producción después. |
| S0-07 | No iniciado | Documentar `docs/AMBIENTES.md`: qué es cada ambiente, "Paso 0" de cada sprint, regla de aprobación para sincronizar dev → producción. |
| S0-08 | En curso | Este archivo es parte de la documentación de versión del sprint. Falta reforzar en `docs/BD-CAMBIOS.md` la regla de que todo cambio futuro de BD pasa por migración versionada. |

## Lo más importante para producción

- **Nada se modificó en producción.** Todo lo de este sprint fue lectura (extracción de esquema y de catálogo) o escritura exclusivamente en `mia-dev`.
- Las credenciales de producción (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, etc. en `.env.local`) siguen apuntando a producción, sin cambios — el swap a `mia-dev` queda reservado para cuando el ciclo dev→prod esté definido en S0-07.
- El tag `app-v2.5.0` y cualquier otro paso con impacto visible en producción siguen esperando autorización explícita, punto por punto.

## Diferencias nuevas encontradas al extraer el esquema (nunca documentadas antes)

- `user_programs.prioridad` (smallint, default 1) reemplaza a `es_principal` en la UI de "Mis conexiones"; `es_principal` sigue en la tabla pero en desuso.
- `users.avatar` (text, default `'negro'`) — ya se sabía de la función en `ProfileSheet.tsx`, pero la columna nunca había quedado registrada en ningún documento de esquema.

## Pendiente para cerrar el sprint

1. ~~Confirmar configuración de Auth en el dashboard de `mia-dev` (S0-03)~~ — hecho 2026-11-30 (signups abiertos apagado, Email y TOTP activos, igual que producción).
2. ~~Conectar Netlify `dev` → `mia-dev` (S0-05)~~ — hecho 2026-11-30. 6 variables configuradas por contexto (Branch deploys + Preview Server & Agent Runners con valores de mia-dev), subdominio `dev.descuentosinteligentes.com` creado, deploy verificado sirviendo mia-dev (login confirmado con cuenta de prueba + log de diagnóstico mostrando el host correcto).
3. S0-06 (pruebas de humo) — en curso: registro, Mis Beneficios, detalle de tarjeta y chat probados OK en dev. Login admin con 2FA pendiente de probar. Falta confirmar que los datos de la prueba quedaron en mia-dev y que no apareció nada nuevo en producción.
4. Escribir `docs/AMBIENTES.md` (S0-07) — pendiente, incluye el swap de `.env.local` → mia-dev con `.env.prod-readonly.local` (aprobado por el CEO).
5. Entregable final `DI-DEL-001` — pendiente.

### Hallazgo nuevo (no es de Sprint 0, es un bug ya existente en producción)

Durante S0-06 se encontró que el mensaje de "compartir ubicación" en el chat de MIA se repite en loop (se responde sí o no y vuelve a preguntar), bloqueando poder escribir libremente en el chat. **Confirmado que pasa igual en producción** (probado por el CEO el 2026-11-30) — no es algo que haya roto la configuración de dev, es un defecto preexistente. Queda para investigar y resolver en un sprint futuro (no en el alcance de Sprint 0, que es solo de infraestructura). Sospecha a revisar primero: el estado de la sesión del chat (`stage`) parece reiniciarse a `location_permission` cada vez que se remonta el componente de chat (ej. al cerrar/reabrir el panel), sin volver a consultar `locationPermissionGranted` ya guardado en Supabase — ver `src/components/mia/ChatPanel.tsx` y `src/lib/mia/onboarding.ts` (método `start`).

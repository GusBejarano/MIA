# Sprint 0 — Ambiente de desarrollo (dev/prod separados)

**Fecha:** 2026-11-28
**Origen:** `sprint-0-prompt-claude-code-ambiente-dev.md`, para resolver R5/R6 de `Auditorias/2026.11.26-DI-TECH-001-diagnostico-as-is.md` (BD compartida entre dev y producción, esquema no reproducible).
**Objetivo del sprint:** dejar de trabajar directo sobre producción. Crear un proyecto Supabase `mia-dev` como copia fiel de producción (esquema + catálogo real, sin datos personales), para que los siguientes sprints se desarrollen ahí y solo se sincronicen a producción con autorización explícita.
**Regla seguida en todo el sprint:** fidelidad, no corrección — `mia-dev` reproduce producción tal cual, incluyendo defectos conocidos (ej. `city_regions` sin RLS), sin arreglar nada de paso.

## Resumen por ítem

| Ítem | Estado | Detalle |
|---|---|---|
| S0-01 | ✅ Hecho | Sin drift confirmado en producción. Tag `app-v2.5.0` creado y subido sobre `187d4b9` (2026-11-30, con autorización explícita) — intencionalmente sobre el commit de producción, no sobre `dev` (que ya avanzó con commits de documentación de este mismo sprint). |
| S0-02 | ✅ Hecho | Esquema completo de producción extraído con `pg_dump` (PostgreSQL 17, sin Docker) vía *session pooler* de Supabase, versionado en `supabase/migrations/20261128144052_bd_1_0_0_base.sql`. Aplicado contra `mia-dev` con 0 errores; conteo de objetos idéntico a producción (20 tablas, 1 vista, 1 vista materializada, 251 funciones, 7 triggers, 51 índices, 3 extensiones). Detalle completo en `docs/BD-CAMBIOS.md` ("Base de datos 1.0.0") y en `version/2026.11.28 - BD 1.0.0 - Notas de version.md`. |
| S0-03 | ✅ Hecho | Cuentas de prueba admin y analista creadas en `mia-dev` vía API. Login + 2FA (TOTP, Google Authenticator) confirmado funcionando. Configuración de Auth en el dashboard de `mia-dev` verificada igual que producción: "Allow new users to sign up" deshabilitado, Email y TOTP habilitados (2026-11-30). |
| S0-04 | ✅ Hecho | Catálogo real (programs, city_regions, app_settings, profile_learning_fields, merchants, benefits, benefit_locations, benefit_location_links) copiado de solo lectura desde producción a `mia-dev`. **No** se copiaron datos personales ni de administración (users, events, admin_users, etc.) — regla explícita del sprint. Verificado conteo idéntico fila por fila, incluyendo desglose por benefactor (Comfandi, Comfenalco, Coomeva, USB Cali). Secuencia de NIT provisional sincronizada. Detalle completo en `docs/BD-CAMBIOS.md` ("S0-04"). |
| S0-05 | ✅ Hecho | Rama `dev` de Netlify conectada a `mia-dev`: 6 variables configuradas por contexto (Branch deploys + Preview Server & Agent Runners con valores de mia-dev; Production intacto), subdominio `dev.descuentosinteligentes.com` creado. Verificado dos veces de forma independiente: (1) log de diagnóstico temporal mostrando el host correcto de Supabase, ya quitado del código; (2) hash del número de teléfono de una prueba de registro real encontrado en `mia-dev` y ausente en producción. |
| S0-06 | ✅ Hecho | Registro, Mis Beneficios, detalle de tarjeta, chat y login admin (ambos roles, con 2FA) probados en el sitio de dev. Aislamiento confirmado: los datos de las pruebas quedaron en `mia-dev`, producción no recibió nada nuevo salvo una prueba deliberada que el propio CEO hizo ahí para comparar un bug (ver hallazgo abajo) — esa fila de prueba ya se borró de producción, con autorización explícita. |
| S0-07 | ✅ Hecho | `docs/AMBIENTES.md` creado (ambientes, variables por contexto de Netlify, "Paso 0" de cada sprint, regla de aprobación dev → producción). Ejecutado el swap de `.env.local`: ahora apunta a `mia-dev` por defecto (igual que la rama `dev`); los valores de producción se movieron a `.env.prod-readonly.local` (no versionado, ya cubierto por el patrón `.env*` de `.gitignore` — sin cambios ahí). |
| S0-08 | ✅ Hecho | Regla reforzada en `docs/BD-CAMBIOS.md`: todo cambio futuro de esquema pasa por `supabase/migrations/`, se aplica primero en `mia-dev` y se documenta con una entrada nueva. Notas de versión completas en `version/2026.11.28 - BD 1.0.0 - Notas de version.md`. |

## Lo más importante para producción

- **Nada se modificó en producción sin autorización explícita, paso por paso.** Las únicas escrituras en producción durante todo el sprint fueron: el tag `app-v2.5.0` (autorizado) y el borrado de una fila de prueba del propio CEO (autorizado) — todo lo demás ahí fue de solo lectura.
- `.env.local` ahora apunta a `mia-dev` por defecto (swap de S0-07, aprobado por el CEO); producción quedó aparte en `.env.prod-readonly.local`, solo para scripts de comparación de solo lectura.
- Cualquier futuro paso con impacto visible en producción (deploy de `dev` a `main`, aplicar ahí una migración, etc.) sigue esperando autorización explícita, punto por punto — ver la regla en `docs/AMBIENTES.md`.

## Diferencias nuevas encontradas al extraer el esquema (nunca documentadas antes)

- `user_programs.prioridad` (smallint, default 1) reemplaza a `es_principal` en la UI de "Mis conexiones"; `es_principal` sigue en la tabla pero en desuso.
- `users.avatar` (text, default `'negro'`) — ya se sabía de la función en `ProfileSheet.tsx`, pero la columna nunca había quedado registrada en ningún documento de esquema.

## Pendiente para cerrar el sprint

Todos los ítems S0-01 a S0-08 quedaron hechos (ver tabla arriba). Solo falta:

1. Entrega formal del reporte `DI-DEL-001` al CEO/producto (este mismo documento + el detalle de `docs/BD-CAMBIOS.md` cubren el contenido; falta el formato final pedido en el prompt original del sprint).

### Hallazgo nuevo (no es de Sprint 0, es un bug ya existente en producción)

Durante S0-06 se encontró que el mensaje de "compartir ubicación" en el chat de MIA se repite en loop (se responde sí o no y vuelve a preguntar), bloqueando poder escribir libremente en el chat. **Confirmado que pasa igual en producción** (probado por el CEO el 2026-11-30, usando el mismo número de prueba en ambos sitios para comparar) — no es algo que haya roto la configuración de dev, es un defecto preexistente. Reproducido también desde el botón flotante de chat "MIA" dentro de "Mis Beneficios": ese botón parece abrir una sesión de conversación separada que no hereda la ciudad/benefactor ya seleccionados en la pantalla principal, lo que encaja con la sospecha de causa raíz.

**Decisión del CEO (2026-12-02): este bug entra a Sprint 1, con prioridad "estabilizar".** No se investiga ni se toca código en Sprint 0 (fuera de alcance, que es solo de infraestructura). Sospecha a revisar primero en Sprint 1: el estado de la sesión del chat (`stage`) parece reiniciarse a `location_permission` cada vez que se remonta el componente de chat (ej. al abrir el botón flotante "MIA" desde Mis Beneficios, o al cerrar/reabrir el panel), sin volver a consultar `locationPermissionGranted` ya guardado en Supabase — ver `src/components/mia/ChatPanel.tsx` y `src/lib/mia/onboarding.ts` (método `start`).

La fila de usuario y el evento que esa prueba de comparación dejó en producción ya se borraron (con autorización explícita, 2026-12-02) — no queda ningún residuo de la prueba ahí.

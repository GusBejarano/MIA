-- BD 1.2.3 - marca si una corrida fue de reconciliacion inicial (DI-TECH-002 v4).
-- Necesario porque un benefactor grande (ej. USB Cali, ~96 paginas) puede no terminar
-- de reconciliar en una sola corrida (tope de 13 min) - la siguiente corrida retoma, y
-- NO debe volver a marcar "reemplazada" las propuestas que la corrida anterior (tambien
-- de reconciliacion) ya dejo pendientes, o se pierde todo el progreso en cada reintento.
ALTER TABLE "public"."agent_runs" ADD COLUMN IF NOT EXISTS "is_reconciliation" boolean DEFAULT false NOT NULL;

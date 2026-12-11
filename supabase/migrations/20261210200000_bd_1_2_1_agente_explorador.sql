-- BD 1.2.1 -- Sprint 1, Entrega 1.2, addendum "Agente explorador" (DI-TECH-002 v3, seccion 9).
-- Agrega exploracion guiada por IA sobre benefactor_sources (pagina_publica con explore=true).
-- No aplicada en produccion -- pendiente de prueba en mia-dev.

alter table "benefactor_sources"
  add column if not exists "explore" boolean not null default false,
  add column if not exists "parent_source_id" uuid references "benefactor_sources"("id"),
  add column if not exists "discovered_via_url" text,
  add column if not exists "is_pdf" boolean not null default false,
  add column if not exists "explore_max_pages" int not null default 200,
  add column if not exists "explore_max_pdf_mb" int not null default 10,
  add column if not exists "explore_pause_ms" int not null default 500,
  add column if not exists "explore_cost_cap_usd" numeric not null default 2.00,
  add column if not exists "explore_frequency" text not null default 'mensual',
  add column if not exists "last_explored_at" timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'benefactor_sources_explore_frequency_check'
  ) then
    alter table "benefactor_sources"
      add constraint "benefactor_sources_explore_frequency_check"
      check ("explore_frequency" in ('semanal', 'mensual'));
  end if;
end $$;

create index if not exists "benefactor_sources_parent_source_id_idx" on "benefactor_sources" ("parent_source_id");

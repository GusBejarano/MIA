import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/mia/supabaseClient";
import { signedUrlForDocument } from "@/lib/agent/sourceFetch";

/**
 * Resuelve "Ver condiciones oficiales" para un beneficio cuya fuente es un
 * documento_cargado publico (is_public = true). El bucket de Storage es
 * privado - esta ruta genera una URL firmada de corta duracion en el momento,
 * nunca expone storage_path directo. Si la fuente es pagina_publica, el
 * boton usa esa url directamente y nunca llega aqui (ver DI-TECH-002 v2
 * seccion 2.7 / ajuste 2).
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ benefitId: string }> }) {
  const { benefitId } = await params;

  const { data: benefit } = await supabase
    .from("benefits")
    .select("last_confirmed_source_id")
    .eq("id", benefitId)
    .maybeSingle();
  if (!benefit?.last_confirmed_source_id) {
    return NextResponse.json({ error: "No disponible" }, { status: 404 });
  }

  const { data: source } = await supabase
    .from("benefactor_sources")
    .select("mechanism, storage_path, is_public")
    .eq("id", benefit.last_confirmed_source_id)
    .maybeSingle();
  if (!source || source.mechanism !== "documento_cargado" || !source.is_public || !source.storage_path) {
    return NextResponse.json({ error: "No disponible" }, { status: 404 });
  }

  const signedUrl = await signedUrlForDocument(source.storage_path, 300);
  if (!signedUrl) {
    return NextResponse.json({ error: "No se pudo generar el enlace" }, { status: 404 });
  }

  return NextResponse.redirect(signedUrl);
}

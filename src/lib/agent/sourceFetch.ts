import { supabase } from "../mia/supabaseClient";
import { cleanHtmlToText } from "./hashing";
import type { BenefactorSource, FetchedSource } from "./types";

const BUCKET = "benefactor-sources";
const MAX_SNAPSHOT_CHARS = 20000;

export async function fetchBenefactorSource(source: BenefactorSource): Promise<FetchedSource> {
  if (source.mechanism === "pagina_publica") {
    return fetchPaginaPublica(source.url);
  }
  return fetchDocumentoCargado(source.storage_path);
}

async function fetchPaginaPublica(url: string | null): Promise<FetchedSource> {
  if (!url) return { ok: false, error: "Fuente pagina_publica sin url." };
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status} al leer ${url}` };
    }
    const html = await res.text();
    const cleanedText = cleanHtmlToText(html);
    return {
      ok: true,
      cleanedText,
      documentBytes: null,
      hashInput: Buffer.from(cleanedText, "utf8"),
      rawContentForSnapshot: cleanedText.slice(0, MAX_SNAPSHOT_CHARS),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Error desconocido al leer la pagina." };
  }
}

async function fetchDocumentoCargado(storagePath: string | null): Promise<FetchedSource> {
  if (!storagePath) return { ok: false, error: "Fuente documento_cargado sin storage_path." };
  const { data, error } = await supabase.storage.from(BUCKET).download(storagePath);
  if (error || !data) {
    return { ok: false, error: error?.message ?? "No se pudo descargar el documento." };
  }
  const documentBytes = Buffer.from(await data.arrayBuffer());
  return {
    ok: true,
    cleanedText: null,
    documentBytes,
    hashInput: documentBytes,
    rawContentForSnapshot: `[documento_cargado: ${storagePath}, ${documentBytes.length} bytes]`,
  };
}

/** URL firmada de corta duracion para servir un documento_cargado (benefits.original_source_url -> ruta interna -> esto). */
export async function signedUrlForDocument(storagePath: string, expiresInSeconds = 300): Promise<string | null> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data) return null;
  return data.signedUrl;
}

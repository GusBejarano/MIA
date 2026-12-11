import { supabase } from "../mia/supabaseClient";
import { cleanHtmlToText } from "./hashing";
import type { BenefactorSource, FetchedSource } from "./types";

const BUCKET = "benefactor-sources";
const MAX_SNAPSHOT_CHARS = 20000;

export async function fetchBenefactorSource(
  source: BenefactorSource,
  opts?: { maxPdfMb?: number }
): Promise<FetchedSource> {
  if (source.mechanism === "pagina_publica") {
    return fetchPaginaPublica(source.url, opts?.maxPdfMb ?? 10);
  }
  return fetchDocumentoCargado(source.storage_path);
}

function looksLikePdf(contentType: string | null, url: string): boolean {
  if (contentType?.toLowerCase().includes("pdf")) return true;
  return url.toLowerCase().split("?")[0].endsWith(".pdf");
}

/** Enlaces <a href> al mismo dominio de baseUrl, con su texto ancla. Sin libreria nueva (regex simple). */
export function extractSameDomainLinks(html: string, baseUrl: string): { url: string; anchorText: string }[] {
  const base = new URL(baseUrl);
  const seen = new Set<string>();
  const links: { url: string; anchorText: string }[] = [];
  const anchorRegex = /<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = match[1];
    const anchorText = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    try {
      const resolved = new URL(rawHref, base);
      if (resolved.hostname !== base.hostname) continue;
      resolved.hash = "";
      const normalized = resolved.toString();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      links.push({ url: normalized, anchorText });
    } catch {
      // href no parseable (mailto:, javascript:, etc.) - se ignora.
    }
  }
  return links;
}

export async function fetchPaginaPublica(url: string | null, maxPdfMb: number): Promise<FetchedSource> {
  if (!url) return { ok: false, error: "Fuente pagina_publica sin url." };
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status} al leer ${url}` };
    }

    if (looksLikePdf(res.headers.get("content-type"), url)) {
      const contentLength = Number(res.headers.get("content-length") ?? "0");
      if (contentLength > maxPdfMb * 1024 * 1024) {
        return { ok: false, error: `PDF de ${(contentLength / (1024 * 1024)).toFixed(1)} MB, excede el tope de ${maxPdfMb} MB.` };
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > maxPdfMb * 1024 * 1024) {
        return { ok: false, error: `PDF de ${(buf.byteLength / (1024 * 1024)).toFixed(1)} MB, excede el tope de ${maxPdfMb} MB.` };
      }
      return {
        ok: true,
        cleanedText: null,
        documentBytes: buf,
        hashInput: buf,
        rawContentForSnapshot: `[pagina_publica PDF: ${url}, ${buf.byteLength} bytes]`,
        links: [],
      };
    }

    const html = await res.text();
    const cleanedText = cleanHtmlToText(html);
    return {
      ok: true,
      cleanedText,
      documentBytes: null,
      hashInput: Buffer.from(cleanedText, "utf8"),
      rawContentForSnapshot: cleanedText.slice(0, MAX_SNAPSHOT_CHARS),
      links: extractSameDomainLinks(html, url),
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
    links: [],
  };
}

/** URL firmada de corta duracion para servir un documento_cargado (benefits.original_source_url -> ruta interna -> esto). */
export async function signedUrlForDocument(storagePath: string, expiresInSeconds = 300): Promise<string | null> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data) return null;
  return data.signedUrl;
}

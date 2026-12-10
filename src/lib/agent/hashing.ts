import { createHash } from "node:crypto";

export function sha256Hex(input: Buffer | string): string {
  return createHash("sha256").update(input).digest("hex");
}

/**
 * Limpia HTML para el hash y para mandarselo a Haiku: quita scripts, estilos,
 * comentarios y etiquetas, colapsa espacios. No es un parser HTML completo -
 * es deliberadamente simple (sin dependencia nueva) porque solo necesita que
 * un cambio real de contenido mueva el hash, no que el texto quede perfecto.
 */
export function cleanHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

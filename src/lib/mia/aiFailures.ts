import Anthropic from "@anthropic-ai/sdk";
import { supabase } from "./supabaseClient";

/**
 * Clasificacion de mejor esfuerzo de un error de la API de Anthropic -
 * nunca exacta (el SDK no distingue "saldo agotado" con un codigo propio,
 * solo un APIError generico con status 400 y un mensaje de texto), pero
 * suficiente para que el admin vea de un vistazo si el problema es plata,
 * limite de uso, el servicio de Anthropic caido, u otra cosa (S1-A4).
 */
function classifyAiError(err: unknown): { errorType: string; detail: string } {
  if (err instanceof Anthropic.APIError) {
    const msg = err.message ?? "";
    const detail = msg.slice(0, 500);
    if (/credit balance|saldo/i.test(msg)) return { errorType: "saldo_agotado", detail };
    if (err.status === 429) return { errorType: "limite_de_uso", detail };
    if (err.status && err.status >= 500) return { errorType: "servicio_caido", detail };
    return { errorType: "error_ia", detail };
  }
  const detail = err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500);
  return { errorType: "error_desconocido", detail };
}

/**
 * Registra una falla de IA para la alerta del admin (S1-A4) - de mejor
 * esfuerzo, nunca lanza: una falla al REGISTRAR la falla no debe sumarse
 * al problema que el usuario ya esta teniendo.
 */
export async function logAiFailure(err: unknown): Promise<void> {
  const { errorType, detail } = classifyAiError(err);
  try {
    const { error } = await supabase.from("ai_failures").insert({ error_type: errorType, detail });
    if (error) throw error;
  } catch (logErr) {
    console.error("No se pudo registrar la falla de IA (no bloqueante):", logErr);
  }
}

/**
 * Mensaje que ve el beneficiario cuando la IA falla (S1-A4) - nunca el
 * generico "MIA no pudo responder, intenta de nuevo". No distingue el tipo
 * de falla de cara al usuario (saldo agotado o un corte del servicio se
 * ven igual desde su lado) - esa distincion es solo para el admin.
 */
export const AI_FAILURE_USER_MESSAGE =
  "MIA está teniendo un problema para responder justo ahora. No es algo que hayas hecho tú - ya quedó registrado para revisarlo. Intenta de nuevo en un momento.";

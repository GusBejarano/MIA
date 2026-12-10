import { supabase } from "@/lib/mia/supabaseClient";

export type AiFailureRow = {
  id: number;
  occurredAt: string;
  errorType: string;
  detail: string | null;
};

const RECENT_LIMIT = 100;

/** Fallas de IA recientes (S1-A4), mas nuevas primero - para /admin/alertas. */
export async function listRecentAiFailures(): Promise<AiFailureRow[]> {
  const { data, error } = await supabase
    .from("ai_failures")
    .select("id, occurred_at, error_type, detail")
    .order("occurred_at", { ascending: false })
    .limit(RECENT_LIMIT);
  if (error) {
    throw new Error(`No se pudieron consultar las fallas de IA: ${error.message}`);
  }
  return (data ?? []).map((r) => ({
    id: r.id as number,
    occurredAt: r.occurred_at as string,
    errorType: r.error_type as string,
    detail: (r.detail as string | null) ?? null,
  }));
}

/** Cuantas veces ocurrio cada tipo de falla en las ultimas 24 horas - para el resumen de arriba de la pagina. */
export function summarizeLast24h(rows: AiFailureRow[]): { errorType: string; count: number }[] {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (new Date(row.occurredAt).getTime() < cutoff) continue;
    counts.set(row.errorType, (counts.get(row.errorType) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([errorType, count]) => ({ errorType, count }))
    .sort((a, b) => b.count - a.count);
}

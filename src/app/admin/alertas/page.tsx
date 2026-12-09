import { redirect } from "next/navigation";
import { getCurrentAdminUser } from "@/lib/admin/currentAdminUser";
import { listRecentAiFailures, summarizeLast24h } from "@/lib/admin/alerts";

const ERROR_TYPE_LABEL: Record<string, string> = {
  saldo_agotado: "Saldo de Anthropic agotado",
  limite_de_uso: "Límite de uso de la API",
  servicio_caido: "Servicio de Anthropic caído",
  error_ia: "Error de la API de Anthropic",
  error_desconocido: "Otro error",
};

function formatOccurredAt(iso: string): string {
  return new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota" });
}

// Solo admin (S1-A4) - mismo criterio que Pagos/Catálogo, el costo/salud
// de la IA es una preocupación de negocio, no del dia a dia de un
// analista (ver AdminNav.tsx).
export default async function AlertasPage() {
  const currentUser = await getCurrentAdminUser();
  if (!currentUser) redirect("/admin/login");
  if (currentUser.role !== "admin") redirect("/admin/tasks");

  const failures = await listRecentAiFailures();
  const summary = summarizeLast24h(failures);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-lg font-semibold text-zinc-900">Alertas de IA</h1>
      <p className="mt-1 text-sm text-zinc-500">
        Fallas al llamar a la IA de MIA (incluido saldo agotado) - lo que el beneficiario ve en
        ese momento es un mensaje aparte, siempre amable, nunca este detalle técnico.
      </p>

      <div className="mt-4 flex flex-wrap gap-3">
        {summary.length === 0 ? (
          <p className="text-sm text-zinc-400">Sin fallas en las últimas 24 horas.</p>
        ) : (
          summary.map((s) => (
            <div key={s.errorType} className="rounded-lg border border-zinc-200 px-3 py-2">
              <p className="text-xs text-zinc-500">{ERROR_TYPE_LABEL[s.errorType] ?? s.errorType}</p>
              <p className="text-xl font-semibold text-zinc-900">{s.count}</p>
              <p className="text-xs text-zinc-400">últimas 24h</p>
            </div>
          ))
        )}
      </div>

      <table className="mt-6 w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-200 text-left text-zinc-500">
            <th className="py-2 pr-4">Fecha</th>
            <th className="py-2 pr-4">Tipo</th>
            <th className="py-2">Detalle</th>
          </tr>
        </thead>
        <tbody>
          {failures.length === 0 && (
            <tr>
              <td colSpan={3} className="py-4 text-zinc-400">
                Sin fallas registradas todavía.
              </td>
            </tr>
          )}
          {failures.map((f) => (
            <tr key={f.id} className="border-b border-zinc-100 align-top">
              <td className="py-2 pr-4 whitespace-nowrap text-zinc-600">
                {formatOccurredAt(f.occurredAt)}
              </td>
              <td className="py-2 pr-4 whitespace-nowrap text-zinc-900">
                {ERROR_TYPE_LABEL[f.errorType] ?? f.errorType}
              </td>
              <td className="py-2 text-zinc-500">{f.detail ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

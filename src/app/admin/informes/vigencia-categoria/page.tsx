import { requireAdminRole } from "@/lib/admin/guards";
import { buildVigenciaCategoriaReport } from "@/lib/agent/reports";
import PrintButton from "./PrintButton";

export default async function VigenciaCategoriaPage() {
  await requireAdminRole();
  const rows = await buildVigenciaCategoriaReport();
  const seenBenefactors = new Set<string>();

  return (
    <div className="p-4 print:p-0">
      <style>{`@media print { nav, .no-print { display: none !important; } }`}</style>
      <div className="no-print mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold">Informe de vigencia por categoría del benefactor</h1>
        <div className="flex gap-2">
          <a href="/admin/informes/vigencia-categoria/csv" className="rounded border px-3 py-1 text-sm">
            Descargar CSV
          </a>
          <PrintButton />
        </div>
      </div>

      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-zinc-300 text-xs text-zinc-500">
            <th className="py-1">Benefactor</th>
            <th>Categoría (texto del benefactor)</th>
            <th>Cantidad</th>
            <th>% del benefactor</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const showBenefactor = !seenBenefactors.has(r.benefactorName);
            seenBenefactors.add(r.benefactorName);
            return (
              <tr key={i} className="border-b border-zinc-100">
                <td className="py-1 font-semibold">{showBenefactor ? r.benefactorName : ""}</td>
                <td>{r.categoryText}</td>
                <td>{r.count}</td>
                <td>{r.percentOfBenefactor}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

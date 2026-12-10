import { requireAdminRole } from "@/lib/admin/guards";
import { buildVigenciaCategoriaReport, toCsv } from "@/lib/agent/reports";

export async function GET() {
  await requireAdminRole();
  const rows = await buildVigenciaCategoriaReport();
  const csv = toCsv(rows);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="vigencia-categoria-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}

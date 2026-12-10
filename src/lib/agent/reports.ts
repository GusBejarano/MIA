import { supabase } from "../mia/supabaseClient";

export type VigenciaCategoriaRow = {
  benefactorName: string;
  categoryText: string;
  count: number;
  percentOfBenefactor: number;
};

/**
 * Informe de vigencia por categoria del benefactor (DI-TECH-002 v2 seccion
 * 5/7) - agrupa benefits.category (texto crudo del benefactor, nunca
 * reescrito) por benefactor, para que el equipo vea de un vistazo cuales
 * tienen su propio texto mal estructurado (ej. USB Cali con "Convenios").
 */
export async function buildVigenciaCategoriaReport(): Promise<VigenciaCategoriaRow[]> {
  const { data: benefits } = await supabase
    .from("benefits")
    .select("category, source_program_id, programs(name)")
    .eq("status", "activo");

  const totalsByBenefactor = new Map<string, number>();
  const countsByKey = new Map<string, { benefactorName: string; categoryText: string; count: number }>();

  for (const row of benefits ?? []) {
    const program = Array.isArray(row.programs) ? row.programs[0] : row.programs;
    const benefactorName = (program as { name?: string } | null)?.name ?? "(sin benefactor)";
    const categoryText = (row.category as string)?.trim() || "(sin categoria)";
    const key = `${benefactorName}::${categoryText}`;

    totalsByBenefactor.set(benefactorName, (totalsByBenefactor.get(benefactorName) ?? 0) + 1);
    const existing = countsByKey.get(key);
    if (existing) existing.count += 1;
    else countsByKey.set(key, { benefactorName, categoryText, count: 1 });
  }

  return [...countsByKey.values()]
    .map((row) => ({
      ...row,
      percentOfBenefactor: Math.round((row.count / (totalsByBenefactor.get(row.benefactorName) ?? 1)) * 100),
    }))
    .sort((a, b) => a.benefactorName.localeCompare(b.benefactorName) || b.count - a.count);
}

export function toCsv(rows: VigenciaCategoriaRow[]): string {
  const header = "Benefactor,Categoria,Cantidad,% del benefactor\n";
  const body = rows
    .map((r) => `"${r.benefactorName}","${r.categoryText}",${r.count},${r.percentOfBenefactor}%`)
    .join("\n");
  return header + body;
}

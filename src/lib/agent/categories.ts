import { supabase } from "../mia/supabaseClient";

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

let otrosCategoryIdCache: string | null = null;

export async function otrosCategoryId(): Promise<string> {
  if (otrosCategoryIdCache) return otrosCategoryIdCache;
  const { data } = await supabase.from("mia_categories").select("id").eq("slug", "otros").single();
  otrosCategoryIdCache = data?.id as string;
  return otrosCategoryIdCache;
}

/**
 * Busca la equivalencia de categoria para ESTE benefactor (program_id + texto
 * normalizado, igual formato que category_list - ver DI-TECH-002 v2 seccion 2.5).
 * Devuelve null si no existe equivalencia (el llamador decide si eso cuenta como
 * confianza baja o si cae en "Otros").
 */
export async function findCategoryEquivalence(programId: string, categoryText: string | null): Promise<string | null> {
  if (!categoryText) return null;
  // category puede traer varias categorias separadas por coma - se usa la primera, igual que category_list[0].
  const firstToken = normalize(categoryText.split(",")[0] ?? categoryText);
  const { data } = await supabase
    .from("category_equivalences")
    .select("mia_category_id")
    .eq("program_id", programId)
    .eq("benefactor_category_text", firstToken)
    .maybeSingle();
  return (data?.mia_category_id as string) ?? null;
}

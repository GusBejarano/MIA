import { supabase } from "../mia/supabaseClient";

/** Normaliza igual que normalize_category_list/category_list: minusculas, sin tilde, recortado. */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function computeIdentityKey(merchantName: string, title: string): string {
  return `${normalize(merchantName)}::${normalize(title)}`;
}

export async function findMerchantByName(name: string): Promise<{ id: string } | null> {
  const { data } = await supabase
    .from("merchants")
    .select("id")
    .ilike("name", name.trim())
    .is("merged_into", null)
    .maybeSingle();
  return data ?? null;
}

export async function findExactIdentityMatch(
  programId: string,
  identityKey: string
): Promise<{ id: string } | null> {
  const { data } = await supabase
    .from("benefits")
    .select("id")
    .eq("source_program_id", programId)
    .eq("source_identity_key", identityKey)
    .maybeSingle();
  return data ?? null;
}

/** Coincidencia difusa (pg_trgm) contra beneficios activos del mismo comercio que ya lleven alguna ausencia. */
export async function findFuzzyAbsentMatch(
  merchantId: string,
  title: string
): Promise<{ id: string; similarity_score: number } | null> {
  const { data } = await supabase.rpc("find_absent_benefit_match", {
    p_merchant_id: merchantId,
    p_title: title,
    p_min_similarity: 0.5,
  });
  const row = Array.isArray(data) ? data[0] : null;
  return row ? { id: row.id, similarity_score: row.similarity_score } : null;
}

// Corrige una regresion del propio recompute-cambio-proposals.ts: su primera corrida uso
// una version de resolveField que todavia aplicaba "substring" a conditions, as; que
// colapso Sushi Green y Chacalacas a "confirmar" perdiendo el texto nuevo real (sedes,
// beneficiarios) que SI trae la fuente. Se corrigio fieldCompare.ts (substring solo para
// address/city) antes de tocar nada mas. Este script re-evalua esos 2 casos puntuales
// contra su dato ORIGINAL (nunca se borro - sigue en la fila "reemplazada" con la razon
// "Emparejado por comercio...") y repara la fila "confirmar" equivocada que el primer
// recompute dejo pendiente.
import { resolveField } from "../src/lib/agent/fieldCompare";
import { supabase } from "../src/lib/mia/supabaseClient";

const USB_CALI_PROGRAM_ID = "86a07289-2bd3-4ca2-8e1f-8f9ff8f52322";

type ProposalRow = {
  id: string;
  run_id: string;
  program_id: string;
  benefit_id: string;
  merchant_id: string | null;
  proposed_data: Record<string, unknown>;
  previous_data: Record<string, unknown> | null;
  source_snapshot_id: string;
  confidence: string;
};

async function main() {
  const { data: wrongRows, error } = await supabase
    .from("agent_proposals")
    .select("id, run_id, program_id, benefit_id, merchant_id, proposed_data, previous_data, source_snapshot_id, confidence")
    .eq("program_id", USB_CALI_PROGRAM_ID)
    .eq("proposal_type", "confirmar")
    .eq("status", "pendiente")
    .like("confidence_reason", "Recalculado desde una propuesta%");
  if (error) throw new Error(error.message);

  console.log(`${(wrongRows ?? []).length} propuestas "confirmar" del primer recompute a reevaluar.\n`);

  for (const wrong of (wrongRows ?? []) as ProposalRow[]) {
    const { data: originals, error: origError } = await supabase
      .from("agent_proposals")
      .select("id, run_id, program_id, benefit_id, merchant_id, proposed_data, previous_data, source_snapshot_id, confidence")
      .eq("benefit_id", wrong.benefit_id)
      .eq("status", "reemplazada")
      .like("confidence_reason", "Emparejado por comercio%")
      .order("created_at", { ascending: false })
      .limit(1);
    if (origError) throw new Error(origError.message);
    const original = (originals ?? [])[0] as ProposalRow | undefined;
    if (!original) {
      console.log(`[sin original] benefit_id=${wrong.benefit_id} - no se encontro la fila original, se deja como esta.`);
      continue;
    }

    const prev = original.previous_data ?? {};
    const data_ = original.proposed_data;

    const title = resolveField("title", prev.title, data_.title);
    const category = resolveField("category", prev.category, data_.category);
    const conditions = resolveField("conditions", prev.conditions, data_.conditions);
    const redemptionInstructions = resolveField("redemption_instructions", prev.redemption_instructions, data_.redemptionInstructions);
    const validUntil = resolveField("valid_until", prev.valid_until, data_.valid_until);
    const address = resolveField("address", prev.address, data_.address);
    const city = resolveField("city", prev.city, data_.city);

    const anyChanged = [title, category, conditions, redemptionInstructions, validUntil, address, city].some((r) => r.changed);
    const newType = anyChanged ? "cambio" : "confirmar";

    const newProposedData = {
      ...data_,
      title: title.value,
      category: category.value,
      conditions: conditions.value,
      redemptionInstructions: redemptionInstructions.value,
      valid_until: validUntil.value,
      address: address.value,
      city: city.value,
    };

    const changedFieldNames = [
      title.changed && "title",
      category.changed && "category",
      conditions.changed && "conditions",
      redemptionInstructions.changed && "redemptionInstructions",
      validUntil.changed && "valid_until",
      address.changed && "address",
      city.changed && "city",
    ].filter(Boolean);

    console.log(`[confirmar -> ${newType}] ${title.value} - campos con diferencia real: ${changedFieldNames.length > 0 ? changedFieldNames.join(", ") : "ninguno"}`);

    if (newType === "confirmar") {
      console.log("  (sigue confirmar tras reevaluar bien - no se toca)");
      continue;
    }

    const { error: replaceError } = await supabase.from("agent_proposals").update({ status: "reemplazada" }).eq("id", wrong.id);
    if (replaceError) throw new Error(`No se pudo reemplazar ${wrong.id}: ${replaceError.message}`);

    const { error: insertError } = await supabase.from("agent_proposals").insert({
      run_id: original.run_id,
      program_id: original.program_id,
      proposal_type: newType,
      benefit_id: original.benefit_id,
      merchant_id: original.merchant_id,
      proposed_data: newProposedData,
      previous_data: original.previous_data,
      confidence: original.confidence,
      confidence_reason:
        'Recalculado desde una propuesta "cambio" anterior. Correccion de una regresion del primer recalculo (substring aplicado de mas a conditions) - ver fieldCompare.ts.',
      source_snapshot_id: original.source_snapshot_id,
      status: "pendiente",
    });
    if (insertError) throw new Error(`No se pudo insertar la version corregida: ${insertError.message}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

// Recalcula las propuestas "cambio" pendientes de USB Cali con las reglas correctas de
// comparacion de campos (correccion de producto DI-TECH-S1.2, 2026-12-11, seccion 2):
// un valor propuesto vacio nunca reemplaza al existente, y las diferencias de solo
// formato (tildes, mayusculas, puntuacion, "Cali" vs "Cali, Colombia", abreviaturas de
// razon social) no cuentan como cambio real. No vuelve a llamar a la IA (los datos ya
// estan extraidos y guardados) - solo reevalua proposed_data/previous_data ya existentes.
// Nunca borra: la propuesta vieja pasa a "reemplazada" y se inserta una nueva con el
// tipo recalculado.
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
  const { data, error } = await supabase
    .from("agent_proposals")
    .select("id, run_id, program_id, benefit_id, merchant_id, proposed_data, previous_data, source_snapshot_id, confidence")
    .eq("program_id", USB_CALI_PROGRAM_ID)
    .eq("proposal_type", "cambio")
    .eq("status", "pendiente");
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as ProposalRow[];
  console.log(`${rows.length} propuestas "cambio" pendientes a recalcular.\n`);

  let movedToConfirmar = 0;
  let unchanged = 0;
  let stillCambioButCleaned = 0;

  for (const p of rows) {
    const prev = p.previous_data ?? {};
    const data_ = p.proposed_data;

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

    const dataUnchanged = JSON.stringify(newProposedData) === JSON.stringify(data_);
    if (newType === "cambio" && dataUnchanged) {
      unchanged += 1;
      console.log(`[sin cambios] ${title.value} - sigue "cambio" con las mismas diferencias reales.`);
      continue;
    }

    if (newType === "cambio") stillCambioButCleaned += 1;
    else movedToConfirmar += 1;

    const changedFieldNames = [
      title.changed && "title",
      category.changed && "category",
      conditions.changed && "conditions",
      redemptionInstructions.changed && "redemptionInstructions",
      validUntil.changed && "valid_until",
      address.changed && "address",
      city.changed && "city",
    ].filter(Boolean);

    console.log(
      `[cambio -> ${newType}] ${title.value} - campos con diferencia real: ${changedFieldNames.length > 0 ? changedFieldNames.join(", ") : "ninguno"}`
    );

    const { error: replaceError } = await supabase.from("agent_proposals").update({ status: "reemplazada" }).eq("id", p.id);
    if (replaceError) throw new Error(`No se pudo reemplazar ${p.id}: ${replaceError.message}`);

    const confidenceReasonSuffix =
      newType === "confirmar"
        ? " Recalculado con las reglas de comparacion de DI-TECH-S1.2 (2026-12-11): sin diferencias reales tras normalizar formato y descartar campos vacios."
        : " Recalculado con las reglas de comparacion de DI-TECH-S1.2 (2026-12-11): solo quedan diferencias reales de campo.";

    const { error: insertError } = await supabase.from("agent_proposals").insert({
      run_id: p.run_id,
      program_id: p.program_id,
      proposal_type: newType,
      benefit_id: p.benefit_id,
      merchant_id: p.merchant_id,
      proposed_data: newProposedData,
      previous_data: p.previous_data,
      confidence: p.confidence,
      confidence_reason: `Recalculado desde una propuesta "cambio" anterior.${confidenceReasonSuffix}`,
      source_snapshot_id: p.source_snapshot_id,
      status: "pendiente",
    });
    if (insertError) throw new Error(`No se pudo insertar la version recalculada para ${p.id}: ${insertError.message}`);
  }

  console.log(`\nResumen: ${movedToConfirmar} pasaron a "confirmar", ${stillCambioButCleaned} siguen "cambio" (con proposed_data limpio de falsos positivos), ${unchanged} sin cambios.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

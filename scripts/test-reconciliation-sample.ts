// Prueba de 10 beneficios de USB Cali (DI-TECH-002 v5, seccion 11.6 / correccion
// prompt seccion 7.1) - SOLO LECTURA, no crea snapshots ni propuestas. Extrae con el
// contrato corregido y corre el emparejamiento nuevo (comercio primero) contra el
// catalogo real de mia-dev, para validar antes de gastar en la reconciliacion completa.
import { extractBenefits } from "../src/lib/agent/claudeAgentClient";
import { loadCurrentGlobalManual } from "../src/lib/agent/globalManual";
import { loadBenefactorProfile } from "../src/lib/agent/profile";
import { resolveReconciliationMatch } from "../src/lib/agent/reconciliationMatch";
import { fetchPaginaPublica } from "../src/lib/agent/sourceFetch";

const USB_CALI_PROGRAM_ID = "86a07289-2bd3-4ca2-8e1f-8f9ff8f52322";

const SAMPLE_URLS = [
  "https://usbcali.edu.co/wp-content/uploads/2024/04/Chacalacas.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2024/04/Cilindro.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2024/04/Epoca.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2024/04/Sevillana.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2024/04/SushiGreen.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2025/04/VIDAA.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2026/03/SmartFit-Actualizado.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2024/04/ClinicaRayon.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2025/04/BENALCAZAR.pdf",
  "https://usbcali.edu.co/wp-content/uploads/2025/04/INCOLBALLET.pdf",
];

async function main() {
  const [globalManual, profile] = await Promise.all([
    loadCurrentGlobalManual(),
    loadBenefactorProfile(USB_CALI_PROGRAM_ID),
  ]);

  const claimedBenefitIds = new Set<string>();
  let totalCost = 0;
  const rows: {
    fuente: string;
    merchantName: string;
    title: string;
    matchedTitle: string | null;
    merchantMatch: string;
    grupo: string;
    razon: string;
  }[] = [];

  for (const url of SAMPLE_URLS) {
    const fetched = await fetchPaginaPublica(url, 15);
    if (!fetched.ok) {
      rows.push({ fuente: url, merchantName: "-", title: "-", matchedTitle: null, merchantMatch: "-", grupo: "ERROR", razon: fetched.error });
      continue;
    }

    const extraction = await extractBenefits({
      cleanedText: fetched.cleanedText,
      documentBytes: fetched.documentBytes,
      globalManual,
      profile,
    });
    totalCost += extraction.costUsd;

    if (extraction.benefits.length === 0) {
      rows.push({ fuente: url, merchantName: "-", title: "-", matchedTitle: null, merchantMatch: "-", grupo: "SIN EXTRAER", razon: "0 beneficios extraidos" });
      continue;
    }

    for (const extracted of extraction.benefits) {
      const { matched, merchant, costUsd, aiReason } = await resolveReconciliationMatch(extracted, claimedBenefitIds, USB_CALI_PROGRAM_ID);
      totalCost += costUsd;

      let grupo: string;
      let razon: string;
      if (!merchant) {
        grupo = "nuevo";
        razon = "Comercio no existe en el catalogo.";
      } else if (!matched) {
        grupo = "nuevo";
        razon = `Comercio "${merchant.name}" existe pero no le queda ningun beneficio disponible esta corrida.`;
      } else {
        claimedBenefitIds.add(matched.id);
        grupo = "confirmar/cambio (emparejado)";
        razon = `Comercio "${merchant.name}" (${merchant.exact ? "exacto" : "difuso"}), titulo existente "${matched.title}" (similitud ${matched.title_similarity.toFixed(2)}).${aiReason ? ` Haiku: ${aiReason}` : ""}`;
      }

      rows.push({
        fuente: url,
        merchantName: extracted.merchantName,
        title: extracted.title,
        matchedTitle: matched?.title ?? null,
        merchantMatch: merchant ? `${merchant.name} (${merchant.exact ? "exacto" : "difuso"})` : "sin comercio",
        grupo,
        razon,
      });
    }
  }

  console.log("\n=== Prueba de 10 beneficios de USB Cali (sin crear propuestas) ===\n");
  for (const r of rows) {
    console.log(`- Fuente: ${r.fuente}`);
    console.log(`  Hallazgo: merchantName="${r.merchantName}" title="${r.title}"`);
    console.log(`  Comercio resuelto: ${r.merchantMatch}`);
    console.log(`  Beneficio existente emparejado: ${r.matchedTitle ?? "(ninguno)"}`);
    console.log(`  Grupo: ${r.grupo}`);
    console.log(`  Razon: ${r.razon}\n`);
  }
  console.log(`Costo total de la prueba: USD ${totalCost.toFixed(4)}`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});

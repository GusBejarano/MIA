import { requireAdminRole } from "@/lib/admin/guards";
import { loadMiaCategories, loadMerchantsEnOtros, loadPendingProposals, loadPrograms, loadRuns, loadSources } from "./data";
import VigilantePanel from "./VigilantePanel";

export default async function VigilantePage() {
  await requireAdminRole();

  const [programs, sources, runs, proposals, categories, merchantsEnOtros] = await Promise.all([
    loadPrograms(),
    loadSources(),
    loadRuns(),
    loadPendingProposals(),
    loadMiaCategories(),
    loadMerchantsEnOtros(),
  ]);

  return (
    <div className="p-4">
      <h1 className="mb-4 text-lg font-bold">Agente vigilante</h1>
      <VigilantePanel
        programs={programs}
        sources={sources}
        runs={runs}
        proposals={proposals}
        categories={categories}
        merchantsEnOtros={merchantsEnOtros}
      />
    </div>
  );
}

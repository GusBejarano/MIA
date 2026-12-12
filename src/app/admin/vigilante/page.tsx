import { requireAdminRole } from "@/lib/admin/guards";
import {
  loadCurrentBenefitMessages,
  loadMiaCategories,
  loadMerchantsEnOtros,
  loadPendingProposals,
  loadPrograms,
  loadProposalPhotoMap,
  loadRuns,
  loadSiteMap,
  loadSources,
  loadUnreconciledBenefits,
  resolveSourceUrlForSnapshot,
} from "./data";
import type { SiteMap } from "@/lib/agent/types";
import VigilantePanel from "./VigilantePanel";

export default async function VigilantePage() {
  await requireAdminRole();

  const [programs, sources, runs, proposals, categories, merchantsEnOtros, unreconciledBenefits] = await Promise.all([
    loadPrograms(),
    loadSources(),
    loadRuns(),
    loadPendingProposals(),
    loadMiaCategories(),
    loadMerchantsEnOtros(),
    loadUnreconciledBenefits(),
  ]);

  const programIdsWithSeed = [...new Set(sources.filter((s) => s.explore).map((s) => s.program_id))];
  const siteMapEntries = await Promise.all(
    programIdsWithSeed.map(async (programId) => [programId, await loadSiteMap(programId)] as const)
  );
  const siteMaps: Record<string, SiteMap | null> = Object.fromEntries(siteMapEntries);

  const snapshotIds = [...new Set(proposals.map((p) => p.source_snapshot_id))];
  const sourceUrlEntries = await Promise.all(
    snapshotIds.map(async (snapshotId) => [snapshotId, await resolveSourceUrlForSnapshot(snapshotId)] as const)
  );
  const sourceUrlsBySnapshot: Record<string, string | null> = Object.fromEntries(sourceUrlEntries);
  const [photoByProposal, currentBenefitMessageByProposal] = await Promise.all([
    loadProposalPhotoMap(proposals),
    loadCurrentBenefitMessages(proposals),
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
        siteMaps={siteMaps}
        sourceUrlsBySnapshot={sourceUrlsBySnapshot}
        photoByProposal={photoByProposal}
        currentBenefitMessageByProposal={currentBenefitMessageByProposal}
        unreconciledBenefits={unreconciledBenefits}
      />
    </div>
  );
}

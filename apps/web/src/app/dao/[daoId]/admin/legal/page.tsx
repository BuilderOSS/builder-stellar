'use client';

import { LegalExport } from '@/components/admin/legal-export';
import { PageSection } from '@/components/page-section';
import { useDaoContext } from '@/contexts/dao-context';

export default function LegalExportPage() {
  const { daoConfig: config, daoId } = useDaoContext();
  return (
    <PageSection
      guide="guides/legal/export"
      title="Legal entity export"
      description="Collect what a provider such as MIDAO or DAObox needs to start forming a legal entity for your tribe."
    >
      <LegalExport config={config} daoId={daoId} />
    </PageSection>
  );
}

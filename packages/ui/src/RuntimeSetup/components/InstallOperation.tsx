import type { RuntimeSetupInfo } from '@pitchcrew/core';
import { AccordionSection } from '@pitchcrew/design-system/accordion';
import { InstallProgress } from './InstallProgress.tsx';
import type { RuntimeSetupRequest } from '../types.ts';

export const InstallOperation = ({
  operation,
  collapsed,
  request,
  working,
}: {
  operation: RuntimeSetupInfo['operation'];
  collapsed: boolean;
  request: RuntimeSetupRequest;
  working: boolean;
}) => {
  if (!operation) return null;
  const progress = <InstallProgress operation={operation} request={request} working={working} />;
  return collapsed ? (
    <AccordionSection heading="Previous installation attempt">{progress}</AccordionSection>
  ) : (
    progress
  );
};

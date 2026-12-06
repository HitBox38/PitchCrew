// Zod-free canonical hold reasons shared between server guards and Home's attention deduplication.
export const briefHoldReasons = Object.freeze({
  extractFirst: 'Extract or prepare this job’s application brief first.',
  inspectForm:
    'Inspect the application form and confirm its requirements, or explicitly choose to check the form yourself.',
  reviewFormInspection:
    'Review the latest form inspection in the application brief, then confirm the brief to use its findings.',
  confirmBrief: 'Review and confirm this job’s application brief before drafting.',
});

export const briefHoldReasonList: readonly string[] = Object.freeze(
  Object.values(briefHoldReasons),
);

export const verifySubmissionHoldReason = 'Verify the previous submission outcome first.';

export const profileUpdateHoldReason =
  'Finish the approved profile update on Profile before starting runs or editing notes.';

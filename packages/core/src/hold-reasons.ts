// Zod-free canonical hold reasons shared between server guards and Home's attention deduplication.
export const briefHoldReasons = Object.freeze({
  extractFirst: 'Extract or prepare this job’s application brief first.',
  inspectForm:
    'Inspect the application form and confirm its requirements, or explicitly choose to check the form yourself.',
  reviewFormInspection:
    'Review the latest form inspection in the application brief, then confirm the brief to use its findings.',
  confirmBrief: 'Review and confirm this job’s application brief before drafting.',
});

/** Why a packet can't be approved, exported or submitted: its formal review is missing or stale. */
export const packetReviewHoldReasons = Object.freeze({
  noPacket: 'There is no packet to review yet. Ask the Writer to draft one first.',
  noFormalReview:
    'This packet needs a fresh review: no formal Reviewer review of it is on record, and a status set to agreed in chat doesn’t count. Start a Reviewer review of the current packet (if the Reviewer’s runtime can’t isolate application work, choose another for it in Crew first), then try again.',
  staleReview:
    'This packet needs a fresh review: it or its confirmed brief changed after the last Reviewer review. Start a Reviewer review of the current packet, then try again.',
});

export const briefHoldReasonList: readonly string[] = Object.freeze(
  Object.values(briefHoldReasons),
);

export const verifySubmissionHoldReason = 'Verify the previous submission outcome first.';

export const profileUpdateHoldReason =
  'Finish the approved profile update on Profile before starting runs or editing notes.';

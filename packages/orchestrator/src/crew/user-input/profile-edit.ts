import type { UserInputRequest } from '@pitchcrew/core';

export const approveEdit = 'approve-profile-edit';

// Scheduling can wait for a quiet workspace. Only the gateway can authorize a write.
export const choseProfileEdit = (question: UserInputRequest) =>
  !!question.profileEditConfirmation &&
  question.status === 'answered' &&
  question.answer?.selected.length === 1 &&
  question.answer.selected[0] === approveEdit &&
  question.answer.text === '';

export const pendingProfileEdit = (question: UserInputRequest) =>
  choseProfileEdit(question) && !question.profileEditConfirmation?.consumed;

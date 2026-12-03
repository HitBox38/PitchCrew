/** IPC channels between main and the local startup page (no Electron import, so preloads stay small). */
export const bootChannels = {
  state: 'pitchcrew:boot:state',
  phase: 'pitchcrew:boot:phase',
} as const;

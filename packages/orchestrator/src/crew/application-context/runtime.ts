import type { Role, RuntimeInfo } from '@pitchcrew/core';

export const assertApplicationRuntime = (role: Role, runtimes: readonly RuntimeInfo[]) => {
  const runtime = runtimes.find((item) => item.id === role.runtime);
  if (!runtime?.applicationIsolation)
    throw new Error(
      runtime?.applicationIsolationProblem ??
        'This runtime does not support isolated application runs. Choose an isolated runtime in Crew or prepare a brief manually.',
    );
};

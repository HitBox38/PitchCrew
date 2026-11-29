import type { TestProject } from 'vitest/node';
import { buildUi } from './helpers/build-ui.ts';

export default async (project: TestProject) => {
  await buildUi();
  project.onTestsRerun(() => buildUi());
};

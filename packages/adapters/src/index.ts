import type { RuntimeAdapter, RuntimeId } from '@pitchcrew/core';
import { antigravityCli } from './antigravity-cli/index.ts';
import { claudeCode } from './claude-code/index.ts';
import { codex } from './codex/index.ts';
import { copilotCli } from './copilot-cli/index.ts';
import { demo } from './demo/index.ts';
import { goose } from './goose/index.ts';
import { hermes } from './hermes/index.ts';
import { grok } from './grok/index.ts';
import { kiroCli } from './kiro-cli/index.ts';
import { ohMyPi } from './oh-my-pi/index.ts';
import { opencode } from './opencode/index.ts';
import { pi } from './pi/index.ts';

export { discoverModels, suggestedModels } from './model-discovery.ts';
export { hasRuntimeRecommendation, recommendRuntime } from './recommendations/index.ts';
export * from './maintenance/index.ts';
export * from './runtime-auth/index.ts';
export {
  runtimeConnectionFields,
  validateRuntimeConnectionValue,
} from './process/runtime-connection-fields.ts';
export {
  withRuntimeConnection,
  runtimeConnectionEnvironment,
  runtimeConnectionDirectory,
  redactRuntimeConnectionSecrets,
} from './process/runtime-connection.ts';
export { skillInstructions } from './process/skill-instructions.ts';
export { restoreUsageLimit } from './process/usage-limit.ts';
export {
  withRuntimeExecutables,
  runtimeExecutable,
  runtimeCommand,
  type RuntimeExecutables,
} from './process/executable.ts';
export const adapters: Record<RuntimeId, RuntimeAdapter> = {
  demo,
  'claude-code': claudeCode,
  codex,
  'antigravity-cli': antigravityCli,
  opencode,
  'copilot-cli': copilotCli,
  goose,
  'kiro-cli': kiroCli,
  grok,
  pi,
  'oh-my-pi': ohMyPi,
  hermes,
};

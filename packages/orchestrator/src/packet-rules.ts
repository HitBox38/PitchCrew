import {
  defaultPacketRules,
  packetRuleIssues,
  packetRuleLimits,
  packetRulesSchema,
  type Packet,
  type PacketDocument,
  type PacketRuleIssue,
  type PacketRules,
  type PacketRulesState,
  type ProfileFile,
} from '@pitchcrew/core';
import type { PacketCheck } from '@pitchcrew/packet';
import { boundedPacketCheck } from './packet-rules/check.ts';
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const validatePacketRules = (input: unknown): PacketRulesValidation => {
  const size = Buffer.byteLength(JSON.stringify(input ?? null) ?? '');
  if (size > packetRuleLimits.fileBytes)
    return {
      valid: false,
      issues: [
        {
          path: [],
          message: `Rules files can be at most ${packetRuleLimits.fileBytes / 1024} KB.`,
        },
      ],
    };
  const parsed = packetRulesSchema.safeParse(input);
  return parsed.success
    ? { valid: true, rules: parsed.data, issues: [] }
    : { valid: false, issues: packetRuleIssues(parsed.error) };
};

export type PacketRulesValidation =
  | { valid: true; rules: PacketRules; issues: [] }
  | { valid: false; issues: PacketRuleIssue[] };

export class PacketRulesError extends Error {
  constructor(readonly issues: PacketRuleIssue[]) {
    super('Fix the packet rule problems before saving.');
  }
}

const rulesSignature = (state: PacketRulesState) =>
  JSON.stringify([state.rules, state.error], (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
        )
      : value,
  );

/**
 * User-owned house rules in packet-rules.json. A missing file means the built-in defaults.
 * An unreadable or invalid file fails closed: every check reports a blocking error.
 */
export class PacketRulesStore {
  readonly path: string;
  private cache?: { key: string; state: PacketRulesState };

  constructor(directory: string) {
    this.path = join(directory, 'packet-rules.json');
  }

  current = (): PacketRulesState => {
    let key: string;
    try {
      const stat = statSync(this.path);
      key = `${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
      if (stat.size > packetRuleLimits.fileBytes)
        return this.remember(
          key,
          `packet-rules.json is larger than ${packetRuleLimits.fileBytes / 1024} KB.`,
        );
    } catch (error) {
      this.cache = undefined;
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return { rules: defaultPacketRules, custom: false, error: null };
      return {
        rules: defaultPacketRules,
        custom: true,
        error: 'packet-rules.json could not be inspected.',
      };
    }
    // NTFS can report identical change times for consecutive same-size writes.
    // Check the bounded source before reusing parsed rules on Windows.
    const cached = this.cache?.key === key ? this.cache.state : undefined;
    if (cached && process.platform !== 'win32') return cached;
    let input: unknown;
    let source: string;
    try {
      source = readFileSync(this.path, 'utf8');
      if (cached?.source === source) return cached;
      input = JSON.parse(source);
    } catch {
      return this.remember(key, 'packet-rules.json is not valid JSON.');
    }
    const result = validatePacketRules(input);
    if (!result.valid)
      return this.remember(
        key,
        `packet-rules.json is invalid: ${result.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`)
          .join('; ')}`,
      );
    this.cache = { key, state: { rules: result.rules, custom: true, error: null, source } };
    return this.cache.state;
  };

  save = (input: unknown): PacketRulesState => {
    const result = validatePacketRules(input);
    if (!result.valid) throw new PacketRulesError(result.issues);
    return this.writeSource(`${JSON.stringify(result.rules, null, 2)}\n`);
  };

  saveSource = (source: unknown): PacketRulesState => {
    if (typeof source !== 'string' || Buffer.byteLength(source) > packetRuleLimits.fileBytes)
      throw new PacketRulesError([
        {
          path: [],
          message: `Rules must be JSON text of at most ${packetRuleLimits.fileBytes / 1024} KB.`,
        },
      ]);
    let input: unknown;
    try {
      input = JSON.parse(source);
    } catch {
      throw new PacketRulesError([{ path: [], message: 'This is not valid JSON.' }]);
    }
    const result = validatePacketRules(input);
    if (!result.valid) throw new PacketRulesError(result.issues);
    return this.writeSource(source);
  };

  private writeSource = (source: string): PacketRulesState => {
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, source, { mode: 0o600 });
    renameSync(temporary, this.path);
    this.cache = undefined;
    return this.current();
  };

  reset = (): PacketRulesState => {
    rmSync(this.path, { force: true });
    this.cache = undefined;
    return this.current();
  };

  /** Applies current rules. An invalid rules file adds a blocking error instead of being ignored. */
  check = async (
    packet: Packet,
    profile: ProfileFile[],
    documents?: readonly PacketDocument[],
  ): Promise<PacketCheck> => {
    const state = this.current();
    const signature = rulesSignature(state);
    const rules = documents
      ? {
          ...state.rules,
          rules: state.rules.rules
            .map((rule) => ({
              ...rule,
              documents: rule.documents.filter((document) => documents.includes(document)),
            }))
            .filter((rule) => rule.documents.length),
        }
      : state.rules;
    const result = await boundedPacketCheck(packet, profile, rules);
    const current = this.current();
    const changed = signature !== rulesSignature(current);
    if (!changed && !state.error) return result;
    const message = changed
      ? 'Packet rules changed while they were being checked. Check the packet again before continuing.'
      : `${state.error} Fix it in Settings before continuing.`;
    return {
      findings: [
        ...result.findings,
        { ruleId: 'packet-rules', severity: 'error', document: 'rules', message },
      ],
      errors: [...result.errors, message],
      warnings: result.warnings,
    };
  };

  private remember = (key: string, error: string): PacketRulesState => {
    this.cache = { key, state: { rules: defaultPacketRules, custom: true, error } };
    return this.cache.state;
  };
}

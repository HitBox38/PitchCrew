import type {
  ImportedProfileFile,
  ProfileFile,
  ProfileImportFile,
  ProfileSource,
  ProfileSourceInput,
  ProfileSourcePreview,
  ProfileMaintenanceProposal,
} from '@pitchcrew/core';
import type { ConnectorManager } from '@pitchcrew/mcp/connectors';
import { readProfile } from '@pitchcrew/packet';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { profileFilenameSchema } from '../profile-notes/helpers.ts';
import { readDriveSource } from './drive.ts';
import { readGithubSource } from './github.ts';
import { checkFiles, digest, localName, sourceId, sourceInput } from './helpers.ts';

const storedFile = z.object({
  key: z.string(),
  name: profileFilenameSchema(),
  path: z.string(),
  url: z.string(),
  revision: z.string(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
const storedSources = z.array(
  z.object({
    id: z.string(),
    input: sourceInput,
    label: z.string(),
    importedAt: z.string(),
    watching: z.boolean().optional(),
    missingFiles: z.array(z.string()).max(100).optional(),
    mode: z.literal('project').optional(),
    revision: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .optional(),
    files: z.array(storedFile),
  }),
);
interface Staged {
  preview: ProfileSourcePreview;
  before: Map<string, string | null>;
  sourcesDigest: string;
  commit?: string;
}
export class ProfileSourceManager {
  private previews = new Map<string, Staged>();
  private previewing = false;
  constructor(
    readonly directory: string,
    readonly connectors: ConnectorManager,
  ) {}
  private get manifest() {
    return join(this.directory, 'profile-sources.json');
  }
  list = async (): Promise<ProfileSource[]> => {
    try {
      return storedSources.parse(JSON.parse(await readFile(this.manifest, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  };
  private store = async (sources: ProfileSource[]) => {
    const temporary = `${this.manifest}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(sources, null, 2), { mode: 0o600 });
      await rename(temporary, this.manifest);
    } finally {
      await rm(temporary, { force: true });
    }
  };
  unlink = async (id: string) => {
    const sources = await this.list();
    if (!sources.some((source) => source.id === id)) throw new Error('Profile source not found.');
    await this.store(sources.filter((source) => source.id !== id));
  };
  /** After a confirmed GitHub commit; caller holds the serialized profile write. */
  recordWrite = async (id: string, name: string, file: ImportedProfileFile | null) => {
    const sources = await this.list();
    const source = sources.find((item) => item.id === id);
    if (!source || source.mode || source.input.provider !== 'github')
      throw new Error('The GitHub profile source is no longer connected.');
    const old = source.files.find((item) => item.name === name);
    await this.store(
      sources.map((item) =>
        item.id === id
          ? {
              ...item,
              importedAt: new Date().toISOString(),
              files: [
                ...item.files.filter((entry) => entry.name !== name),
                ...(file ? [file] : []),
              ],
              missingFiles: item.missingFiles?.filter((path) => path !== (file?.path ?? old?.path)),
            }
          : item,
      ),
    );
  };
  /** Keep imported records tracking a renamed note; returns an undo for a failed rename. */
  renameNote = async (from: string, to: string): Promise<() => Promise<void>> => {
    const sources = await this.list();
    if (sources.some((source) => source.files.some((file) => file.name === to)))
      throw new Error('An imported source still tracks this filename. Choose another name.');
    if (!sources.some((source) => source.files.some((file) => file.name === from)))
      return async () => {};
    await this.store(
      sources.map((source) => ({
        ...source,
        files: source.files.map((file) => (file.name === from ? { ...file, name: to } : file)),
      })),
    );
    return () => this.store(sources);
  };
  watchProject = async (value: unknown) => {
    const input = sourceInput.parse(value);
    if (input.provider !== 'github')
      throw new Error('Project watches currently support GitHub repositories.');
    const id = digest('project:' + JSON.stringify(input)).slice(0, 24);
    const sources = await this.list();
    if (sources.some((source) => source.id === id))
      throw new Error('This project is already watched.');
    if (sources.length >= 20) throw new Error('Keep at most 20 profile sources.');
    const [owner, repo] = input.repository.split('/');
    const result = await this.connectors.call(
      'github_get_revision',
      { owner, repo, ref: input.ref },
      AbortSignal.timeout(120000),
    );
    const revision = z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .parse(result.sha);
    const source: ProfileSource = {
      id,
      input,
      label: `${input.repository}/${input.path}`,
      importedAt: new Date().toISOString(),
      watching: true,
      mode: 'project',
      revision,
      files: [],
    };
    await this.store([...sources, source]);
    return this.list();
  };
  setWatching = async (id: string, watching: boolean) => {
    const sources = await this.list();
    if (!sources.some((source) => source.id === id)) throw new Error('Profile source not found.');
    await this.store(
      sources.map((source) => (source.id === id ? { ...source, watching } : source)),
    );
    return this.list();
  };
  preview = async (
    value: unknown,
    runSignal?: AbortSignal,
    allowEmpty = false,
  ): Promise<ProfileSourcePreview> => {
    const input = sourceInput.parse(value);
    const sources = await this.list();
    const id = sourceId(input);
    const staged = await this.stage(input, sources, id, { runSignal, allowEmpty });
    for (const [token, cached] of this.previews)
      if (Date.parse(cached.preview.expiresAt) <= Date.now()) this.previews.delete(token);
    if (this.previews.size >= 3) this.previews.delete(this.previews.keys().next().value!);
    this.previews.set(staged.preview.token, staged);
    return staged.preview;
  };

  prepareGithubSync = async (id?: string) => {
    const sources = await this.list();
    const imports = sources.flatMap(({ id, input, mode, label, files }) =>
      !mode && input.provider === 'github' ? [{ id, input, label, files }] : [],
    );
    if (!id && imports.length > 1) {
      const choices = imports.map(
        ({ id, input, label }) => `${label} [${input.ref ?? 'default branch'}] (${id})`,
      );
      throw new Error(
        `Multiple GitHub Profile imports. Pass a sourceId from: ${choices.join(', ')}.`,
      );
    }
    const source = id ? imports.find((entry) => entry.id === id) : imports[0];
    if (!source) throw new Error('Choose an existing GitHub Profile import in Profile > Sources.');

    const staged = await this.stage(source.input, sources, source.id, { allowEmpty: true });
    const { commit, preview } = staged;
    if (!commit) throw new Error('Could not resolve the repository revision.');
    const importedKeys = new Set(source.files.map((file) => file.key));
    const selected: ProfileImportFile[] = [];
    const conflicts: string[] = [];
    for (const file of preview.files) {
      const deletedLocally = file.status === 'new' && importedKeys.has(file.key);
      if (file.status === 'conflict' || deletedLocally) conflicts.push(file.path);
      else if (file.status === 'new' || file.status === 'changed') selected.push(file);
    }
    const { missing, skipped } = preview;
    const status =
      conflicts.length || missing.length || skipped.length
        ? 'needs_review'
        : selected.length
          ? 'synced'
          : 'up_to_date';
    return {
      result: {
        sourceId: source.id,
        commit,
        status,
        updated: selected.length,
        conflicts,
        missing,
        skipped,
      },
      apply: selected.length ? () => this.applyImport(staged, selected) : undefined,
    };
  };

  private stage = async (
    input: ProfileSourceInput,
    sources: ProfileSource[],
    id: string,
    { runSignal, allowEmpty }: { runSignal?: AbortSignal; allowEmpty: boolean },
  ): Promise<Staged> => {
    if (this.previewing) throw new Error('Wait for the current source preview to finish.');
    this.previewing = true;
    try {
      const previous = sources.find((source) => source.id === id);
      const timeout = AbortSignal.timeout(120000);
      const signal = runSignal ? AbortSignal.any([timeout, runSignal]) : timeout;
      const remote =
        input.provider === 'github'
          ? await readGithubSource(this.connectors, input, signal)
          : { ...(await readDriveSource(this.connectors, input, signal)), commit: undefined };
      const checked = checkFiles(
        remote.files,
        remote.skipped,
        !allowEmpty && !previous?.files.length,
      );
      const local = await readProfile(this.directory);
      const before = new Map<string, string | null>();
      const files = checked.files.map((file) => {
        const old = previous?.files.find((prior) => prior.key === file.key);
        const name = old?.name ?? localName(id, file.key, file.path);
        const existing = local.find((note) => note.name === name);
        const currentDigest = existing ? digest(existing.content) : null;
        const incomingDigest = digest(file.content);
        before.set(name, currentDigest);
        const status =
          currentDigest && currentDigest !== old?.digest && currentDigest !== incomingDigest
            ? ('conflict' as const)
            : !existing
              ? ('new' as const)
              : currentDigest === incomingDigest
                ? ('unchanged' as const)
                : ('changed' as const);
        return { ...file, name, before: existing?.content ?? null, digest: incomingDigest, status };
      });
      const missing = (previous?.files ?? [])
        .filter(
          (old) =>
            !files.some((file) => file.key === old.key) &&
            !checked.skipped.some((file) => file.key === old.key),
        )
        .map((old) => old.path);
      const source: ProfileSource = {
        id,
        input,
        label: remote.label,
        importedAt: new Date().toISOString(),
        watching: previous?.watching ?? false,
        missingFiles: missing,
        files: [],
      };
      const preview: ProfileSourcePreview = {
        token: randomUUID(),
        source,
        files,
        missing,
        skipped: checked.skipped,
        expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
      };
      return {
        preview,
        before,
        sourcesDigest: digest(JSON.stringify(sources)),
        commit: remote.commit,
      };
    } finally {
      this.previewing = false;
    }
  };
  import = async (value: unknown): Promise<ProfileFile[]> => {
    const { token, names } = z
      .object({ token: z.uuid(), names: z.array(z.string()).min(1).max(100) })
      .strict()
      .parse(value);
    const staged = this.previews.get(token);
    if (!staged || Date.parse(staged.preview.expiresAt) <= Date.now())
      throw new Error('This preview expired. Load the source again.');
    const selected = staged.preview.files.filter((file) => names.includes(file.name));
    if (selected.length !== new Set(names).size)
      throw new Error('Select only files from this preview.');
    await this.applyImport(staged, selected);
    this.previews.delete(token);
    return readProfile(this.directory);
  };

  private applyImport = async (staged: Staged, selected: ProfileImportFile[]) => {
    const sources = await this.list();
    if (digest(JSON.stringify(sources)) !== staged.sourcesDigest)
      throw new Error('Profile sources changed. Load a fresh preview.');
    const local = await readProfile(this.directory);
    for (const file of selected) {
      const existing = local.find((note) => note.name === file.name);
      if ((existing ? digest(existing.content) : null) !== staged.before.get(file.name))
        throw new Error(
          'A profile note changed after preview. Load the source again before replacing it.',
        );
    }
    const previous = sources.find((source) => source.id === staged.preview.source.id);
    const records: ImportedProfileFile[] = [...(previous?.files ?? [])];
    for (const file of selected) {
      const { content: _content, before: _before, status: _status, ...record } = file;
      const index = records.findIndex((prior) => prior.name === file.name);
      if (index < 0) records.push(record);
      else records[index] = record;
    }
    const source = {
      ...staged.preview.source,
      importedAt: new Date().toISOString(),
      files: records,
    };
    const updated = [...sources.filter((prior) => prior.id !== source.id), source];
    if (updated.length > 20)
      throw new Error('Keep at most 20 profile sources. Remove an old connection first.');
    // Each note replacement is atomic; restore prior copies if committing the batch fails.
    const changed: typeof selected = [];
    try {
      for (const file of selected) {
        changed.push(file);
        await this.writeNote(file.name, file.content);
      }
      await this.store(updated);
    } catch (error) {
      for (const file of changed) {
        const original = local.find((note) => note.name === file.name);
        if (original) await this.writeNote(file.name, original.content);
        else await rm(join(this.directory, 'profile', file.name), { force: true });
      }
      throw error;
    }
  };
  commitMaintenance = async (
    proposal: ProfileMaintenanceProposal,
    names: string[],
    recovering: boolean,
    validateOnly = false,
  ) => {
    const sources = await this.list();
    const selected = proposal.documents.filter((file) => names.includes(file.name));
    if (selected.length !== new Set(names).size) throw new Error('Select only proposed files.');
    const prior = proposal.baseSources.find((source) => source.id === proposal.source.id)!;
    const records = [...prior.files];
    for (const file of selected) {
      const { content: _content, before: _before, status: _status, ...record } = file;
      const index = records.findIndex((item) => item.key === record.key);
      if (index < 0) records.push(record);
      else records[index] = record;
    }
    const updated = proposal.baseSources.map((source) =>
      source.id === prior.id
        ? {
            ...proposal.source,
            watching: true,
            files: records,
            importedAt: proposal.createdAt,
            ...(proposal.observation ? { revision: proposal.observation.current } : {}),
          }
        : source,
    );
    const manifestMatches = isDeepStrictEqual(sources, proposal.baseSources);
    const committedManifest = isDeepStrictEqual(sources, updated);
    if (!manifestMatches && !(recovering && committedManifest))
      throw new Error('Profile sources changed. Detect changes again before approving.');
    const local = await readProfile(this.directory);
    const expected = new Map(proposal.baseProfile.map((file) => [file.name, file.digest]));
    for (const note of local) {
      const incoming = selected.find((file) => file.name === note.name);
      if (
        digest(note.content) !== expected.get(note.name) &&
        !(recovering && incoming && digest(note.content) === incoming.digest)
      )
        throw new Error('Profile notes changed. Detect changes again before approving.');
      expected.delete(note.name);
    }
    if (expected.size)
      throw new Error('Profile notes were removed. Detect changes again before approving.');
    if (validateOnly) return;
    const changed: typeof selected = [];
    try {
      for (const file of selected) {
        changed.push(file);
        await this.writeNote(file.name, file.content);
      }
      await this.store(updated);
    } catch (error) {
      for (const file of changed) {
        const old = local.find((note) => note.name === file.name);
        if (old) await this.writeNote(file.name, old.content);
        else await rm(join(this.directory, 'profile', file.name), { force: true });
      }
      throw error;
    }
  };
  private writeNote = async (name: string, content: string) => {
    const target = join(this.directory, 'profile', name);
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, content, 'utf8');
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true });
    }
  };
}

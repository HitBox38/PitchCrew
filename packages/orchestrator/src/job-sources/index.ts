import {
  discoveryKeys,
  isKnownPosting,
  recordDiscoveredLeads,
  type Board,
  type DiscoveredPosting,
} from '@pitchcrew/board';
import {
  jobScanInput,
  jobSourceFields,
  jobSourceInput,
  refineJobSource,
  maxJobSources,
  maxNewLeadsPerScan,
  maxJobLinkLength,
  publicText,
  recognizeJobLink,
  type JobLinkImportResult,
  type BrowserSnapshot,
  type JobLookupResult,
  type JobPosting,
  type JobScanSummary,
  type JobSource,
  type JobSourcePreview,
  type JobSourceScanResult,
} from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { fetchBoard, JobSourceHttpError, ProviderRateLimiter, type FetchLike } from './fetch.ts';
import { matchesFilters } from './filters.ts';
import { lookupPublicJobLink } from './lookup-public.ts';
import { importJobLink } from './import-link.ts';
import { readPublicJobPage, type ReadJobPage } from './public-page.ts';
import { recognizePublicJobLink } from '@pitchcrew/core/public-job-links';
import { htmlToText } from './html.ts';
import {
  parsePostings,
  providerStatusMessages,
  redactToken,
  sourceEndpoint,
  truncatedResponse,
} from './providers.ts';

const scanDeadlineMs = 180_000;
// Files saved before Comeet and Workable have no token and still parse unchanged.
const storedSources = z.array(
  jobSourceFields
    .extend({
      id: z.uuid(),
      createdAt: z.string(),
      updatedAt: z.string(),
      lastScan: z
        .object({
          at: z.string(),
          status: z.enum(['ok', 'failed']),
          error: z.string().max(500).optional(),
          fetched: z.number().int().min(0),
          new: z.number().int().min(0),
          duplicate: z.number().int().min(0),
          filtered: z.number().int().min(0),
        })
        .optional(),
    })
    .superRefine(refineJobSource),
);
interface Fetched {
  source: JobSource;
  postings: JobPosting[];
  error?: string;
  skipped?: boolean;
}

/**
 * User-configured public job boards, saved in job-sources.json outside the event log. Agents can
 * trigger scans, import public posting links or refresh an existing card; every source change goes through
 * user HTTP routes.
 */
export class JobSourceManager {
  private queue: Promise<unknown> = Promise.resolve();
  private scanning = false;
  private readonly lifetime = new AbortController();
  readonly limiter = new ProviderRateLimiter();
  constructor(
    readonly directory: string,
    readonly board: Board,
  ) {}
  /** The only network entry point; tests replace it with recorded fixtures. */
  fetch: FetchLike = (url, init) => fetch(url, init);
  readPage: ReadJobPage = readPublicJobPage;
  private get path() {
    return join(this.directory, 'job-sources.json');
  }
  list = async (): Promise<JobSource[]> => {
    try {
      return storedSources.parse(JSON.parse(await readFile(this.path, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  };
  private mutate = <T>(change: (sources: JobSource[]) => { sources: JobSource[]; result: T }) => {
    const next = this.queue.then(async () => {
      const { sources, result } = change(await this.list());
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(sources, null, 2), { mode: 0o600 });
        await rename(temporary, this.path);
      } finally {
        await rm(temporary, { force: true });
      }
      return result;
    });
    this.queue = next.catch(() => {});
    return next;
  };
  private assertUnique = (
    sources: JobSource[],
    candidate: Pick<JobSource, 'provider' | 'slug'>,
    id?: string,
  ) => {
    if (
      sources.some(
        (source) =>
          source.id !== id &&
          source.provider === candidate.provider &&
          source.slug.toLowerCase() === candidate.slug.toLowerCase(),
      )
    )
      throw new Error('This job board is already a source.');
  };
  add = (value: unknown): Promise<JobSource> => {
    const input = jobSourceInput.parse(value);
    return this.mutate((sources) => {
      if (sources.length >= maxJobSources)
        throw new Error(`Keep at most ${maxJobSources} job sources.`);
      this.assertUnique(sources, input);
      const now = new Date().toISOString();
      const source: JobSource = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
      return { sources: [...sources, source], result: source };
    });
  };
  update = (id: string, value: unknown): Promise<JobSource> => {
    const input = jobSourceInput.parse(value);
    return this.mutate((sources) => {
      const current = sources.find((source) => source.id === id);
      if (!current) throw new Error('Job source not found.');
      this.assertUnique(sources, input, id);
      // A different board starts without the previous board's scan status.
      const moved =
        current.provider !== input.provider ||
        current.slug !== input.slug ||
        current.token !== input.token;
      const source: JobSource = {
        ...input,
        id,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
        ...(current.lastScan && !moved ? { lastScan: current.lastScan } : {}),
      };
      return { sources: sources.map((item) => (item.id === id ? source : item)), result: source };
    });
  };
  remove = (id: string): Promise<void> => {
    return this.mutate((sources) => {
      if (!sources.some((source) => source.id === id)) throw new Error('Job source not found.');
      return { sources: sources.filter((source) => source.id !== id), result: undefined };
    });
  };
  private read = async (
    source: Pick<JobSource, 'provider' | 'slug' | 'token'>,
    signal: AbortSignal,
  ) => {
    let body: unknown;
    try {
      const url = sourceEndpoint(source.provider, source.slug, source.token);
      const statusMessages = providerStatusMessages[source.provider];
      body = await this.limiter.schedule(
        source.provider,
        () => fetchBoard(this.fetch, url, { signal, statusMessages }),
        signal,
      );
    } catch (error) {
      // Scan errors reach the UI, saved scan status and agents; never echo the careers token.
      if (!(error instanceof Error)) throw error;
      throw new Error(redactToken(error.message, source.token));
    }
    return {
      postings: parsePostings(source.provider, source.slug, body, source.token),
      truncated: truncatedResponse(source.provider, body),
    };
  };
  /** Show what a source would match without creating cards or saving anything. */
  preview = async (value: unknown, signal?: AbortSignal): Promise<JobSourcePreview> => {
    const input = jobSourceInput.parse(value);
    const combined = AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]);
    const { postings, truncated } = await this.read(input, combined);
    const matching = postings.filter((posting) => matchesFilters(posting, input.filters));
    const keys = discoveryKeys(this.board);
    const source = { id: 'preview', name: input.name, provider: input.provider, slug: input.slug };
    const known = matching.map((posting) => isKnownPosting(keys, { source, posting }));
    return {
      fetched: postings.length,
      matching: matching.length,
      filtered: postings.length - matching.length,
      duplicate: known.filter(Boolean).length,
      truncated,
      postings: matching.slice(0, 25).map((posting, index) => ({
        jobId: posting.jobId,
        title: posting.title,
        location: posting.location,
        remote: posting.remote,
        url: posting.url,
        onBoard: known[index]!,
      })),
    };
  };
  /** Read one posting from a pasted link for the user-only Add job form. Creates nothing. */
  lookup = (value: unknown, signal?: AbortSignal): Promise<JobLookupResult> => {
    return lookupPublicJobLink(value, {
      fetch: (url, init) => this.fetch(url, init),
      limiter: this.limiter,
      board: this.board,
      sources: () => this.list(),
      readPage: (url, signal) => this.readPage(url, signal),
      signal: AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]),
    });
  };
  /** Read saved posting evidence without using an agent's browser or saved provider credentials. */
  checkPosting = async (value: string, signal: AbortSignal) => {
    const couldNotVerify = (reason: string) => ({ status: 'could_not_verify', reason }) as const;
    const removed = (source: 'provider' | 'saved_link', reason: string) =>
      ({ status: 'removed', source, reason }) as const;
    const evidence = (value: string) => {
      const text = publicText(value).slice(0, 2400);
      if (text) return { status: 'evidence', text } as const;
    };
    if (!value) return couldNotVerify('No saved posting URL.');
    const url = URL.parse(value);
    if (
      !url ||
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      value.length > maxJobLinkLength
    )
      return couldNotVerify('The saved URL is not a public job link.');
    const recognized = recognizeJobLink(value);
    if (recognized.recognized && recognized.link.token)
      return couldNotVerify('The posting link requires a token.');
    const deadline = AbortSignal.timeout(15_000);
    const request = AbortSignal.any([signal, this.lifetime.signal, deadline]);
    const officialEvidence = async (target: string) => {
      const link = recognizeJobLink(target);
      if (
        (link.recognized && link.link.token) ||
        (!link.recognized && recognizePublicJobLink(target)?.kind !== 'smartrecruiters')
      )
        return;
      const official = await lookupPublicJobLink(
        { url: target },
        {
          fetch: (url, init) => this.fetch(url, init),
          limiter: this.limiter,
          board: this.board,
          sources: async () => [],
          readPage: (url, signal) => this.readPage(url, signal),
          signal: AbortSignal.any([request, AbortSignal.timeout(5_000)]),
          includePostingStatus: true,
        },
      );
      if (official.status === 'found') {
        const { title, company, description } = official.prefill;
        return evidence(`${title} at ${company}\n${description}`);
      }
      if (official.status === 'failed' && official.postingMissing)
        return removed('provider', official.reason);
    };
    try {
      const official = await officialEvidence(value);
      if (official) return official;
      const page = await this.limiter.schedule(
        `public-page:${url.hostname.replace(/\.$/, '')}`,
        () => this.readPage(value, request),
        request,
      );
      return (
        evidence(htmlToText(page.html)) ??
        (page.url !== value ? await officialEvidence(page.url) : undefined) ??
        couldNotVerify('The public page did not contain readable text.')
      );
    } catch (error) {
      signal.throwIfAborted();
      if (deadline.aborted || (error instanceof Error && error.name === 'TimeoutError'))
        return couldNotVerify('The posting check timed out.');
      if (error instanceof JobSourceHttpError)
        return error.status === 404 || error.status === 410
          ? removed('saved_link', error.message)
          : couldNotVerify(error.message);
      return couldNotVerify('Could not read the public posting.');
    }
  };
  /** Add or refresh one linked job without changing saved sources or applying scan filters. */
  importLink = (options: {
    input: unknown;
    actor: string;
    signal: AbortSignal;
    authorize: () => void;
    runId: string;
    readBrowser?: () => Promise<BrowserSnapshot>;
  }): Promise<JobLinkImportResult> => {
    return importJobLink(options.input, {
      fetch: (url, init) => this.fetch(url, init),
      limiter: this.limiter,
      board: this.board,
      sources: () => this.list(),
      actor: options.actor,
      runId: options.runId,
      readBrowser: options.readBrowser,
      readPage: (url, signal) => this.readPage(url, signal),
      authorize: options.authorize,
      signal: AbortSignal.any([this.lifetime.signal, options.signal]),
    });
  };
  /**
   * Scan saved, enabled sources and add new matching postings as leads. `recentMs` skips sources
   * scanned successfully within that window so scheduled agent scans cannot hammer public APIs.
   */
  scan = async (options: {
    actor: string;
    input?: unknown;
    signal?: AbortSignal;
    recentMs?: number;
    authorize?: () => void;
  }): Promise<JobScanSummary> => {
    const { sourceIds } = jobScanInput.parse(options.input ?? {});
    if (this.scanning) throw new Error('A job source scan is already running.');
    this.scanning = true;
    try {
      const all = await this.list();
      for (const id of sourceIds ?? [])
        if (!all.some((source) => source.id === id)) throw new Error('Job source not found.');
      const selected = all.filter((source) => !sourceIds || sourceIds.includes(source.id));
      const deadline = AbortSignal.timeout(scanDeadlineMs);
      const signal = AbortSignal.any([
        this.lifetime.signal,
        deadline,
        ...(options.signal ? [options.signal] : []),
      ]);
      const now = Date.now();
      const fetched = await Promise.all(
        selected.map(async (source): Promise<Fetched> => {
          if (!source.enabled) return { source, postings: [], skipped: true, error: 'Paused.' };
          if (
            options.recentMs &&
            source.lastScan?.status === 'ok' &&
            now - Date.parse(source.lastScan.at) < options.recentMs
          )
            return { source, postings: [], skipped: true, error: 'Scanned recently.' };
          try {
            return { source, postings: (await this.read(source, signal)).postings };
          } catch (error) {
            const message =
              deadline.aborted && !options.signal?.aborted
                ? 'The scan time limit was reached.'
                : error instanceof Error
                  ? error.message
                  : 'Could not read the job board.';
            return { source, postings: [], error: message.slice(0, 500) };
          }
        }),
      );
      if (options.signal?.aborted || this.lifetime.signal.aborted)
        throw new Error('The scan was cancelled.');
      return await this.mutate((sources) => {
        options.authorize?.();
        if (options.signal?.aborted || this.lifetime.signal.aborted)
          throw new Error('The scan was cancelled.');
        const passing: DiscoveredPosting[] = [];
        const results = new Map<string, JobSourceScanResult>();
        for (const item of fetched) {
          const { source } = item;
          const current = sources.find((value) => value.id === source.id);
          const changed =
            !current ||
            JSON.stringify([
              current.provider,
              current.slug,
              current.token,
              current.name,
              current.enabled,
              current.filters,
            ]) !==
              JSON.stringify([
                source.provider,
                source.slug,
                source.token,
                source.name,
                source.enabled,
                source.filters,
              ]);
          const { postings, error, skipped } = changed
            ? {
                postings: [],
                error: 'The source changed during the scan. Scan it again.',
                skipped: true,
              }
            : item;
          const matches = postings.filter((posting) => matchesFilters(posting, source.filters));
          results.set(source.id, {
            sourceId: source.id,
            name: source.name,
            provider: source.provider,
            status: skipped ? 'skipped' : error ? 'failed' : 'ok',
            ...(error ? { error } : {}),
            fetched: postings.length,
            new: 0,
            duplicate: 0,
            filtered: postings.length - matches.length,
            deferred: 0,
          });
          passing.push(...matches.map((posting) => ({ source, posting })));
        }
        const recorded = recordDiscoveredLeads(
          this.board,
          passing,
          options.actor,
          maxNewLeadsPerScan,
        );
        for (const { item } of recorded.created) results.get(item.source.id)!.new += 1;
        for (const item of recorded.duplicate) results.get(item.source.id)!.duplicate += 1;
        for (const item of recorded.deferred) results.get(item.source.id)!.deferred += 1;
        for (const item of recorded.invalid) results.get(item.source.id)!.filtered += 1;
        const scannedAt = new Date().toISOString();
        const updatedSources = sources.map((source) => {
          const result = results.get(source.id);
          if (!result || result.status === 'skipped') return source;
          return {
            ...source,
            lastScan: {
              at: scannedAt,
              status: result.status === 'ok' ? ('ok' as const) : ('failed' as const),
              ...(result.error ? { error: result.error } : {}),
              fetched: result.fetched,
              new: result.new,
              duplicate: result.duplicate,
              filtered: result.filtered,
            },
          };
        });
        const list = [...results.values()];
        const total = (key: 'new' | 'duplicate' | 'filtered' | 'deferred') =>
          list.reduce((sum, item) => sum + item[key], 0);
        return {
          sources: updatedSources,
          result: {
            scannedAt,
            new: total('new'),
            duplicate: total('duplicate'),
            filtered: total('filtered'),
            deferred: total('deferred'),
            failedSources: list.filter((item) => item.status === 'failed').length,
            sources: list,
            newLeads: recorded.created.map(({ card, item }) => ({
              id: card.id,
              company: card.company,
              title: card.title,
              location: card.location,
              url: card.url,
              sourceId: item.source.id,
              excerpt: card.description.slice(0, 1500),
            })),
          },
        };
      });
    } finally {
      this.scanning = false;
    }
  };
  close = () => {
    this.lifetime.abort();
  };
}

/**
 * The spike's loopback release server: a fake GitHub "latest release" API and the
 * `download/build-<sha>/` feed. `releases/server.json` picks the latest release and its faults on
 * every request, so the driver switches scenarios by rewriting that file.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { basename, join } from 'node:path';
import { feedPort, spikeRoot } from './lib.ts';

interface Release {
  commit: string;
  version: string;
}
interface ServerConfig {
  latest: string | null;
  /** Flip one byte of the runtime archive. */
  tamper?: boolean;
  /** Answer 404 for the runtime manifest. */
  omitManifest?: boolean;
  /** Report a different Electron in the manifest's shell. */
  otherShell?: boolean;
}

const releases = join(spikeRoot, 'releases');
const config = () =>
  JSON.parse(readFileSync(join(releases, 'server.json'), 'utf8')) as ServerConfig;
const release = (name: string) =>
  JSON.parse(readFileSync(join(releases, name, 'release.json'), 'utf8')) as Release;

const send = (
  response: ServerResponse,
  status: number,
  body: Buffer | string,
  type = 'application/octet-stream',
) => {
  response.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) });
  response.end(body);
};

createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${feedPort}`);
  const settings = config();
  console.log(JSON.stringify({ at: Date.now(), path: url.pathname, latest: settings.latest }));
  if (url.pathname === '/api/releases/latest') {
    if (!settings.latest) return send(response, 404, '{}', 'application/json');
    const { commit, version } = release(settings.latest);
    return send(
      response,
      200,
      JSON.stringify({
        tag_name: `build-${commit}`,
        draft: false,
        prerelease: false,
        name: `Pitchcrew ${version}`,
        body: '',
      }),
      'application/json',
    );
  }
  const match = url.pathname.match(/^\/download\/build-([a-f0-9]{40})\/([\w.-]+)$/);
  if (!match || !settings.latest) return send(response, 404, 'not found');
  const { commit } = release(settings.latest);
  const file = join(releases, settings.latest, basename(match[2]));
  if (match[1] !== commit || !existsSync(file)) return send(response, 404, 'not found');
  if (file.endsWith('-runtime.json')) {
    if (settings.omitManifest) return send(response, 404, 'not found');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    if (settings.otherShell) manifest.shell.electron = '0.0.0-spike';
    return send(response, 200, JSON.stringify(manifest), 'application/json');
  }
  const bytes = readFileSync(file);
  if (file.endsWith('.tar.gz') && settings.tamper) bytes[Math.floor(bytes.length / 2)] ^= 0xff;
  return send(response, 200, bytes);
}).listen(feedPort, '127.0.0.1', () => console.log(`Spike release server on ${feedPort}.`));

import type { IncomingHttpHeaders } from 'node:http';

/**
 * Host and cross-site checks shared by the early boot listener and the Fastify session hook, so
 * both answer only same-origin loopback requests.
 */
export const loopbackRequestProblem = (headers: IncomingHttpHeaders, port: number) => {
  if (headers.host !== `127.0.0.1:${port}`) return 'Use the loopback address printed by Pitchcrew.';
  if (
    (headers.origin && headers.origin !== `http://127.0.0.1:${port}`) ||
    headers['sec-fetch-site'] === 'cross-site'
  )
    return 'Cross-origin access is not allowed.';
  return null;
};

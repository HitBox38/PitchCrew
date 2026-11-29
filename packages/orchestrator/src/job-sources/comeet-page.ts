import { comeetCompanyUidPattern, comeetTokenPattern, recognizeJobLink } from '@pitchcrew/core';
import { parse, type DefaultTreeAdapterMap } from 'parse5';

/** Read public JSON configuration, never execute careers-page JavaScript. */
export const comeetPageLink = (html: string, url: string): string | null => {
  const recognized = recognizeJobLink(url);
  const expected =
    recognized.recognized && recognized.link.provider === 'comeet' ? recognized.link : null;
  const position = new URL(url).pathname.split('/').filter(Boolean).at(-1)?.split('-');
  if (
    !expected &&
    (!position || position.length > 2 || !position.every((id) => comeetCompanyUidPattern.test(id)))
  )
    return null;
  const jobId = expected?.jobId ?? position?.[0];
  if (!jobId || !comeetCompanyUidPattern.test(jobId)) return null;
  const pending: DefaultTreeAdapterMap['node'][] = [parse(html)];
  const links = new Set<string>();
  while (pending.length) {
    const node = pending.pop()!;
    if ('childNodes' in node) pending.push(...node.childNodes);
    if (!('tagName' in node) || node.tagName !== 'script') continue;
    const script = node.childNodes.map((child) => ('value' in child ? child.value : '')).join('');
    // Comeet's hosted pages and its WordPress widget publish one JSON object per line.
    for (const match of script.matchAll(
      /\b(?:COMPANY_DATA\s*=|COMEET\.init\s*\()\s*(\{[^\r\n]*\})/g,
    )) {
      try {
        const config = JSON.parse(match[1]!) as Record<string, unknown>;
        const uid = config.company_uid ?? config['company-uid'];
        const token = config.token;
        if (
          typeof uid !== 'string' ||
          !comeetCompanyUidPattern.test(uid) ||
          typeof token !== 'string' ||
          !comeetTokenPattern.test(token) ||
          (expected && uid.toLowerCase() !== expected.board.toLowerCase())
        )
          continue;
        links.add(`https://www.comeet.co/jobs/${uid}/${jobId}?token=${encodeURIComponent(token)}`);
      } catch {
        /* Non-JSON configuration needs manual posting text. */
      }
    }
  }
  return links.size === 1 ? [...links][0]! : null;
};

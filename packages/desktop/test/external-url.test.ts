import { expect, it } from 'vitest';
import { externalUrlBlockReason, isAllowedExternalUrl } from '../src/external-url.ts';

it('resolves relative renderer links without allowing relative native shell targets', () => {
  expect(externalUrlBlockReason('/chat/scout', 'http://127.0.0.1:4417/')).toBeNull();
  expect(externalUrlBlockReason('#main', 'http://127.0.0.1:4417/')).toBeNull();
  expect(externalUrlBlockReason('/chat/scout')).toBe('invalid-url');
  expect(externalUrlBlockReason('file:///etc/passwd', 'http://127.0.0.1:4417/')).toBe(
    'unsupported-protocol',
  );
});

it.each([
  'not a URL',
  'https://user:password@example.com/',
  'http://user@example.com/',
  'javascript:alert(1)',
])('rejects unsafe or invalid external URLs: %s', (url) => {
  expect(isAllowedExternalUrl(url)).toBe(false);
});

import { describe, expect, it } from 'vitest';
import {
  activityLimits,
  activityLine,
  nativeFailureReason,
  preGatewayFailure,
  redactCredentials,
  redactValues,
} from '../src/tool-activity.ts';

// Credential-shaped fixtures are assembled at runtime so no token-like literal sits in the source.
const fake = (prefix: string, length: number) => prefix + 'Fx0'.repeat(length).slice(0, length);

describe('activity text', () => {
  it('drops bidirectional overrides so a name cannot display reordered', () => {
    expect(activityLine('invoice\u202Efdp.exe', 200)).toBe('invoicefdp.exe');
    expect(activityLine('a\u2066b\u2069c', 200)).toBe('abc');
  });

  it('stays fast on long unbroken text, still redacting what it shows', () => {
    // Long unbroken runs once made credential shapes rescan from every word: seconds each.
    for (const unit of ['x-', 'eyJ-', 'a.', 'senior-software-engineer-']) {
      const text = unit.repeat(Math.ceil((256 * 1024) / unit.length));
      const started = performance.now();
      const line = activityLine(text, activityLimits.error)!;
      expect(performance.now() - started).toBeLessThan(250);
      // The redaction window cut this one word, so none of it is shown.
      expect(line).toBe('…');
    }
    // A credential in view is redacted however long the text, and a private key cut off by the
    // redaction window still is to its end.
    const token = fake('sk-', 24);
    expect(activityLine(`key ${token} ${'x-'.repeat(128 * 1024)}`, 200)).toBe('key [redacted] …');
    // A key that shrinks to a few words pulls text from the window's edge into view: a credential
    // the window cut never shows even its start.
    // 4,795 characters: the token starts five characters before the 4,800-character window ends.
    const pem = `-----BEGIN RSA PRIVATE KEY----- ${'QUJD'.repeat(1183)} -----END RSA PRIVATE KEY----- `;
    expect(activityLine(`${pem}${fake('sk-', 40)}`, activityLimits.error)).toBe(
      '[redacted private key] …',
    );
    // Credentials after a long glued run still match: the window bounds the scheme's cost.
    expect(
      activityLine(`${'a'.repeat(40)}https://user:${fake('pw', 12)}@host.example.test/x`, 300),
    ).toBe(`${'a'.repeat(40)}https://[redacted]@host.example.test/x`);
    const key = `Error: -----BEGIN RSA PRIVATE KEY----- ${'QUJD'.repeat(4096)}`;
    expect(activityLine(key, activityLimits.error)).toBe('Error: [redacted private key]');
  });
});

describe('credential redaction', () => {
  it.each([
    ['curl -H "Authorization: Bearer abc123def456ghi789"', 'abc123def456ghi789'],
    ['Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'],
    // A header names its credential, so even a token with no digits or capitals goes.
    ['curl -H "Authorization: Bearer fixturetokenvalue" https://x.test', 'fixturetokenvalue'],
    ["wget --header='Authorization: token fixturetokenvalue' x.test", 'fixturetokenvalue'],
    ['curl -H "Cookie: sid=fixturesession; theme=dark" x.test', 'fixturesession'],
    ['curl -b "sid=fixturesession" https://x.test', 'fixturesession'],
    ['curl -u fixture:hunter22hunter22 https://x.test', 'hunter22'],
    ['curl --oauth2-bearer fixturetokenvalue https://x.test', 'fixturetokenvalue'],
    [`key ${fake('sk-', 24)} rejected`, fake('sk-', 24)],
    [`push with ${fake('ghp_', 36)}`, fake('ghp_', 36)],
    [`grok ${fake('xai-', 40)}`, fake('xai-', 40)],
    [`aws AKIA${'FIXTURE0'.repeat(2)} denied`, 'FIXTURE0FIXTURE0'],
    [`jwt ${['eyJfixture00', 'fixture001', 'fixture002'].join('.')}`, 'fixture002'],
    ['https://example.com/callback?code=fixture123&state=ok', 'fixture123'],
    ['git clone https://fixture:hunter22@example.com/repo.git', 'hunter22'],
    ['tool --api-key fixture-key-123 --verbose', 'fixture-key-123'],
    ['OPENAI_API_KEY=fixture-value npm test', 'fixture-value'],
    ['{"password": "hunter22", "user": "fixture"}', 'hunter22'],
    ['{"client_secret": "fixture-client", "refresh_token": "fixture-refresh"}', 'fixture-'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIEfixture\n-----END RSA PRIVATE KEY-----', 'MIIE'],
  ])('removes the credential in %j', (text, secret) => {
    const redacted = redactCredentials(text);
    expect(redacted).not.toContain(secret);
    expect(redacted).toContain('[redacted');
  });

  it('keeps paths, hosts, commands and ordinary words readable', () => {
    for (const text of [
      '/Users/fixture/project/src/index.ts',
      'https://example.com/jobs/1',
      'grep -rn token src',
      'Basic authentication required',
      'Token validation failed for this request',
      'Invalid bearer token provided',
      'max_tokens: 1000',
      'git push -u origin main',
      'git checkout -b fixture-topic',
    ])
      expect(redactCredentials(text)).toBe(text);
  });

  it('removes exact secret values longest first, and each line of a multi-line secret', () => {
    expect(redactValues('token fixture-secret-1 and fixture-secret-1', ['fixture-secret-1'])).toBe(
      'token [redacted] and [redacted]',
    );
    expect(redactValues('value abcdefgh', ['abcd', 'abcdefgh'])).toBe('value [redacted]');
    expect(redactValues('abc stays', ['abc', undefined, ''])).toBe('abc stays');
    const key =
      '-----BEGIN FIXTURE KEY-----\n  QUJDREVGR0hJSktMTU5PUFFS\n-----END FIXTURE KEY-----';
    expect(redactValues('last line QUJDREVGR0hJSktMTU5PUFFS', [key])).toBe('last line [redacted]');
    expect(redactValues(`whole ${key}`, [key])).toBe('whole [redacted]');
  });
});

describe('native tool failures', () => {
  it.each([
    [
      'MCP error -32602: Input validation error: Invalid arguments for tool pitchcrew_get_card: Invalid input: expected string, received number at cardId',
      true,
    ],
    ['Error: MCP error -32001: Request timed out', true],
    [
      '<tool_use_error>InputValidationError: mcp__pitchcrew__pitchcrew_get_card failed</tool_use_error>',
      true,
    ],
    [
      '<tool_use_error>Error: No such tool available: mcp__pitchcrew__pitchcrew_gone</tool_use_error>',
      true,
    ],
    ["Tool 'pitchcrew_gone' not found", true],
    ['This role cannot export packets.', false],
    ['Approval required before MCP error -32602: later text', false],
  ])('treats %j as a failure before the gateway: %s', (text, expected) => {
    expect(preGatewayFailure(text)).toBe(expected);
  });

  it.each([
    ['MCP error -32602: Input validation error: Invalid arguments for tool x', 'invalid_input'],
    ['MCP error -32001: Request timed out', 'timeout'],
    ['Permission to use WebFetch has been denied.', 'not_allowed'],
    ['MCP error -32602: Tool pitchcrew_missing not found', 'not_found'],
    ["Model tried to call unavailable tool 'fixture'", 'not_found'],
    ['ENOENT: no such file or directory, open /fixture/schema.json', 'not_found'],
    ['connect ECONNREFUSED 127.0.0.1:4417', 'unavailable'],
    ['The operation was aborted', 'cancelled'],
    ['Exit code 2: make: *** [all] Error 2', 'tool_error'],
  ])('classifies %j as %s', (text, reason) => {
    expect(nativeFailureReason(text)).toBe(reason);
  });
});

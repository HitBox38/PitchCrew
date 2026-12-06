import { describe, expect, it } from 'vitest';
import { attentionItems } from '../attention.ts';
import { attentionAsk } from '../attention-labels.ts';
import { browserApproval, everyKind } from './attention-fixture.ts';

describe('attention words', () => {
  it('adds the page’s host only where the summary leaves it out', () => {
    const ask = (fields: Parameters<typeof browserApproval>[1]) => {
      const data = { ...everyKind(), computerApprovals: [browserApproval('a', fields)] };
      return attentionAsk(
        attentionItems(data).find((item) => item.kind === 'browser')!,
        data,
      );
    };
    expect(ask({ page: { ...browserApproval('x').page, controls: [] } })).toBe(
      'Click an element on jobs.example.com',
    );
    expect(ask({ action: { kind: 'navigate', url: 'https://careers.example.org/jobs' } })).toBe(
      'Open careers.example.org/jobs',
    );
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import {
  clearVisibleBrowserApprovals,
  setVisibleBrowserApprovals,
} from '@/AgentBrowser/approval-visibility.ts';
import { AttentionBar } from '../AttentionBar.tsx';

vi.mock('../context.ts', () => ({
  useThreadFrame: () => ({
    browser: true,
    current: {
      asks: ['current', 'sibling'].map((entityId) => ({
        key: 'browser:' + entityId,
        kind: 'browser',
        entityId,
      })),
    },
  }),
}));

it('leaves sibling approvals reachable while the live browser handles its own action', () => {
  const owner = Symbol();
  const buttons = () => renderToStaticMarkup(createElement(AttentionBar)).match(/<button /g) ?? [];
  try {
    setVisibleBrowserApprovals(owner, ['current']);
    expect(buttons()).toHaveLength(1);
    setVisibleBrowserApprovals(owner, ['current', 'sibling']);
    expect(buttons()).toHaveLength(0);
  } finally {
    clearVisibleBrowserApprovals(owner);
  }
  expect(buttons()).toHaveLength(2);
});

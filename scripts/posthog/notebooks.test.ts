import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNotebookPlan, listNotebookDefinitions } from './notebooks-library.ts';
import type { NotebookOptions } from './notebooks-library.ts';
import { notebooksCommand } from './notebooks.ts';

const options = (): NotebookOptions => {
  return {
    project_id: 295060,
    cutoff: '2026-10-12T19:00:00Z',
    catalog: 'unavailable',
    listing_complete: true,
    existing_notebooks: [],
    bindings: [
      ...[
        'usage',
        'adoption',
        'workflow',
        'diagnostics',
        'web',
        'heatmaps',
        'ai_mcp',
        'engineering',
      ].map((key, index) => ({ kind: 'dashboard', key, id: index + 1, project_id: 295060 })),
      { kind: 'insight', key: 'sanitized_errors', id: '79UVPFXi', project_id: 295060 },
    ],
  };
};

test('wrong project, incomplete listing, duplicates and missing resources block creation', () => {
  const mutations = [
    (input: NotebookOptions) => {
      input.project_id = 123;
    },
    (input: NotebookOptions) => {
      input.listing_complete = false;
    },
    (input: NotebookOptions) => {
      input.existing_notebooks = [{ title: listNotebookDefinitions()[0].title }];
    },
    (input: NotebookOptions) => {
      input.bindings = input.bindings.filter((item) => item.key !== 'web');
    },
    (input: NotebookOptions) => {
      input.bindings.push(input.bindings[0]);
    },
    (input: NotebookOptions) => {
      input.bindings[0].project_id = 123;
    },
    (input: NotebookOptions) => {
      input.bindings[0].id = '999570';
    },
    (input: NotebookOptions) => {
      input.bindings[0].id = 0;
    },
    (input: NotebookOptions) => {
      input.bindings.at(-1)!.id = 6355551;
    },
    (input: NotebookOptions) => {
      input.bindings.at(-1)!.id = 'unsafe"<Person>';
    },
    (input: NotebookOptions) => {
      input.catalog = 'approved';
    },
    (input: NotebookOptions) => {
      input.markdown = 'private profile';
    },
    (input: NotebookOptions) => {
      input.bindings[0].email = 'private@example.invalid';
    },
  ];
  for (const mutate of mutations) {
    const input = options();
    mutate(input);
    assert.throws(() => buildNotebookPlan('weekly_review', input));
  }
});

test('offline CLI reads reviewed bindings only and accepts no execution or credential arguments', () => {
  let readCount = 0;
  const read = () => {
    readCount++;
    return JSON.stringify(options());
  };
  assert.equal(notebooksCommand(['list'], read).length, 2);
  assert.equal(readCount, 0);
  assert.equal(
    notebooksCommand(['plan', 'weekly_review', '/fictional/bindings.json'], read).project_id,
    295060,
  );
  assert.equal(readCount, 1);
  assert.throws(() => notebooksCommand(['apply', 'weekly_review', 'bindings.json'], read));
  assert.throws(() =>
    notebooksCommand(['plan', 'weekly_review', 'bindings.json', '--token', 'private'], read),
  );
  assert.throws(() =>
    notebooksCommand(['plan', 'weekly_review', 'bindings.json'], () => 'x'.repeat(100_001)),
  );
});

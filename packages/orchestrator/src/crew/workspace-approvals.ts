import type { Approval, ComputerApproval } from '@pitchcrew/core';
import { approvalLifecycle, computerApprovalLifecycle } from '@pitchcrew/core/lifecycles';
import { workspaceEntities } from './workspace-entities.ts';

type JsonRow = { id: string; json: string };
const openPackets = approvalLifecycle.groups.open;
const openBrowserActions = computerApprovalLifecycle.groups.open;
const placeholders = (values: readonly string[]) => values.map(() => '?').join(',');

// Keep packet identity, file names, digests and verification for the board and history.
// json_replace preserves older records that have no artifacts array. SQLite does not carry
// the JSON subtype out of a subquery, so json() keeps the files an array, not a string.
export const workspaceApprovals = workspaceEntities(
  'approval',
  `SELECT id, CASE WHEN json_extract(json,'$.status') NOT IN (${placeholders(openPackets)})
    THEN json_set(json_replace(json,'$.artifacts',json((
      SELECT json_group_array(json_set(file.value,'$.bytes','') ORDER BY CAST(file.key AS INTEGER))
      FROM json_each(entities.json,'$.artifacts') file))), '$.compact',json('true'))
    ELSE json END AS json FROM entities WHERE kind='approval'`,
  (row: JsonRow) => JSON.parse(row.json) as Approval,
  openPackets,
);

type BrowserRow = JsonRow & { screenshot: number; upload: number; preview: number };
export const workspaceComputerApprovals = workspaceEntities(
  'computer_approval',
  `SELECT id, CASE WHEN json_extract(json,'$.status') NOT IN (${placeholders(openBrowserActions)})
    THEN json_set(json_remove(json,'$.uploadContent','$.uploadPreview','$.page.diagnostics',
      '$.page.uninspected','$.page.dialog'), '$.page.screenshot','','$.page.text','','$.compact',json('true'))
    ELSE json END AS json,
    json_extract(json,'$.page.screenshot') != '' AS screenshot,
    json_type(json,'$.uploadContent')='text' AS upload,
    json_extract(json,'$.uploadPreview') != '' AS preview
    FROM entities WHERE kind='computer_approval'`,
  (row: BrowserRow) => {
    const approval = JSON.parse(row.json) as ComputerApproval;
    if (!approval.compact) return approval;
    const { action, page } = approval;
    // History, chat and the live tray use the same target label as the original action.
    if (page.elements) page.elements = page.elements.filter((element) => element.ref === 'target');
    if (page.controls) {
      const target =
        'selector' in action && page.controls.find((field) => field.selector === action.selector);
      page.controls = target ? [{ ...target, options: [] }] : [];
    }
    approval.evidenceFiles = ['captured-page.txt'];
    if (row.screenshot) approval.evidenceFiles.unshift('captured-page.jpg');
    if (row.preview) approval.evidenceFiles.push('upload-preview.txt');
    if (row.upload) approval.evidenceFiles.push('upload-content.txt');
    return approval;
  },
  openBrowserActions,
);

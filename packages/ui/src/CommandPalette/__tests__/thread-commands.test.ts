import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Command } from '@pitchcrew/design-system/command';
import { NavigationMenu } from '@/AppContextMenu/components/NavigationMenu.tsx';
import { WorkspaceCommands } from '../components/WorkspaceCommands.tsx';
import { NavigationCommands } from '../components/NavigationCommands.tsx';
import { SettingsCommands } from '../components/SettingsCommands.tsx';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({ job: 'test' }),
}));
// Render the submenu contents inline so the test can check their hierarchy without a browser.
vi.mock('@pitchcrew/design-system/context-menu', () => ({
  ContextMenuGroup: 'div',
  ContextMenuItem: 'button',
  ContextMenuSub: 'div',
  ContextMenuSubContent: 'section',
  ContextMenuSubTrigger: 'span',
}));

const palette = (threadWorkspace: boolean) => {
  const props = {
    threadWorkspace,
    run: (action: () => void) => action,
    onNavigate: vi.fn(),
    onNewConversation: vi.fn(),
    onAddJob: vi.fn(),
    onNewNote: vi.fn(),
    onCheckUpdates: vi.fn(),
    onShowIntroduction: undefined,
    toggleSidebar: vi.fn(),
    onCheckRuntimes: vi.fn(),
    onCopyDirectory: vi.fn(),
    onTheme: vi.fn(),
  };
  const html = renderToStaticMarkup(
    h(
      Command,
      null,
      h(WorkspaceCommands, props),
      h(NavigationCommands, props),
      h(SettingsCommands, props),
    ),
  );
  return [...html.matchAll(/class="command-label">([^<]+)</g)].map((match) => match[1]);
};

it('shows one creation command per action and places the four workspace areas under Settings', () => {
  const labels = palette(true);
  expect(labels).toContain('Open Needs you');
  expect(labels).not.toContain('Open Decisions');
  expect(labels).toContain('Open Chats');
  expect(labels).toContain('Manage jobs');
  expect(
    labels.filter((label) =>
      /^(New job project|Add job|New conversation|New standalone chat)$/.test(label),
    ),
  ).toEqual(['New job project', 'New standalone chat']);
  for (const area of ['Profile', 'Skills', 'Routines', 'Insights']) {
    expect(labels).toContain('Settings › ' + area);
    expect(labels).not.toContain('Open ' + area);
  }
  const classic = palette(false);
  expect(classic).toEqual(
    expect.arrayContaining(['Add job', 'Open Home', 'Open Pipeline', 'Open Chat', 'Open Profile']),
  );
  expect(classic).toContain('New conversation');
  expect(classic).not.toContain('New job project');
});

it('keeps Needs you available from a job URL and nests the settings destinations in Go to', () => {
  const menu = (threads: boolean) =>
    renderToStaticMarkup(h(NavigationMenu, { view: 'home', navigate: vi.fn(), threads }));
  const [workspace, settings] = menu(true).split('<section aria-label="Settings">');
  expect(workspace).toContain('Needs you');
  expect(workspace).not.toContain('disabled=');
  expect(workspace).toContain('Manage jobs');
  expect(workspace).toContain('Chats');
  for (const area of ['Profile', 'Skills', 'Routines', 'Insights']) {
    expect(workspace).not.toContain(area);
    expect(settings).toContain(area);
  }
  const classic = menu(false);
  expect(classic).toContain('Home');
  expect(classic).toContain('Pipeline');
  expect(classic).not.toContain('Manage jobs');
});

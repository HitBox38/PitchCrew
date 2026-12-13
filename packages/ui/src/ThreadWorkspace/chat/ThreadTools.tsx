import { MobileJobItems } from '../jobs/MobileJobItems.tsx';
import { WorkspaceHeaderActions } from '@/App/components/WorkspaceHeaderSlots.tsx';
import { BrowserButton } from '@/AgentBrowser/components/BrowserButton.tsx';
import { ThreadOptions } from './ThreadOptions.tsx';
import { useThreadFrame } from '../context.ts';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { modKey } from '@/shortcuts.ts';
import { Button } from '@pitchcrew/design-system/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@pitchcrew/design-system/dropdown-menu';
import { Ellipsis, FileText, MessagesSquare, Monitor, Search, Users } from 'lucide-react';

export const ThreadTools = ({ chat, find }: { chat: ChatViewModel; find: () => void }) => {
  const { section, card } = useThreadFrame();
  const browser = chat.browserPanel;
  const showing = browser.open && browser.view !== 'packet';
  const parent = !card && chat.conversation?.parentId;
  const browserState = browser.waiting
    ? ' · Approval needed'
    : browser.held
      ? ' · You have control'
      : '';
  const browserAction = showing ? 'Hide browser' : 'Browser';
  const work = chat.pane === 'work' && !chat.dialog;
  const label = chat.attention ? `Crew work, ${chat.attention} active or pending` : 'Crew work';
  const toggleCrew = () => {
    if (chat.dialog) chat.setDialog(null);
    chat.setPane(work ? 'conversation' : 'work');
  };
  return (
    <WorkspaceHeaderActions>
      <div className="tc-tools chat-heading">
        {!card && <BrowserButton browserPanel={browser} />}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                title="Conversation options"
                aria-label="Conversation options"
              />
            }
          >
            <Ellipsis aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-w-[calc(100vw-1.5rem)]">
            <MobileJobItems />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={toggleCrew}>
                <Users /> {work ? 'Close crew work' : label}
              </DropdownMenuItem>
              {card && browser.available ? (
                <DropdownMenuItem
                  disabled={!!section}
                  onClick={showing ? browser.hide : browser.show}
                >
                  <Monitor />
                  {section ? 'Close job tools to view browser' : browserAction}
                  {browserState}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onClick={find}>
                <Search /> Find in messages <kbd className="ml-auto">{modKey}F</kbd>
              </DropdownMenuItem>
              {!section && chat.attached?.packet ? (
                <DropdownMenuItem
                  onClick={() => {
                    chat.setPane('conversation');
                    chat.setDialog('packet');
                  }}
                >
                  <FileText /> View packet
                </DropdownMenuItem>
              ) : null}
              {parent ? (
                <DropdownMenuItem onClick={() => chat.onThread(parent)}>
                  <MessagesSquare /> Parent conversation
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <ThreadOptions chat={chat} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </WorkspaceHeaderActions>
  );
};

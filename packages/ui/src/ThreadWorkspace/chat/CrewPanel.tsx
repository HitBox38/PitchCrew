import { getChatWorkModel } from '@/ChatWork/helpers.ts';
import { CrewTasks } from '@/ChatWork/components/CrewTasks.tsx';
import { DelegationRounds } from '@/ChatWork/components/DelegationRounds.tsx';
import { RoleCapabilities } from '@/ChatWork/components/RoleCapabilities.tsx';
import { RoleProposals } from '@/ChatWork/components/RoleProposals.tsx';
import { SkillProposals } from '@/ChatWork/components/SkillProposals.tsx';
import { PipelineReviews } from '@/PipelineReviews/index.tsx';
import { ChatSidePanel } from '@/ChatView/components/ChatSidePanel.tsx';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { Button } from '@pitchcrew/design-system/button';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import {
  Tabs,
  TabsContent,
  TabsIndicator,
  TabsList,
  TabsTrigger,
} from '@pitchcrew/design-system/tabs';
import { Settings2, Users } from 'lucide-react';

export const CrewPanel = ({ chat }: { chat: ChatViewModel }) => {
  const model = getChatWorkModel({ ...chat, onConfigure: () => chat.onConfigure(chat.roleId) });
  const updates = chat.proposals.length + chat.skillProposals.length;
  const related = chat.data.conversations?.filter(
    (item) =>
      !item.deletedAt &&
      item.parentId === chat.thread &&
      (!chat.attached || item.cardId !== chat.attached.id),
  );
  return (
    <ChatSidePanel
      title="Crew work"
      icon={<Users size={15} />}
      className="tc-crew"
      onClose={() => chat.setPane('conversation')}
      returnFocus=".tc-tools [title='Conversation options']"
    >
      <Tabs key={chat.thread} defaultValue={updates ? 'updates' : 'work'}>
        <TabsList aria-label="Crew work">
          <TabsTrigger value="work">Activity</TabsTrigger>
          <TabsTrigger value="updates">Proposals{updates ? ` · ${updates}` : ''}</TabsTrigger>
          <TabsIndicator />
        </TabsList>
        <TabsContent value="work">
          <ul className="tc-crew-people" aria-label="Participants">
            {chat.participants.map((id) => (
              <li key={id}>
                <RoleAvatar agentRole={id} size="small" />
                <span>{chat.name(id)}</span>
                {chat.conversation?.leadId === id && chat.participants.length > 1 ? (
                  <small>Lead</small>
                ) : null}
                {!chat.readOnly && chat.participants.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => chat.insertMention({ id, name: chat.name(id) })}
                  >
                    Mention
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Configure ${chat.name(id)}`}
                  onClick={() => chat.onConfigure(id)}
                >
                  <Settings2 size={14} />
                </Button>
              </li>
            ))}
          </ul>
          {related?.length ? (
            <nav aria-label="Related work" className="tc-related">
              <h3>Related conversations</h3>
              {related.map((item) => (
                <Button
                  key={item.id}
                  variant="ghost"
                  size="sm"
                  onClick={() => chat.onThread(item.id)}
                >
                  <span className="truncate">{item.title}</span>
                </Button>
              ))}
            </nav>
          ) : null}
          <DelegationRounds {...model} />
          <CrewTasks {...model} />
          <PipelineReviews {...model} />
          {chat.thread !== 'crew' ? <RoleCapabilities {...model} /> : null}
        </TabsContent>
        <TabsContent value="updates">
          <RoleProposals {...model} />
          <SkillProposals {...model} />
        </TabsContent>
      </Tabs>
    </ChatSidePanel>
  );
};

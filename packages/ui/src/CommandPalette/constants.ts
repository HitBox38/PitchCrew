import {
  Activity,
  BookOpen,
  BriefcaseBusiness,
  CalendarClock,
  House,
  IdCard,
  Inbox,
  ListChecks,
  Lightbulb,
  ListOrdered,
  MessageSquare,
  Settings,
  SquareKanban,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { View } from '@/navigation.ts';

/** Every page, in sidebar order; secondary pages are named as they appear under More. */
export const paletteViews: { id: View; title: string; context: string; icon: LucideIcon }[] = [
  {
    id: 'home',
    title: 'Home',
    context: 'What waits on you and what the crew is doing',
    icon: House,
  },
  { id: 'pipeline', title: 'Pipeline', context: 'Jobs by stage', icon: SquareKanban },
  { id: 'crew', title: 'Crew', context: 'Agents and their work', icon: Users },
  { id: 'profile', title: 'Profile', context: 'Notes your crew can cite', icon: IdCard },
  { id: 'chat', title: 'Chat', context: 'Conversations', icon: MessageSquare },
  { id: 'inbox', title: 'Decisions', context: 'Waiting for your decision', icon: Inbox },
  { id: 'queue', title: 'Queue', context: 'Running and waiting work', icon: ListOrdered },
  { id: 'skills', title: 'Skills', context: 'Instructions for agents', icon: BookOpen },
  { id: 'routines', title: 'Routines', context: 'Scheduled actions', icon: CalendarClock },
  { id: 'insights', title: 'Insights', context: 'Outcomes, tags and plans', icon: Lightbulb },
  { id: 'activity', title: 'Activity', context: 'Everything that happened', icon: Activity },
  { id: 'settings', title: 'Settings', context: 'Accounts, runtimes and data', icon: Settings },
];

/** Shared by the thread workspace's command palette and Go to menu. */
export const threadSettingsViews = paletteViews.filter((view) =>
  ['profile', 'skills', 'routines', 'insights'].includes(view.id),
);
export const threadViews = paletteViews
  .filter((view) => view.id !== 'inbox' && !threadSettingsViews.includes(view))
  .map((view) => {
    switch (view.id) {
      case 'home':
        return { ...view, title: 'Needs you', icon: ListChecks };
      case 'pipeline':
        return { ...view, title: 'Manage jobs', icon: BriefcaseBusiness };
      case 'chat':
        return { ...view, title: 'Chats', context: 'Resume a conversation' };
      default:
        return view;
    }
  });

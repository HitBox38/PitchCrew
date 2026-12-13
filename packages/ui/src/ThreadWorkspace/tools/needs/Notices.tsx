import { useState } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { NotificationList } from '@/Notifications/components/NotificationList.tsx';
import { groupNotifications } from '@/Notifications/helpers.ts';
import { useNotificationStore } from '@/Notifications/store.ts';
import type { useNotificationItems } from '@/Notifications/hooks/useNotificationItems.ts';

export type Notices = ReturnType<typeof useNotificationItems>;
export const InlineNotices = ({ items, unread, read }: Notices) => {
  const [all, setAll] = useState(false);
  const markRead = useNotificationStore((state) => state.markRead);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, 5);
  return (
    <section className="tw-notices" aria-label="Notifications">
      <div className="tw-tool-line">
        <h2 className="tw-tool-label">Notifications</h2>
        <span className="tw-fill" />
        {unread.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => markRead(unread.map((item) => item.id))}>
            Mark all read
          </Button>
        )}
      </div>
      <NotificationList
        groups={groupNotifications(shown).map((group) =>
          group.id === 'needs' ? { ...group, title: 'Request notifications' } : group,
        )}
        read={read}
        close={() => setAll(false)}
      />
      {items.length > 5 && (
        <Button size="sm" variant="ghost" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Show fewer' : 'Show all ' + items.length + ' notifications'}
        </Button>
      )}
    </section>
  );
};

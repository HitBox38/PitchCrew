import { ArrowLeft } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@pitchcrew/design-system/button';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { settingDestination } from '@/SettingsPage/destination.ts';
import { attentionCounts } from '@/lib/attention.ts';
import { useAttention } from '@/hooks/useAttention.ts';
import { viewPaths } from '@/navigation.ts';
import { settingGroups, type Destination } from './destinations.ts';
import type { SettingEntry } from '@/SettingsPage/search.ts';
import { SettingsFinder } from './SettingsFinder.tsx';
import { useSelectedSetting } from './useSelectedSetting.ts';
import './navigation.css';

export const SettingsNav = ({ onBack }: { onBack: () => void }) => {
  const current = useSelectedSetting();
  const navigate = useNavigate();
  const sidebar = useSidebar();
  const counts = attentionCounts(useAttention());
  const close = () => {
    if (sidebar.isMobile) sidebar.setOpenMobile(false);
  };
  const choose = (section: Destination, entry?: SettingEntry) => {
    close();
    if (entry) void navigate(settingDestination(entry));
    else if ('keywords' in section) void navigate({ to: viewPaths[section.id] });
    else void navigate({ to: '/settings', search: { section: section.id }, hash: '' });
  };
  return (
    <nav className="thread-pref-nav" aria-label="Settings">
      <Button
        variant="ghost"
        className="thread-pref-link"
        onClick={() => {
          close();
          onBack();
        }}
      >
        <ArrowLeft /> Back to threads
      </Button>
      <SettingsFinder onChoose={choose}>
        {settingGroups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h2>{group.label}</h2>
            {group.items.map((item) => {
              const Icon = item.icon;
              const count = item.id === 'profile' || item.id === 'skills' ? counts[item.id] : 0;
              return (
                <Button
                  variant="ghost"
                  key={item.id}
                  className="thread-pref-link"
                  aria-current={current === item.id ? 'page' : undefined}
                  onClick={() => choose(item)}
                >
                  <Icon />
                  {item.label}
                  {count ? (
                    <span className="thread-pref-count">
                      {count}
                      <span className="sr-only"> waiting</span>
                    </span>
                  ) : null}
                </Button>
              );
            })}
          </section>
        ))}
      </SettingsFinder>
    </nav>
  );
};

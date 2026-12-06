import { Button } from '@pitchcrew/design-system/button';
import { Kbd } from '@pitchcrew/design-system/kbd';
import { editorKeys, shortcutLabel } from '@/components/MarkdownEditor/shortcuts.ts';
import { profileStatusBarState } from '../helpers.ts';
import type { ProfileSectionProps } from '../types.ts';
import { ProfileOrigin } from './ProfileOrigin.tsx';
import { ProfileCitedControl } from './ProfileCitedControl.tsx';
import { ProfileSaveState } from './ProfileSaveState.tsx';
import { ProfileStatusMenu } from './ProfileStatusMenu.tsx';

/**
 * The sheet's footer: where the note lives, where the caret is, how long it is, which packets
 * cite it, and whether it is saved (or the truthful reason saving waits).
 */
export const ProfileStatusBar = (props: ProfileSectionProps) => {
  const status = profileStatusBarState(props);
  return (
    <footer className="profile-save-bar">
      <span className="profile-status-where">
        <span className="profile-save-path" title={status.location}>
          {status.location}
        </span>
        {status.section !== null ? (
          <span className="profile-status-section" title={status.section}>
            {status.section}
          </span>
        ) : null}
        <ProfileOrigin {...props.controller} />
      </span>
      {status.caret ? <span className="profile-status-caret">{status.caret}</span> : null}
      <span className="profile-status-words" data-near={status.near || undefined}>
        {status.lengthLabel}
      </span>
      <ProfileCitedControl {...props} />
      <ProfileSaveState {...props} />
      {status.showSave ? (
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={status.saveDisabled}
          aria-label="Save note"
        >
          {status.saveLabel}
          <Kbd className="profile-save-kbd" aria-hidden="true">
            {shortcutLabel(editorKeys.save)}
          </Kbd>
        </Button>
      ) : null}
      <ProfileStatusMenu {...props} />
    </footer>
  );
};

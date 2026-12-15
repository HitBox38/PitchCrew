/** Only capabilities for the current context menu cross the bridge. No clipboard or field values. */
export interface DesktopTextMenu {
  id: number;
  canUndo: boolean;
  canRedo: boolean;
  canPaste: boolean;
  dictionary: 'add' | 'remove' | null;
  suggestions: string[];
}

export interface DesktopEditingBridge {
  subscribe(listener: (menu: DesktopTextMenu | null) => void): () => void;
  run(
    id: number,
    action: 'paste' | 'pastePlain' | 'dictionary' | 'dismiss' | number,
  ): Promise<boolean>;
}

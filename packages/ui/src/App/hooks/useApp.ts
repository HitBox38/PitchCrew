import { useAppReducedMotion } from '@/AppMotion/hooks/useAppReducedMotion.ts';
import { useAttention } from '@/hooks/useAttention.ts';
import { copyDataDirectory } from '@/lib/data-directory.ts';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { useShortcuts } from '@/shortcuts.ts';
import { useTheme } from '@/theme.ts';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useMatches, useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

export const useApp = () => {
  const reduced = useAppReducedMotion();
  const {
    data,
    error,
    toast,
    toastType,
    working,
    add,
    selectedId,
    roleId,
    recentIds,
    reload,
    action,
    act,
    setToast,
    setAdd,
    setSelectedId,
    setRoleId,
    openCard,
    closePanels,
  } = useWorkspaceStore(
    useShallow((state) => ({
      data: state.data,
      error: state.error,
      toast: state.toast,
      toastType: state.toastType,
      working: state.working,
      add: state.add,
      selectedId: state.selectedId,
      roleId: state.roleId,
      recentIds: state.recentIds,
      reload: state.reload,
      action: state.action,
      act: state.act,
      setToast: state.setToast,
      setAdd: state.setAdd,
      setSelectedId: state.setSelectedId,
      setRoleId: state.setRoleId,
      openCard: state.openCard,
      closePanels: state.closePanels,
    })),
  );
  const { go, openChat } = useWorkspaceNavigation();
  const navigate = useNavigate();
  const router = useRouter();
  const view = useMatches({
    select: (matches) => matches.findLast((match) => match.staticData.view)?.staticData.view,
  });
  const [sidebarOpen] = useState(
    () => !document.cookie.split('; ').includes('sidebar_state=false'),
  );
  const [theme, setTheme] = useTheme();
  const askOnClose = useDevicePreferences((state) => state.askOnClose);
  useEffect(() => {
    window.pitchcrewSetAskOnClose?.(askOnClose);
  }, [askOnClose]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMounted, setPaletteMounted] = useState(false);
  if (paletteOpen && !paletteMounted) setPaletteMounted(true);
  const threads = useDevicePreferences((state) => state.threadWorkspace);
  useShortcuts(threads ? null : { search: () => setPaletteOpen(true), newJob: () => setAdd(true) });
  useEffect(
    () =>
      router.subscribe('onBeforeNavigate', ({ fromLocation, toLocation }) => {
        if (fromLocation?.href === toLocation.href) return;
        closePanels();
        setPaletteOpen(false);
      }),
    [router, closePanels],
  );
  const attention = useAttention();
  const selected = data?.cards.find((c) => c.id === selectedId);
  const selectedRole = data?.roles.find((r) => r.id === roleId);
  const copyDirectory = () => {
    if (!data) return;
    copyDataDirectory(data.dataDirectory);
  };
  const checkRuntimes = () =>
    act('/runtimes/detect', 'POST', undefined, 'Checked installed runtimes');
  return {
    reduced,
    data,
    error,
    toast,
    toastType,
    working,
    add,
    selectedId,
    roleId,
    recentIds,
    reload,
    action,
    act,
    setToast,
    setAdd,
    setSelectedId,
    setRoleId,
    openCard,
    closePanels,
    go,
    openChat,
    navigate,
    router,
    view,
    sidebarOpen,
    theme,
    setTheme,
    paletteOpen,
    setPaletteOpen,
    paletteMounted,
    setPaletteMounted,
    attention,
    selected,
    selectedRole,
    copyDirectory,
    checkRuntimes,
  };
};

'use client';

import { useEffect, useState } from 'react';
import { analytics } from '../client';
import { analyticsConfigured } from '../config';
import { analyticsPreference, preferenceKey } from '../helpers';

/** Website analytics is on by default when configured; visitors can opt out on this device. */
export const useAnalytics = () => {
  const [enabled, setEnabled] = useState(false);
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const sync = () => {
      const configured = analyticsConfigured() && analyticsPreference.available();
      const next = configured && analyticsPreference.allowed();
      setAvailable(configured);
      setEnabled(next);
      void analytics.setEnabled(next);
    };
    const storage = (event: StorageEvent) => {
      if (event.key === preferenceKey || event.key === null) sync();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) analytics.capturePageview();
    };
    sync();
    window.addEventListener('pageshow', restored);
    window.addEventListener('storage', storage);
    window.addEventListener('pitchcrew-landing-consent', sync);
    return () => {
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('storage', storage);
      window.removeEventListener('pitchcrew-landing-consent', sync);
      void analytics.setEnabled(false);
    };
  }, []);
  const toggle = () => {
    if (!available) return;
    analyticsPreference.set(!enabled);
    window.dispatchEvent(new Event('pitchcrew-landing-consent'));
  };
  return { enabled, available, toggle };
};

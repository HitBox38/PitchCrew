'use client';

import { useReportWebVitals } from 'next/web-vitals';
import { analytics } from './client';
import { useAnalytics } from './hooks/useAnalytics';

const description =
  'Anonymous analytics measures visits, download clicks, page performance, pointer movement, and scrolling. Click heatmaps include repeated or unresponsive clicks. Your choice is saved on this device.';

/** Starts website analytics and offers a quiet opt-out (or opt back in) for this device. */
export const Analytics = () => {
  useReportWebVitals(reportVital);
  const { enabled, available, toggle } = useAnalytics();
  if (!available) return null;
  return (
    <>
      <button
        type="button"
        className="text-link cursor-pointer"
        onClick={toggle}
        aria-describedby="website-analytics-description"
        title={description}
      >
        {enabled ? 'Opt out of analytics' : 'Analytics off · Turn back on'}
      </button>
      <span id="website-analytics-description" className="sr-only">
        {description}
      </span>
    </>
  );
};

const reportVital: Parameters<typeof useReportWebVitals>[0] = (metric) => {
  analytics.captureWebVital({ name: metric.name, value: metric.value });
};

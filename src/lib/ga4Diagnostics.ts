import { normalizeGa4MeasurementId } from '../components/GoogleIntegrationsHead.tsx';

export interface Ga4DiagnosticCheck {
  id: 'format' | 'saved' | 'script' | 'datalayer' | 'network';
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface Ga4DiagnosticReport {
  measurementId: string;
  eventName: string;
  timestampIso: string;
  hostname: string;
  overallStatus: 'pass' | 'warn' | 'fail';
  summary: string;
  checks: Ga4DiagnosticCheck[];
}

function getCollectResourceCount(measurementId: string): number {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return 0;
  }
  const encodedId = encodeURIComponent(measurementId);
  return performance
    .getEntriesByType('resource')
    .filter((entry) => {
      const name = entry.name || '';
      const isCollect =
        name.includes('google-analytics.com/g/collect') ||
        name.includes('analytics.google.com/g/collect') ||
        name.includes('google-analytics.com/mp/collect');
      if (!isCollect) return false;
      return name.includes(`tid=${measurementId}`) || name.includes(`tid=${encodedId}`);
    }).length;
}

function hasGtagScriptResource(measurementId: string): boolean {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return false;
  }
  const encodedId = encodeURIComponent(measurementId);
  return performance.getEntriesByType('resource').some((entry) => {
    const name = entry.name || '';
    return (
      name.includes('googletagmanager.com/gtag/js') &&
      (name.includes(`id=${measurementId}`) || name.includes(`id=${encodedId}`))
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function runGa4DiagnosticEvent(opts: {
  savedMeasurementId?: string | null;
  draftMeasurementId?: string | null;
  eventName?: string;
}): Promise<Ga4DiagnosticReport> {
  const timestampIso = new Date().toISOString();
  const hostname =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'unknown';
  const eventName = (opts.eventName || 'tk_admin_diagnostic').trim() || 'tk_admin_diagnostic';

  const savedId = normalizeGa4MeasurementId(opts.savedMeasurementId);
  const draftId = normalizeGa4MeasurementId(opts.draftMeasurementId);
  const rawDraft = (opts.draftMeasurementId || '').trim();
  const targetId = savedId || draftId;

  const checks: Ga4DiagnosticCheck[] = [];

  if (rawDraft && !draftId) {
    checks.push({
      id: 'format',
      label: 'Measurement ID Format',
      status: 'fail',
      detail: `"${rawDraft}" is not a valid GA4 Measurement ID (expected G-XXXXXXXXXX).`,
    });
    return {
      measurementId: rawDraft,
      eventName,
      timestampIso,
      hostname,
      overallStatus: 'fail',
      summary: 'Enter a valid GA4 Measurement ID (G-XXXXXXXXXX) before running diagnostics.',
      checks,
    };
  }

  if (!targetId) {
    checks.push({
      id: 'format',
      label: 'Measurement ID Format',
      status: 'fail',
      detail: 'No GA4 Measurement ID is configured yet.',
    });
    return {
      measurementId: '',
      eventName,
      timestampIso,
      hostname,
      overallStatus: 'fail',
      summary: 'Save a GA4 Measurement ID (G-XXXXXXXXXX) first to run diagnostic events.',
      checks,
    };
  }

  checks.push({
    id: 'format',
    label: 'Measurement ID Format',
    status: 'pass',
    detail: `Valid GA4 ID detected: ${targetId}`,
  });

  if (!savedId) {
    checks.push({
      id: 'saved',
      label: 'Published Site Configuration',
      status: 'fail',
      detail: `Measurement ID ${targetId} is only in the form input and has not been saved to Cloud Firestore yet.`,
    });
    return {
      measurementId: targetId,
      eventName,
      timestampIso,
      hostname,
      overallStatus: 'fail',
      summary: 'Click "Save SEO Settings" first so Trend Khabar loads this GA4 tag across your site.',
      checks,
    };
  }

  if (draftId && draftId !== savedId) {
    checks.push({
      id: 'saved',
      label: 'Published Site Configuration',
      status: 'warn',
      detail: `Testing currently saved ID ${savedId}. Unsaved draft ID ${draftId} will not trigger until you click "Save SEO Settings".`,
    });
  } else {
    checks.push({
      id: 'saved',
      label: 'Published Site Configuration',
      status: 'pass',
      detail: `${savedId} is saved in Firestore settings/site and active on public routes.`,
    });
  }

  const srcEl = document.getElementById('tk-ga4-gtag-src') as HTMLScriptElement | null;
  const initEl = document.getElementById('tk-ga4-gtag-init') as HTMLScriptElement | null;
  const expectedSrc = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(savedId)}`;
  const domMatches = Boolean(
    srcEl &&
      srcEl.src === expectedSrc &&
      initEl &&
      initEl.getAttribute('data-ga4-id') === savedId,
  );
  const loadState = srcEl?.getAttribute('data-load-state') || '';
  const resourceLoaded = hasGtagScriptResource(savedId);

  if (!domMatches) {
    checks.push({
      id: 'script',
      label: 'gtag.js Script Injection',
      status: 'fail',
      detail: `The <script> tag for ${savedId} is not active in document.head yet. Wait a moment or reload.`,
    });
  } else if (loadState === 'error') {
    checks.push({
      id: 'script',
      label: 'gtag.js Script Injection',
      status: 'fail',
      detail: `Browser blocked or failed to load googletagmanager.com/gtag/js for ${savedId} (check ad blockers or CSP).`,
    });
  } else if (loadState === 'loaded' || resourceLoaded) {
    checks.push({
      id: 'script',
      label: 'gtag.js Script Injection',
      status: 'pass',
      detail: `googletagmanager.com/gtag/js?id=${savedId} loaded in document.head.`,
    });
  } else {
    checks.push({
      id: 'script',
      label: 'gtag.js Script Injection',
      status: 'warn',
      detail: `Script tag present in document.head (state: ${loadState || 'initializing'}).`,
    });
  }

  const beforeCollectCount = getCollectResourceCount(savedId);
  const beforeDataLayerLen = Array.isArray(window.dataLayer) ? window.dataLayer.length : 0;

  let dispatchedToDataLayer = false;
  if (typeof window.gtag === 'function') {
    window.gtag('event', eventName, {
      send_to: savedId,
      event_category: 'admin_diagnostics',
      event_label: `production_check:${hostname}`,
      debug_mode: true,
      diagnostic_timestamp: timestampIso,
    });
    const afterLen = Array.isArray(window.dataLayer) ? window.dataLayer.length : 0;
    dispatchedToDataLayer = afterLen > beforeDataLayerLen;
    checks.push({
      id: 'datalayer',
      label: 'dataLayer & gtag() Dispatch',
      status: dispatchedToDataLayer ? 'pass' : 'warn',
      detail: dispatchedToDataLayer
        ? `Dispatched "${eventName}" (debug_mode: true) to dataLayer for ${savedId}.`
        : `Invoked gtag("event", "${eventName}") with existing dataLayer.`,
    });
  } else {
    checks.push({
      id: 'datalayer',
      label: 'dataLayer & gtag() Dispatch',
      status: 'fail',
      detail: 'window.gtag is not initialized in this browser session.',
    });
  }

  let networkConfirmed = false;
  if (loadState !== 'error' && typeof window.gtag === 'function') {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await sleep(250);
      if (getCollectResourceCount(savedId) > beforeCollectCount) {
        networkConfirmed = true;
        break;
      }
    }
  }

  if (loadState === 'error') {
    checks.push({
      id: 'network',
      label: 'Google Analytics Collection Hit',
      status: 'fail',
      detail: 'Cannot reach Google Analytics servers because gtag.js failed to load in this browser.',
    });
  } else if (networkConfirmed) {
    checks.push({
      id: 'network',
      label: 'Google Analytics Collection Hit',
      status: 'pass',
      detail: `Observed /g/collect request with tid=${savedId}. Check GA4 → Admin → DebugView or Realtime within 10–30 seconds.`,
    });
  } else {
    checks.push({
      id: 'network',
      label: 'Google Analytics Collection Hit',
      status: 'warn',
      detail: `Event was queued via gtag() for ${savedId}, but no /g/collect entry was exposed to Performance API (may use sendBeacon batching, privacy extensions, or GTM container delay). Verify inside GA4 Realtime / DebugView.`,
    });
  }

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');
  const overallStatus = hasFail ? 'fail' : hasWarn ? 'warn' : 'pass';

  const summary =
    overallStatus === 'pass'
      ? `Verified: "${eventName}" fired cleanly for ${savedId} on ${hostname}. Open GA4 Realtime or Admin → DebugView to see this hit.`
      : overallStatus === 'warn'
        ? `Event dispatched to gtag/dataLayer for ${savedId} on ${hostname}, with partial browser verification.`
        : `Diagnostic detected an issue preventing ${savedId} from firing cleanly.`;

  return {
    measurementId: savedId,
    eventName,
    timestampIso,
    hostname,
    overallStatus,
    summary,
    checks,
  };
}

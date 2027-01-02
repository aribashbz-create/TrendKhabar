import { useEffect, useRef, useState } from 'react';

interface GrecaptchaApi {
  render: (
    container: HTMLElement,
    parameters: {
      sitekey: string;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
      theme?: 'light' | 'dark';
    },
  ) => number;
  reset: (widgetId?: number) => void;
}

declare global {
  interface Window {
    grecaptcha?: GrecaptchaApi;
    __tkRecaptchaOnLoad?: () => void;
  }
}

let recaptchaScriptPromise: Promise<void> | null = null;

function loadRecaptchaScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
    return Promise.resolve();
  }
  if (recaptchaScriptPromise) {
    return recaptchaScriptPromise;
  }

  recaptchaScriptPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-tk-recaptcha="true"]',
    );

    const handleReady = () => {
      if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
        resolve();
      } else {
        reject(new Error('reCAPTCHA failed to initialize.'));
      }
    };

    window.__tkRecaptchaOnLoad = () => {
      handleReady();
    };

    if (existingScript) {
      existingScript.addEventListener('error', () => {
        recaptchaScriptPromise = null;
        reject(new Error('Unable to load Google reCAPTCHA.'));
      });
      return;
    }

    const script = document.createElement('script');
    script.src =
      'https://www.google.com/recaptcha/api.js?onload=__tkRecaptchaOnLoad&render=explicit';
    script.async = true;
    script.defer = true;
    script.dataset.tkRecaptcha = 'true';
    script.onerror = () => {
      recaptchaScriptPromise = null;
      reject(new Error('Unable to load Google reCAPTCHA. Check your connection or ad blocker.'));
    };
    document.head.appendChild(script);
  });

  return recaptchaScriptPromise;
}

interface RecaptchaWidgetProps {
  siteKey: string;
  onVerify: (token: string) => void;
  onExpire: () => void;
  resetKey?: number;
}

export function RecaptchaWidget({
  siteKey,
  onVerify,
  onExpire,
  resetKey = 0,
}: RecaptchaWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<number | null>(null);
  const callbacksRef = useRef({ onVerify, onExpire });
  const [loadError, setLoadError] = useState('');

  callbacksRef.current = { onVerify, onExpire };

  useEffect(() => {
    let active = true;
    setLoadError('');

    loadRecaptchaScript()
      .then(() => {
        if (!active || !containerRef.current || !window.grecaptcha) return;
        if (widgetIdRef.current !== null) return;
        widgetIdRef.current = window.grecaptcha.render(containerRef.current, {
          sitekey: siteKey,
          theme: 'light',
          callback: (token: string) => {
            callbacksRef.current.onVerify(token);
          },
          'expired-callback': () => {
            callbacksRef.current.onExpire();
          },
          'error-callback': () => {
            callbacksRef.current.onExpire();
          },
        });
      })
      .catch((err) => {
        if (active) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Unable to load Google reCAPTCHA verification.',
          );
        }
      });

    return () => {
      active = false;
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetKey > 0 && widgetIdRef.current !== null && window.grecaptcha) {
      try {
        window.grecaptcha.reset(widgetIdRef.current);
      } catch {
        // Ignore reset failure if widget was unmounted
      }
    }
  }, [resetKey]);

  return (
    <div className="space-y-2">
      <div ref={containerRef} className="min-h-[78px]" />
      {loadError && (
        <p className="text-xs font-medium text-rose-700" role="alert">
          {loadError}
        </p>
      )}
    </div>
  );
}

import { createContext, useCallback, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';

interface RouterContextValue {
  pathname: string;
  search: string;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouterContextValue>({
  pathname: '/',
  search: '',
  navigate: () => {},
});

function normalizeRouterPathname(pathname: string): string {
  if (!pathname) return '/';
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : '/';
}

export function RouterProvider({
  children,
  initialPathname = '/',
  initialSearch = '',
}: {
  children: ReactNode;
  initialPathname?: string;
  initialSearch?: string;
}) {
  const [locationState, setLocationState] = useState(() => ({
    pathname: normalizeRouterPathname(
      typeof window !== 'undefined' ? window.location.pathname || '/' : initialPathname || '/',
    ),
    search: typeof window !== 'undefined' ? window.location.search || '' : initialSearch || '',
  }));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setLocationState({
        pathname: normalizeRouterPathname(window.location.pathname || '/'),
        search: window.location.search || '',
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    if (typeof window === 'undefined') return;
    if (to.startsWith('http://') || to.startsWith('https://')) {
      if (options?.replace) {
        window.location.replace(to);
      } else {
        window.location.assign(to);
      }
      return;
    }
    const url = new URL(to, window.location.origin);
    const normalizedPath = normalizeRouterPathname(url.pathname);
    if (options?.replace) {
      window.history.replaceState({}, '', `${normalizedPath}${url.search}`);
    } else {
      window.history.pushState({}, '', `${normalizedPath}${url.search}`);
    }
    setLocationState({
      pathname: normalizedPath,
      search: url.search || '',
    });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return (
    <RouterContext.Provider
      value={{
        pathname: locationState.pathname,
        search: locationState.search,
        navigate,
      }}
    >
      {children}
    </RouterContext.Provider>
  );
}

export function useRouter() {
  return useContext(RouterContext);
}

export function Link({
  to,
  className = '',
  children,
  onClick,
  ariaLabel,
  ariaCurrent,
  style,
}: {
  to: string;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
  ariaCurrent?: 'page' | 'step' | 'location' | 'date' | 'time' | 'true' | 'false';
  style?: CSSProperties;
}) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      aria-label={ariaLabel}
      aria-current={ariaCurrent}
      className={className}
      style={style}
      onClick={(e) => {
        if (
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey ||
          e.button !== 0
        ) {
          return;
        }
        e.preventDefault();
        onClick?.();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

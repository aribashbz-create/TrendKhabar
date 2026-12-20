import { renderToString } from 'react-dom/server';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { PublicNewsApp } from './components/PublicNewsApp.tsx';
import { PublicRuntimeProvider } from './lib/publicRuntime.tsx';
import { RouterProvider } from './lib/router.tsx';
import { SsrDataProvider, type SsrPayload } from './lib/ssrContext.tsx';

export function renderPublicAppHtml(payload: SsrPayload): string {
  return renderToString(
    <ErrorBoundary>
      <SsrDataProvider value={payload}>
        <PublicRuntimeProvider value={{}}>
          <RouterProvider initialPathname={payload.pathname} initialSearch={payload.search}>
            <PublicNewsApp pathname={payload.pathname} bootstrap={payload.bootstrap} />
          </RouterProvider>
        </PublicRuntimeProvider>
      </SsrDataProvider>
    </ErrorBoundary>,
  );
}

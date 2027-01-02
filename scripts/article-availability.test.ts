import assert from 'node:assert/strict';
import { checkCanonicalArticleAvailability } from '../src/lib/articleAvailability.ts';

const canonicalUrl = 'https://www.trendkhabar.com/post/example-article';
const html = `<!doctype html>
<html><head>
  <link rel="canonical" href="${canonicalUrl}" />
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"NewsArticle","headline":"Example Article","mainEntityOfPage":{"@type":"WebPage","@id":"${canonicalUrl}"}}</script>
</head><body><main><article><h1>Example Article</h1><p>${'Verified article content. '.repeat(8)}</p></article></main></body></html>`;

function mockResponse(status: number, body = html): typeof fetch {
  return (async () =>
    new Response(body, {
      status,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })) as typeof fetch;
}

async function main() {
  const available = await checkCanonicalArticleAvailability(
    canonicalUrl,
    'Example Article',
    mockResponse(200),
  );
  assert.equal(available.state, 'available');
  assert.equal(available.httpStatus, 200);

  const unavailable = await checkCanonicalArticleAvailability(
    canonicalUrl,
    'Example Article',
    mockResponse(503, 'Service unavailable'),
  );
  assert.equal(unavailable.state, 'critical');
  assert.equal(unavailable.httpStatus, 503);

  const serverError = await checkCanonicalArticleAvailability(
    canonicalUrl,
    'Example Article',
    mockResponse(500, 'Server error'),
  );
  assert.equal(serverError.state, 'critical');

  const invalidContent = await checkCanonicalArticleAvailability(
    canonicalUrl,
    'Example Article',
    mockResponse(200, '<html><body><main>Application shell only</main></body></html>'),
  );
  assert.equal(invalidContent.state, 'critical');

  const rateLimited = await checkCanonicalArticleAvailability(
    canonicalUrl,
    'Example Article',
    mockResponse(429),
  );
  assert.equal(rateLimited.state, 'unverified');

  console.log('PASS: canonical article availability checks');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

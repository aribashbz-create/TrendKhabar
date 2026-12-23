/**
 * Secure local Google OAuth 2.0 setup script for TrendKhabar GA4 & Search Console.
 *
 * Uses a temporary localhost callback server, cryptographically random CSRF state,
 * PKCE (S256), access_type=offline, and prompt=consent to obtain a refresh token
 * strictly for:
 *   - https://www.googleapis.com/auth/analytics.readonly
 *   - https://www.googleapis.com/auth/webmasters
 *
 * Credentials are saved ONLY to a Git-ignored local file with mode 0600:
 *   .google-oauth-credentials.local.json
 * Private secrets and tokens are NEVER printed to stdout or logs.
 *
 * Usage:
 *   GOOGLE_OAUTH_CLIENT_ID="..." GOOGLE_OAUTH_CLIENT_SECRET="..." npx tsx scripts/google-oauth-setup.ts
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  GOOGLE_OAUTH_SCOPES,
  buildGoogleOAuthAuthorizationUrl,
  exchangeGoogleOAuthCode,
  generateOAuthStateToken,
  generatePkcePair,
} from '../server/googleAnalyticsGsc.ts';

const OUTPUT_FILE = path.resolve(process.cwd(), '.google-oauth-credentials.local.json');
const CALLBACK_HOST = '127.0.0.1';
const CALLBACK_PATH = '/oauth2callback';
const CALLBACK_PORT = Number(process.env['OAUTH_SETUP_PORT'] || 53682);
const TIMEOUT_MS = 5 * 60 * 1000;

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

async function main() {
  const clientId = (process.env['GOOGLE_OAUTH_CLIENT_ID'] || '').trim();
  const clientSecret = (process.env['GOOGLE_OAUTH_CLIENT_SECRET'] || '').trim();

  if (!clientId || !clientSecret) {
    console.error(
      'Missing required environment variables.\n' +
      'Provide GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in your shell before running this script.',
    );
    process.exitCode = 1;
    return;
  }

  if (!Number.isInteger(CALLBACK_PORT) || CALLBACK_PORT < 1024 || CALLBACK_PORT > 65535) {
    console.error('OAUTH_SETUP_PORT must be an integer between 1024 and 65535.');
    process.exitCode = 1;
    return;
  }

  const redirectUri = `http://${CALLBACK_HOST}:${CALLBACK_PORT}${CALLBACK_PATH}`;
  const expectedState = generateOAuthStateToken();
  const pkce = await generatePkcePair();
  const authUrl = buildGoogleOAuthAuthorizationUrl({
    clientId,
    redirectUri,
    state: expectedState,
    codeChallenge: pkce.codeChallenge,
    scopes: GOOGLE_OAUTH_SCOPES,
    prompt: 'consent',
  });

  console.log('TrendKhabar Google OAuth 2.0 Local Setup');
  console.log('----------------------------------------');
  console.log(`Temporary callback URI: ${redirectUri}`);
  console.log('Ensure this exact redirect URI is registered on your Google OAuth 2.0 Client (if using a Web application client).');
  console.log(`Requested scopes: ${GOOGLE_OAUTH_SCOPES.join(' ')}`);
  console.log('\nOpen this URL in your browser and approve access:\n');
  console.log(authUrl);
  console.log('\nWaiting for callback on localhost (timeout: 5 minutes)...');

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close(() => {
        if (err) reject(err);
        else resolve();
      });
    };

    const server = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url || '/', `http://${CALLBACK_HOST}:${CALLBACK_PORT}`);
      if (reqUrl.pathname !== CALLBACK_PATH) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found.');
        return;
      }

      const oauthError = reqUrl.searchParams.get('error');
      const code = reqUrl.searchParams.get('code') || '';
      const receivedState = reqUrl.searchParams.get('state') || '';

      if (oauthError) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body><h2>Authorization denied</h2><p>You can close this tab and retry.</p></body></html>');
        finish(new Error(`Google authorization returned an error: ${oauthError}`));
        return;
      }

      if (!code || !receivedState || !timingSafeEqualString(receivedState, expectedState)) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body><h2>Invalid state</h2><p>CSRF state validation failed. Close this tab and re-run the script.</p></body></html>');
        finish(new Error('OAuth state validation failed.'));
        return;
      }

      try {
        const exchanged = await exchangeGoogleOAuthCode({
          clientId,
          clientSecret,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
        });

        if (!exchanged.refreshToken) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<!doctype html><html><body><h2>No refresh token received</h2>' +
            '<p>Revoke existing access for this app in your Google Account permissions, then re-run this script.</p></body></html>',
          );
          finish(
            new Error(
              'Google did not return a refresh_token. Ensure prompt=consent and access_type=offline are honored, or revoke prior app access and retry.',
            ),
          );
          return;
        }

        const payload = {
          GOOGLE_OAUTH_CLIENT_ID: clientId,
          GOOGLE_OAUTH_CLIENT_SECRET: clientSecret,
          GOOGLE_OAUTH_REFRESH_TOKEN: exchanged.refreshToken,
          scopes: (exchanged.scope || GOOGLE_OAUTH_SCOPES.join(' ')).split(/\s+/).filter(Boolean),
          obtainedAt: new Date().toISOString(),
        };

        fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        });
        try {
          fs.chmodSync(OUTPUT_FILE, 0o600);
        } catch {
          // Ignore chmod failures on filesystems that do not support POSIX modes.
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html><body><h2>Success</h2>' +
          '<p>OAuth credentials were saved locally. You can close this tab.</p></body></html>',
        );
        console.log(`\nCredentials saved securely (not printed) to: ${OUTPUT_FILE}`);
        console.log('Next step: upload the three values to Cloudflare Pages Production Secrets, then delete the local file.');
        finish();
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body><h2>Token exchange failed</h2><p>Check the terminal output for details.</p></body></html>');
        finish(err instanceof Error ? err : new Error('Token exchange failed.'));
      }
    });

    const timer = setTimeout(() => {
      finish(new Error('Timed out waiting for OAuth callback.'));
    }, TIMEOUT_MS);

    server.on('error', (err) => finish(err));
    server.listen(CALLBACK_PORT, CALLBACK_HOST);
  });
}

main().catch((err) => {
  console.error('OAuth setup failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

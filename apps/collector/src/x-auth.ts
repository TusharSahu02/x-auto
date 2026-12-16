import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { buildAuthUrl, exchangeCode, generatePkce } from './x/oauth.js';
import { FileTokenStore } from './x/tokens.js';

/** One-time login. Run it while signed in to your MAIN X account in the browser: this is the account that will post. */
const REDIRECT = 'http://127.0.0.1:8123/callback';

async function main() {
  const clientId = process.env.X_CLIENT_ID;
  if (!clientId) {
    console.error('Set X_CLIENT_ID in .env first (X developer portal > your app > Keys and tokens > OAuth 2.0 Client ID).');
    process.exit(1);
  }
  const { verifier, challenge } = generatePkce();
  const state = randomBytes(16).toString('hex');
  const url = buildAuthUrl({ clientId, redirectUri: REDIRECT, state, challenge });

  console.log(`\n1. Make sure the browser is signed in to the account that should POST (your main account).\n2. Open this link and approve:\n\n${url}\n\nWaiting on ${REDIRECT} ...`);

  const code = await new Promise<string>((resolveCode, reject) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', REDIRECT);
      if (u.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const ok = u.searchParams.get('state') === state && !!u.searchParams.get('code');
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/plain' }).end(ok ? 'Authorized. You can close this tab.' : 'Invalid response. Run npm run x-auth again.');
      server.close();
      if (ok) resolveCode(u.searchParams.get('code') as string);
      else reject(new Error(`Authorization failed: ${u.searchParams.get('error_description') ?? u.searchParams.get('error') ?? 'state mismatch'}`));
    });
    server.listen(8123, '127.0.0.1');
    setTimeout(() => {
      server.close();
      reject(new Error('Timed out after 5 minutes'));
    }, 300_000).unref();
  });

  const tokens = await exchangeCode(code, verifier, REDIRECT, { clientId, clientSecret: process.env.X_CLIENT_SECRET });
  await new FileTokenStore(resolve(process.cwd(), process.env.X_TOKEN_FILE ?? '.x-tokens.json')).save(tokens);

  try {
    const me = await fetch('https://api.x.com/2/users/me', { headers: { Authorization: `Bearer ${tokens.accessToken}` } });
    const j = (await me.json()) as { data?: { username?: string } };
    console.log(j.data?.username ? `\nAuthorized as @${j.data.username}. This is the account that will post. If that is wrong, run this again.` : '\nTokens saved (could not read the account name).');
  } catch {
    console.log('\nTokens saved (could not read the account name).');
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

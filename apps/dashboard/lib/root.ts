import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

let cachedRoot: string | null = null;
let envLoaded = false;

/** Repo root that holds config.yaml, queue.db, style.md and .env. Works from apps/dashboard or repo root. */
export function projectRoot(): string {
  if (cachedRoot) return cachedRoot;
  const candidates = [process.env.X_AUTO_ROOT, process.cwd(), resolve(process.cwd(), '../..'), resolve(process.cwd(), '..')];
  for (const c of candidates) {
    if (c && existsSync(resolve(c, 'config.yaml')) && existsSync(resolve(c, 'package.json'))) {
      cachedRoot = resolve(c);
      return cachedRoot;
    }
  }
  throw new Error('Could not find the x-auto project root (config.yaml). Run the dashboard from the repo.');
}

/** Load the repo-root .env once (Next only auto-loads apps/dashboard/.env). */
export function loadRootEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  try {
    const envPath = resolve(projectRoot(), '.env');
    if (existsSync(envPath)) process.loadEnvFile(envPath);
  } catch (err) {
    console.error(`Could not load .env: ${(err as Error).message}`);
  }
}

/** Read an env var after making sure the root .env is loaded. */
export function env(name: string): string | undefined {
  loadRootEnv();
  return process.env[name];
}

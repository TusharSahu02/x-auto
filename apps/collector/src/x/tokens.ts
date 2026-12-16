import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Tokens } from './oauth.js';

export interface TokenStore {
  load(): Promise<Tokens | null>;
  save(t: Tokens): Promise<void>;
}

/** Tokens live in a git-ignored JSON file with owner-only permissions. Never log its contents. */
export class FileTokenStore implements TokenStore {
  constructor(private readonly path: string) {}

  async load(): Promise<Tokens | null> {
    if (!existsSync(this.path)) return null;
    try {
      const t = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<Tokens>;
      return t.accessToken && t.refreshToken && typeof t.expiresAt === 'number' ? (t as Tokens) : null;
    } catch {
      return null;
    }
  }

  async save(t: Tokens): Promise<void> {
    writeFileSync(this.path, JSON.stringify(t), { mode: 0o600 });
  }
}

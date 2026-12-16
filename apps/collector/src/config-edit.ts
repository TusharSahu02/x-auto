import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseDocument, type Document } from 'yaml';
import { handleFromUrl, parseConfig } from '@x-auto/shared';

export type SourceKind = 'x_profiles' | 'reddit_users';

export interface SourcePatch {
  enabled?: boolean;
  instructions?: string;
  weight?: number;
  min_likes?: number | null;
}

/**
 * Edit config.yaml in place: comments and layout are kept, and the result must pass the full config
 * schema or nothing is written (so a bad form value can never break the bot).
 */
export function editConfigFile(path: string, mutate: (doc: Document) => void): void {
  const doc = parseDocument(readFileSync(path, 'utf8'));
  mutate(doc);
  parseConfig(doc.toJS()); // throws ConfigError with readable messages
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, String(doc));
  renameSync(tmp, path);
}

type Raw = string | { url: string; [k: string]: unknown };

function items(doc: Document, kind: SourceKind): Raw[] {
  const v = doc.getIn(['sources', kind]);
  const js = v && typeof (v as { toJSON?: () => unknown }).toJSON === 'function' ? (v as { toJSON: () => unknown }).toJSON() : v;
  return Array.isArray(js) ? (js as Raw[]) : [];
}

const urlOf = (r: Raw): string => (typeof r === 'string' ? r : r.url);

function indexOf(doc: Document, kind: SourceKind, url: string): number {
  const h = handleFromUrl(url);
  return items(doc, kind).findIndex((r) => handleFromUrl(urlOf(r)) === h);
}

export function addSource(doc: Document, kind: SourceKind, url: string, patch: SourcePatch = {}): boolean {
  if (indexOf(doc, kind, url) >= 0) return false;
  const extra = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  doc.addIn(['sources', kind], Object.keys(extra).length ? doc.createNode({ url, ...extra }) : url);
  return true;
}

export function removeSource(doc: Document, kind: SourceKind, url: string): boolean {
  const i = indexOf(doc, kind, url);
  if (i < 0) return false;
  doc.deleteIn(['sources', kind, i]);
  return true;
}

export function updateSource(doc: Document, kind: SourceKind, url: string, patch: SourcePatch): boolean {
  const i = indexOf(doc, kind, url);
  if (i < 0) return false;
  const cur = items(doc, kind)[i] as Raw;
  const obj: Record<string, unknown> = typeof cur === 'string' ? { url: cur } : { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null || v === '') delete obj[k];
    else obj[k] = v;
  }
  if (obj.enabled === true) delete obj.enabled; // default
  if (obj.weight === 1) delete obj.weight;
  doc.setIn(['sources', kind, i], Object.keys(obj).length === 1 ? obj.url : doc.createNode(obj));
  return true;
}

export function addSubreddit(doc: Document, name: string): boolean {
  const clean = name.replace(/^\/?r\//, '').trim();
  const cur = doc.getIn(['sources', 'subreddits']);
  const list = cur && typeof (cur as { toJSON?: () => unknown }).toJSON === 'function' ? ((cur as { toJSON: () => unknown }).toJSON() as string[]) : [];
  if (list.some((s) => s.toLowerCase() === clean.toLowerCase())) return false;
  doc.addIn(['sources', 'subreddits'], clean);
  return true;
}

export function removeSubreddit(doc: Document, name: string): boolean {
  const cur = doc.getIn(['sources', 'subreddits']);
  const list = cur && typeof (cur as { toJSON?: () => unknown }).toJSON === 'function' ? ((cur as { toJSON: () => unknown }).toJSON() as string[]) : [];
  const i = list.findIndex((s) => s.toLowerCase() === name.toLowerCase());
  if (i < 0) return false;
  doc.deleteIn(['sources', 'subreddits', i]);
  return true;
}

export function setValue(doc: Document, path: string[], value: unknown): void {
  doc.setIn(path, Array.isArray(value) ? doc.createNode(value) : value);
}

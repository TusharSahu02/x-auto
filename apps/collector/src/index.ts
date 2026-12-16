import 'dotenv/config';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pino from 'pino';
import { handleFromUrl, loadConfig } from '@x-auto/shared';
import { llmFromEnv } from './llm/client.js';
import { loadStyle, rewriteBatch } from './pipeline/rewrite.js';
import { SeenStore } from './pipeline/dedupe.js';
import { runCollector, type SourceName } from './run.js';

const SOURCES: SourceName[] = ['reddit', 'hn', 'github', 'x'];

function parseArgs(argv: string[]) {
  const args = { live: false, rewrite: false, source: undefined as SourceName | undefined, config: undefined as string | undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const next = () => argv[++i];
    if (a === '--live') args.live = true;
    else if (a === '--rewrite') args.rewrite = true;
    else if (a === '--source' || a.startsWith('--source=')) {
      const v = a.includes('=') ? a.split('=')[1] : next();
      if (!SOURCES.includes(v as SourceName)) throw new Error(`--source must be one of: ${SOURCES.join(', ')}`);
      args.source = v as SourceName;
    } else if (a === '--config' || a.startsWith('--config=')) {
      args.config = a.includes('=') ? a.split('=')[1] : next();
    } else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

async function main() {
  const log = pino({ level: process.env.LOG_LEVEL ?? 'info' }, pino.destination(2));
  const args = parseArgs(process.argv.slice(2));
  const live = args.live || process.env.DRY_RUN === 'false';

  const root = process.cwd();
  const configPath = resolve(root, args.config ?? (existsSync(resolve(root, 'config.yaml')) ? 'config.yaml' : 'config.example.yaml'));
  if (configPath.endsWith('config.example.yaml')) log.warn('config.yaml not found, using config.example.yaml');
  const cfg = loadConfig(configPath);

  const store = new SeenStore(resolve(root, 'collector-cache.db'));
  try {
    const { ranked, summary } = await runCollector(cfg, { store, env: process.env, only: args.source, log });

    console.log(`\nMode: ${live ? 'LIVE' : 'DRY-RUN'} · config: ${configPath}\n`);
    console.table(
      ranked.map((r, i) => ({
        '#': i + 1,
        src: r.post.platform,
        by: r.post.authorHandle.slice(0, 18),
        score: Number(r.score.toFixed(3)),
        eng: Math.round(r.engagement),
        'age(h)': Number(r.ageHours.toFixed(1)),
        links: r.post.links?.length ?? 0,
        text: r.post.text.replace(/\s+/g, ' ').slice(0, 70),
      })),
    );
    ranked.forEach((r, i) => {
      if (r.post.links?.length) console.log(`  #${i + 1} -> ${r.post.links.join('  |  ')}`);
    });
    console.log('\nSources:');
    for (const s of summary.sources) console.log(`  ${s.source.padEnd(7)} ${s.status.padEnd(8)} fetched=${s.fetched}${s.note ? `  (${s.note})` : ''}`);
    console.log(
      `\nfetched ${summary.fetched} -> filtered ${summary.afterFilter} -> deduped ${summary.afterDedupe} -> link gate dropped ${summary.linkGateDropped} -> kept ${summary.kept}`,
    );

    if (args.rewrite) {
      const llm = llmFromEnv(process.env);
      if (!llm) {
        console.log('\n--rewrite needs LLM_API_KEY (and optionally LLM_BASE_URL / LLM_MODEL) in .env');
      } else {
        const style = loadStyle(resolve(root, cfg.rewrite.style_file));
        if (style.linkOnlyExamples > 0) {
          log.warn(`style.md has ${style.linkOnlyExamples} example post(s) that are links only; paste their text so the LLM can learn your voice`);
        }
        if (style.isTemplate) log.warn('style.md still contains template placeholders; drafts will sound generic');
        const instr = new Map<string, string>();
        for (const e of [...cfg.sources.x_profiles, ...cfg.sources.reddit_users]) {
          if (e.instructions) instr.set(handleFromUrl(e.url), e.instructions);
        }
        const { drafts, rejected } = await rewriteBatch(ranked, {
          llm,
          style,
          cfg: cfg.rewrite,
          niche: cfg.audience ?? cfg.niche,
          minRelevance: cfg.filters.min_relevance,
          instructionsFor: (p) => instr.get(p.authorHandle.toLowerCase()),
        });
        console.log(`\nDrafts (${drafts.length}) - preview only, nothing is posted:\n`);
        drafts.forEach((d, i) => console.log(`#${i + 1} [${d.platform}] relevance=${d.relevance ?? '-'}\n${d.text}\n`));
        if (rejected.length) {
          console.log(`Rejected (${rejected.length}):`);
          for (const r of rejected) console.log(`  - ${r.post.platform}:${r.post.sourceId} ${r.reason}`);
        }
      }
    }

    if (live) {
      console.log('\n--live: pushing to the Worker is not implemented yet (M4). Nothing was pushed or marked as seen.');
    } else {
      console.log('\nDry run: nothing pushed, nothing marked as seen.');
    }
    // All sources failed (none ok, at least one failed) -> non-zero exit
    const ok = summary.sources.some((s) => s.status === 'ok');
    const failed = summary.sources.some((s) => s.status === 'failed');
    if (!ok && failed) process.exitCode = 1;
  } finally {
    store.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { ConfigError, loadConfig, parseConfig } from '../src/index.js';

const repoRoot = resolve(__dirname, '../../..');

describe('config validation', () => {
  it('loads config.example.yaml', () => {
    const cfg = loadConfig(resolve(repoRoot, 'config.example.yaml'));
    expect(cfg.niche.length).toBeGreaterThan(0);
    expect(cfg.schedule.timezone).toBe('Asia/Kolkata');
    expect(cfg.posting.require_approval).toBe(true);
  });

  it('normalizes plain URLs and objects in x_profiles', () => {
    const cfg = parseConfig({
      niche: 'tech',
      sources: {
        x_profiles: ['https://x.com/a', { url: 'https://x.com/b', instructions: 'punchy', weight: 2 }],
      },
    });
    expect(cfg.sources.x_profiles[0]).toEqual({ url: 'https://x.com/a', weight: 1, enabled: true });
    expect(cfg.sources.x_profiles[1]?.weight).toBe(2);
    expect(cfg.sources.x_profiles[1]?.instructions).toBe('punchy');
  });

  it('applies safe defaults (approval on, cap 14/day)', () => {
    const cfg = parseConfig({ niche: 'tech' });
    expect(cfg.posting.require_approval).toBe(true);
    expect(cfg.posting.max_per_day).toBe(14);
    expect(cfg.image.mode).toBe('none');
  });

  it('refuses to disable owner approval (auto-posting is not supported)', () => {
    expect(() => parseConfig({ niche: 'tech', posting: { require_approval: false } })).toThrow(/approval/);
  });

  it('fails when niche is missing', () => {
    expect(() => parseConfig({})).toThrow(ConfigError);
  });

  it('fails on a bad profile URL', () => {
    expect(() => parseConfig({ niche: 'tech', sources: { x_profiles: ['not-a-url'] } })).toThrow(
      /x_profiles/,
    );
  });

  it('fails on a bad time string', () => {
    expect(() => parseConfig({ niche: 'tech', schedule: { roundup_time: '9pm' } })).toThrow(
      /roundup_time/,
    );
  });

  it('fails on a missing file', () => {
    expect(() => loadConfig('/nonexistent/config.yaml')).toThrow(/Cannot read config file/);
  });
});

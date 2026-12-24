import type { Config } from '@x-auto/shared';

export type QueueStatus = 'pending_approval' | 'approved' | 'posted' | 'rejected' | 'expired' | 'failed';

export interface QueueItemView {
  id: number;
  platform: string;
  sourceId: string;
  sourceUrl: string;
  sourceHandle: string;
  text: string;
  links: string[];
  score: number;
  status: QueueStatus;
  telegramMessageId: number | null;
  tweetId: string | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  approvedAt: string | null;
  postedAt: string | null;
  expiresAt: string;
}

export interface LastRun {
  at: string;
  ok: boolean;
  output: string;
}

export interface DashboardState {
  now: string;
  root: string;
  configPath: string;
  configError: string | null;
  config: Config | null;
  style: string;
  queue: {
    pending: QueueItemView[];
    approved: QueueItemView[];
    recent: QueueItemView[];
  };
  counts: Record<string, number>;
  paused: boolean;
  backoffUntil: string | null;
  lastPostedAt: string | null;
  lastRun: LastRun | null;
  running: boolean;
  health: {
    llm: boolean;
    telegram: boolean;
    xAuth: boolean;
    reddit: boolean;
  };
}

export interface ActionResult {
  ok: boolean;
  message?: string;
  error?: string;
  state?: DashboardState;
}

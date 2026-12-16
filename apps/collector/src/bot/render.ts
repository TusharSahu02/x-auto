import { tweetLength } from '@x-auto/shared';
import type { QueueItem } from '../queue/store.js';
import type { Button } from '../telegram/api.js';

export const DEFAULT_NOTE = 'Tap Approve to queue it for posting. Reply to this message with new text to edit it.';

export function renderDraft(item: QueueItem, note: string = DEFAULT_NOTE): string {
  const len = tweetLength(item.text);
  return [
    `📝 Draft #${item.id}  (score ${item.score.toFixed(3)})`,
    '',
    item.text,
    '',
    `Source: ${item.sourceUrl}`,
    `Length: ${len}/280${len > 280 ? '  ⚠️ too long' : ''}`,
    '',
    note,
  ].join('\n');
}

export function draftKeyboard(id: number): Button[][] {
  return [
    [
      { text: '✅ Approve', callback_data: `a:${id}` },
      { text: '❌ Reject', callback_data: `r:${id}` },
    ],
  ];
}

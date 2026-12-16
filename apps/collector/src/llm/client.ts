export type Fetcher = typeof fetch;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmClient {
  complete(messages: ChatMessage[], opts?: { temperature?: number; maxTokens?: number }): Promise<string>;
}

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: Fetcher;
}

/** Works with DeepSeek, OpenAI, Gemini's OpenAI-compatible endpoint, Groq, OpenRouter, etc. */
export class OpenAiCompatibleClient implements LlmClient {
  constructor(private readonly o: OpenAiCompatibleOptions) {}

  async complete(
    messages: ChatMessage[],
    opts: { temperature?: number; maxTokens?: number } = {},
  ): Promise<string> {
    const f = this.o.fetch ?? fetch;
    const res = await f(`${this.o.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.o.apiKey}` },
      body: JSON.stringify({
        model: this.o.model,
        messages,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 400,
      }),
    });
    if (!res.ok) throw new Error(`LLM request failed: ${res.status}`);
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error('LLM response had no content');
    return content;
  }
}

/** Build a client from env vars, or null when no key is configured. */
export function llmFromEnv(env: Record<string, string | undefined>, fetchImpl?: Fetcher): LlmClient | null {
  if (!env.LLM_API_KEY) return null;
  return new OpenAiCompatibleClient({
    apiKey: env.LLM_API_KEY,
    baseUrl: env.LLM_BASE_URL || 'https://api.deepseek.com',
    model: env.LLM_MODEL || 'deepseek-chat',
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

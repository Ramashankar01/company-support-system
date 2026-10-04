/**
 * AI provider port. The rest of the platform talks to AIProvider only; vendors are adapters behind it.
 * Today one adapter covers every OpenAI-compatible endpoint (Groq, OpenAI, OpenRouter, Ollama, custom).
 * Native Anthropic/Gemini adapters can be added by implementing the same interface.
 */
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface CompletionRequest { messages: ChatMessage[]; temperature: number; maxTokens: number; json?: boolean }
export interface CompletionResult { text: string; promptTokens: number; completionTokens: number; model: string }
export interface EmbeddingResult { vectors: number[][]; promptTokens: number; model: string }
export interface AIProvider {
  readonly id: string;
  complete(req: CompletionRequest): Promise<CompletionResult>;
  /** Optional: not every vendor offers embeddings (Groq does not). */
  embed?(texts: string[]): Promise<EmbeddingResult>;
}

export class AiProviderError extends Error {
  constructor(message: string, public status?: number) { super(message); this.name = 'AiProviderError'; }
}

export type AiFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string>;
}>;

export interface OpenAICompatibleOptions {
  id: string; baseUrl: string; model: string; apiKey?: string | null; fetchFn?: AiFetch; timeoutMs?: number; embeddingModel?: string | null;
  /** Called with the destination before every request (e.g. to refuse hosts that resolve to private addresses). */
  guard?: (url: string) => Promise<void>;
}

export class OpenAICompatibleProvider implements AIProvider {
  readonly id: string;
  private fetchFn: AiFetch;
  constructor(private o: OpenAICompatibleOptions) {
    this.id = o.id;
    this.fetchFn = o.fetchFn ?? (fetch as unknown as AiFetch);
  }

  /** Never put the API key in an error message, log line or response. */
  private scrub(s: string): string {
    const k = this.o.apiKey;
    return (k ? s.split(k).join('[redacted]') : s).slice(0, 300);
  }

  async embed(texts: string[]): Promise<EmbeddingResult> { await this.o.guard?.(this.o.baseUrl); return embedWith(this.o, this.fetchFn, (s) => this.scrub(s), texts); }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const groq = this.o.id === 'groq';
    const body: Record<string, unknown> = {
      model: this.o.model, messages: req.messages, temperature: req.temperature,
      ...(groq ? { max_completion_tokens: req.maxTokens } : { max_tokens: req.maxTokens }),
      ...(req.json ? { response_format: { type: 'json_object' } } : {}),
      // Reasoning models on Groq spend completion tokens thinking; keep it short for latency and cost.
      ...(groq && /gpt-oss/i.test(this.o.model) ? { reasoning_effort: 'low' } : {}),
    };
    await this.o.guard?.(this.o.baseUrl);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs ?? 30_000);
    try {
      const res = await this.fetchFn(`${this.o.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST', signal: ctl.signal, body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}) },
      });
      if (!res.ok) {
        let detail = '';
        try { detail = ((await res.json()) as { error?: { message?: string } })?.error?.message ?? ''; } catch { /* non-JSON error body */ }
        throw new AiProviderError(this.scrub(`Provider returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`), res.status);
      }
      const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; model?: string };
      const text = data.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new AiProviderError('Provider returned an empty response');
      return { text, promptTokens: data.usage?.prompt_tokens ?? 0, completionTokens: data.usage?.completion_tokens ?? 0, model: data.model ?? this.o.model };
    } catch (e) {
      if (e instanceof AiProviderError) throw e;
      const aborted = (e as Error).name === 'AbortError';
      throw new AiProviderError(aborted ? 'Provider timed out' : this.scrub(`Provider request failed: ${(e as Error).message}`));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** POST {baseUrl}/embeddings on an OpenAI-compatible server. */
async function embedWith(o: OpenAICompatibleOptions, fetchFn: AiFetch, scrub: (s: string) => string, texts: string[]): Promise<EmbeddingResult> {
  if (!o.embeddingModel) throw new AiProviderError('No embedding model is configured');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 30_000);
  try {
    const res = await fetchFn(`${o.baseUrl.replace(/\/+$/, '')}/embeddings`, {
      method: 'POST', signal: ctl.signal, body: JSON.stringify({ model: o.embeddingModel, input: texts }),
      headers: { 'content-type': 'application/json', ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}) },
    });
    if (!res.ok) {
      let detail = '';
      try { detail = ((await res.json()) as { error?: { message?: string } })?.error?.message ?? ''; } catch { /* non-JSON */ }
      throw new AiProviderError(scrub(`Embedding request returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`), res.status);
    }
    const data = (await res.json()) as { data?: { index?: number; embedding?: number[] }[]; usage?: { prompt_tokens?: number }; model?: string };
    const rows = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (rows.length !== texts.length || rows.some((r) => !Array.isArray(r.embedding) || r.embedding.length === 0)) throw new AiProviderError('Provider returned malformed embeddings');
    return { vectors: rows.map((r) => r.embedding as number[]), promptTokens: data.usage?.prompt_tokens ?? 0, model: data.model ?? o.embeddingModel };
  } catch (e) {
    if (e instanceof AiProviderError) throw e;
    throw new AiProviderError((e as Error).name === 'AbortError' ? 'Embedding request timed out' : scrub(`Embedding request failed: ${(e as Error).message}`));
  } finally {
    clearTimeout(timer);
  }
}

/** Models sometimes wrap JSON in code fences or add prose. Extract the first balanced object. */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  if (start < 0) throw new AiProviderError('Model did not return JSON');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(cleaned.slice(start, i + 1)); } catch { throw new AiProviderError('Model returned malformed JSON'); }
    }
  }
  throw new AiProviderError('Model returned truncated JSON');
}

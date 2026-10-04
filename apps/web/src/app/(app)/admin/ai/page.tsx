'use client';
import { useState, type FormEvent } from 'react';
import { KeyRound, Sparkles, Trash2, Undo2 } from 'lucide-react';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Alert, EmptyState, LoadError, PageHead, PageLoading, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

interface Preset { label: string; baseUrl: string; needsKey: boolean }
interface AiView {
  enabled: boolean; provider: string; model: string | null; embeddingModel: string | null; baseUrl: string | null; temperature: number; maxTokens: number; systemPrompt: string | null;
  features: string[]; riskThreshold: number; autoAnalyze: boolean; hasApiKey: boolean; usingPlatformKey: boolean; platformDefaultModel: string | null;
  presets: Record<string, Preset>; availableFeatures: string[];
}
interface Usage { feature: string; calls: number; failures: number; promptTokens: number; completionTokens: number }

const FEATURE_LABELS: Record<string, string> = {
  sentiment: 'Sentiment analysis', classification: 'Ticket classification (category, department)', priority: 'Priority suggestion',
  escalation_risk: 'Escalation risk prediction', summary: 'Ticket summaries', suggested_reply: 'Suggested replies',
  knowledge_search: 'Knowledge base answers and reply grounding',
};
/** What the usage log calls things (these are call types, not the feature switches above). */
const USAGE_LABELS: Record<string, string> = {
  analyze: 'Ticket analysis (mood, category, priority, risk, summary)', suggest_reply: 'Suggested replies', kb_answer: 'Knowledge base answers',
  embed: 'Knowledge index (embeddings)', test: 'Connection tests',
};
const prettify = (code: string) => { const s = code.replace(/[._-]+/g, ' ').trim(); return s ? s[0]!.toUpperCase() + s.slice(1) : code; };

const nf = new Intl.NumberFormat();
const fmtNum = (n: number) => nf.format(n);

/** Form values stay as the strings people typed; they are validated and parsed only when saving. */
interface Form {
  enabled: boolean; provider: string; model: string; embeddingModel: string; baseUrl: string; systemPrompt: string;
  temperature: string; maxTokens: string; riskThreshold: string; features: string[]; autoAnalyze: boolean;
}
const toForm = (s: AiView): Form => ({
  enabled: s.enabled, provider: s.provider, model: s.model ?? '', embeddingModel: s.embeddingModel ?? '', baseUrl: s.baseUrl ?? '', systemPrompt: s.systemPrompt ?? '',
  temperature: String(s.temperature), maxTokens: String(s.maxTokens), riskThreshold: String(s.riskThreshold), features: [...s.features], autoAnalyze: s.autoAnalyze,
});
const sameForm = (a: Form, b: Form) => (Object.keys(a) as (keyof Form)[]).every((k) => (k === 'features' ? [...a.features].sort().join() === [...b.features].sort().join() : a[k] === b[k]));

const toNumber = (s: string) => (s.trim() === '' ? NaN : Number(s));
function rangeProblem(raw: string, label: string, min: number, max: number, whole: boolean): string | null {
  const n = toNumber(raw);
  if (!Number.isFinite(n)) return `Enter a number for ${label}, between ${min} and ${max}.`;
  if (whole && !Number.isInteger(n)) return `${label} must be a whole number.`;
  if (n < min || n > max) return `${label} must be between ${min} and ${max}.`;
  return null;
}
function urlProblem(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (!/^https:\/\//i.test(s)) return 'The base URL must start with https://';
  try { if (!new URL(s).hostname) throw new Error('no host'); } catch { return 'Enter a complete address, for example https://api.example.com/v1'; }
  return null;
}

type Problems = Partial<Record<'baseUrl' | 'temperature' | 'maxTokens' | 'riskThreshold' | 'apiKey', string>>;
const FIELD_ID = { baseUrl: 'ai-url', temperature: 'ai-temp', maxTokens: 'ai-max', riskThreshold: 'ai-thr', apiKey: 'ai-key' } as const;

export default function AiSettings() {
  // Every hook of this page is called here, unconditionally. The form lives in a child that only mounts once the data exists.
  const load = useLoad(() => api<AiView>('/admin/ai'));
  const usage = useLoad(() => api<Usage[]>('/admin/ai/usage?days=30'));
  const initial = load.data?.data;

  if (!initial) {
    if (load.loading) return <PageLoading rows={5} />;
    return (
      <>
        <PageHead title="AI assistant" sub="Choose the provider and what the assistant may do." />
        <LoadError message={load.error ?? 'The AI settings could not be loaded.'} onRetry={load.reload} />
      </>
    );
  }
  return (
    <>
      <PageHead title="AI assistant" sub="Choose the provider and what the assistant may do. Check how much it is used." />
      <div className="narrow-col stack">
        <section className="card soft" aria-labelledby="ai-about">
          <h2 id="ai-about" className="row" style={{ gap: 8 }}><Sparkles size={16} aria-hidden />What the assistant does and does not do</h2>
          <p style={{ margin: 0 }}>
            When it is switched on, the assistant reads the text of a ticket (never email addresses or internal notes) and offers your team suggestions: the customer’s mood, a likely category and priority,
            how likely the ticket is to escalate, a short summary and a draft reply you can edit. It never replies to a customer, changes a ticket or closes anything by itself; a person reviews and decides
            every action. The one thing it can do on its own is raise a high-risk alert when a score passes your threshold.
          </p>
        </section>
        <AiForm initial={initial} onTested={usage.reload} />
        <UsageCard usage={usage} />
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ settings form */

function AiForm({ initial, onTested }: { initial: AiView; onTested: () => void }) {
  const ui = useUi();
  const { can } = useAuth();
  const [server, setServer] = useState<AiView>(initial);
  const [form, setForm] = useState<Form>(() => toForm(initial));
  const [apiKey, setApiKey] = useState('');
  const [keyMode, setKeyMode] = useState<'keep' | 'replace' | 'remove'>('keep');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [serverUrlError, setServerUrlError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | 'reindex' | null>(null);

  const preset = server.presets[form.provider];
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setForm((f) => ({ ...f, [k]: v })); setSaveError(null); };
  const touch = (k: string) => setTouched((t) => ({ ...t, [k]: true }));
  const toggle = (feat: string) => set('features', form.features.includes(feat) ? form.features.filter((x) => x !== feat) : [...form.features, feat]);

  const keyEntered = apiKey.trim() !== '';
  const problems: Problems = {
    baseUrl: urlProblem(form.baseUrl) ?? serverUrlError ?? undefined,
    temperature: rangeProblem(form.temperature, 'Temperature', 0, 1.5, false) ?? undefined,
    maxTokens: rangeProblem(form.maxTokens, 'Max tokens', 200, 8000, true) ?? undefined,
    riskThreshold: rangeProblem(form.riskThreshold, 'The risk threshold', 1, 100, true) ?? undefined,
    apiKey: server.hasApiKey && keyMode === 'replace' && !keyEntered ? 'Paste the new key, or choose Keep the saved key.' : undefined,
  };
  const shown = (k: keyof Problems) => (submitted || touched[k] ? problems[k] : undefined);
  const dirty = !sameForm(form, toForm(server)) || keyEntered || keyMode === 'remove';

  async function save(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true); setSaveError(null);
    // an earlier server refusal of the URL does not block a new attempt, so only the local checks count here
    const bad = (Object.keys(FIELD_ID) as (keyof Problems)[]).find((k) => (k === 'baseUrl' ? !!urlProblem(form.baseUrl) : !!problems[k]));
    if (bad) { document.getElementById(FIELD_ID[bad])?.focus(); return; }
    setBusy('save');
    const body = {
      enabled: form.enabled, provider: form.provider, model: form.model.trim() || null, embeddingModel: form.embeddingModel.trim() || null, baseUrl: form.baseUrl.trim() || null,
      temperature: Number(form.temperature), maxTokens: Number(form.maxTokens), systemPrompt: form.systemPrompt.trim() || null,
      features: form.features, riskThreshold: Number(form.riskThreshold), autoAnalyze: form.autoAnalyze,
      // the key is write-only: send it only when the admin typed a new one or asked to remove it, otherwise the stored key is kept
      ...(keyEntered ? { apiKey: apiKey.trim() } : keyMode === 'remove' ? { apiKey: '' } : {}),
    };
    try {
      const r = await api<AiView>('/admin/ai', { method: 'PUT', body });
      setServer(r.data); setForm(toForm(r.data)); setApiKey(''); setKeyMode('keep'); setTouched({}); setSubmitted(false); setServerUrlError(null);
      ui.ok('AI settings saved.');
    } catch (err) {
      const text = errorText(err);
      const aboutUrl = err instanceof ApiError && (err.details?.some((d) => d.path.includes('baseUrl')) || /\burl\b|host/i.test(err.message));
      if (aboutUrl) { setServerUrlError(text); document.getElementById(FIELD_ID.baseUrl)?.focus(); } else setSaveError(text);
      ui.err(aboutUrl ? 'The base URL was not accepted. See the message under the field.' : text);
    }
    setBusy(null);
  }

  async function test() {
    setBusy('test');
    try {
      const r = await api<{ model: string; latencyMs: number }>('/admin/ai/test', { method: 'POST', body: {} });
      ui.ok(`Connected to ${r.data.model} in ${fmtNum(r.data.latencyMs)} ms.`);
      onTested();
    } catch (err) { ui.err(`Connection test failed. ${errorText(err)}`); }
    setBusy(null);
  }

  async function reindex() {
    setBusy('reindex');
    try {
      const r = await api<{ articles: number; chunks: number; embedded: number; warnings: string[] }>('/admin/kb/reindex', { method: 'POST', body: {} });
      const d = r.data;
      const text = `Indexed ${fmtNum(d.articles)} article${d.articles === 1 ? '' : 's'} into ${fmtNum(d.chunks)} passage${d.chunks === 1 ? '' : 's'} (${fmtNum(d.embedded)} with embeddings).`;
      if (d.warnings.length) ui.info(`${text} ${d.warnings[0]}${d.warnings.length > 1 ? ` (and ${d.warnings.length - 1} more warning${d.warnings.length > 2 ? 's' : ''})` : ''}`);
      else ui.ok(text);
    } catch (err) { ui.err(`The knowledge index could not be rebuilt. ${errorText(err)}`); }
    setBusy(null);
  }

  const urlErr = shown('baseUrl');
  const idle = busy === null;
  const canUtilities = idle && server.enabled && !dirty;

  return (
    <>
      <form onSubmit={save} noValidate className="stack" aria-label="AI assistant settings">
        <section className="card">
          <label className="perm" style={{ marginTop: 0 }}>
            <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} aria-describedby="ai-enabled-hint" />
            <strong>Enable AI assistance for this organization</strong>
          </label>
          <div id="ai-enabled-hint" className="field-hint">Ticket text (without email addresses or internal notes) is sent to the provider you choose below.</div>
        </section>

        <section className="card" aria-labelledby="ai-provider-h">
          <h2 id="ai-provider-h">Provider</h2>
          <div className="form-grid">
            <div>
              <label htmlFor="ai-prov" style={{ marginTop: 0 }}>Provider</label>
              <select id="ai-prov" value={form.provider} onChange={(e) => set('provider', e.target.value)}>
                {Object.entries(server.presets).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ai-model" style={{ marginTop: 0 }}>Model</label>
              <input id="ai-model" value={form.model} onChange={(e) => set('model', e.target.value)} aria-describedby="ai-model-hint"
                placeholder={form.provider === 'groq' ? server.platformDefaultModel ?? 'openai/gpt-oss-20b' : 'model name'} />
              <div id="ai-model-hint" className="field-hint">{form.provider === 'groq' ? 'Leave blank to use the platform default model.' : 'The exact model name your provider uses.'}</div>
            </div>
          </div>

          <label htmlFor="ai-emb">Embedding model <span className="muted">(optional)</span></label>
          <input id="ai-emb" value={form.embeddingModel} onChange={(e) => set('embeddingModel', e.target.value)} aria-describedby="ai-emb-hint"
            placeholder={form.provider === 'groq' ? 'Groq has no embeddings; keyword search is used' : 'e.g. text-embedding-3-small'} />
          <div id="ai-emb-hint" className="field-hint">Enables semantic search in the knowledge base. Rebuild the index below after changing it.</div>

          <label htmlFor={FIELD_ID.baseUrl}>Base URL <span className="muted">(optional override)</span></label>
          <input id={FIELD_ID.baseUrl} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={form.baseUrl}
            onChange={(e) => { set('baseUrl', e.target.value); setServerUrlError(null); }} onBlur={() => touch('baseUrl')}
            aria-invalid={!!urlErr} aria-describedby={urlErr ? 'ai-url-err ai-url-hint' : 'ai-url-hint'}
            placeholder={preset?.baseUrl || 'https://your-endpoint/v1'} />
          {urlErr && <div id="ai-url-err" className="field-err" role="alert">{urlErr}</div>}
          <div id="ai-url-hint" className="field-hint">
            {preset?.baseUrl ? `Leave blank to use ${preset.baseUrl}. ` : ''}Must start with https://. Addresses on a private or local network are refused.
          </div>

          <KeyField server={server} provider={form.provider} preset={preset} keyMode={keyMode} setKeyMode={setKeyMode}
            apiKey={apiKey} setApiKey={(v) => { setApiKey(v); setSaveError(null); }} onBlur={() => touch('apiKey')} error={shown('apiKey')} disabled={!idle} />
        </section>

        <section className="card" aria-labelledby="ai-tune-h">
          <h2 id="ai-tune-h">Behavior</h2>
          <div className="form-grid">
            <NumberField id={FIELD_ID.temperature} label="Temperature" hint="0 is predictable, higher is more varied (0 to 1.5)." value={form.temperature} step="0.05" min={0} max={1.5}
              onChange={(v) => set('temperature', v)} onBlur={() => touch('temperature')} error={shown('temperature')} />
            <NumberField id={FIELD_ID.maxTokens} label="Max tokens" hint="Longest answer the model may give (200 to 8,000)." value={form.maxTokens} step="100" min={200} max={8000}
              onChange={(v) => set('maxTokens', v)} onBlur={() => touch('maxTokens')} error={shown('maxTokens')} />
            <NumberField id={FIELD_ID.riskThreshold} label="Risk alert threshold (%)" hint="Alert your team when escalation risk reaches this score (1 to 100)." value={form.riskThreshold} step="1" min={1} max={100}
              onChange={(v) => set('riskThreshold', v)} onBlur={() => touch('riskThreshold')} error={shown('riskThreshold')} />
          </div>

          <label htmlFor="ai-sys">Extra instructions <span className="muted">(tone, terminology, policies; cannot override safety rules)</span></label>
          <textarea id="ai-sys" rows={3} maxLength={1000} value={form.systemPrompt} onChange={(e) => set('systemPrompt', e.target.value)} aria-describedby="ai-sys-count" />
          <div id="ai-sys-count" className="field-hint">{fmtNum(form.systemPrompt.length)} of 1,000 characters</div>
        </section>

        <section className="card" aria-labelledby="ai-feat-h">
          <h2 id="ai-feat-h">What it may do</h2>
          <fieldset style={{ margin: 0 }}>
            <legend className="sr-only">Features</legend>
            {server.availableFeatures.map((feat) => <label key={feat} className="perm"><input type="checkbox" checked={form.features.includes(feat)} onChange={() => toggle(feat)} />{FEATURE_LABELS[feat] ?? prettify(feat)}</label>)}
          </fieldset>
          <label className="perm" style={{ marginTop: 8 }}><input type="checkbox" checked={form.autoAnalyze} onChange={(e) => set('autoAnalyze', e.target.checked)} />Analyse automatically when a ticket is created or the customer replies</label>
        </section>

        {saveError && <Alert kind="err" onClose={() => setSaveError(null)}>{saveError}</Alert>}
        <div className="row spread">
          <span className="muted" aria-live="polite">{dirty ? 'You have unsaved changes.' : 'All changes are saved.'}</span>
          <button type="submit" className="primary" disabled={!idle || !dirty}>{busy === 'save' ? <><Spinner />Saving…</> : 'Save settings'}</button>
        </div>
      </form>

      <section className="card" aria-labelledby="ai-tools-h">
        <h2 id="ai-tools-h">Check and maintain</h2>
        <p className="muted">These use your saved settings{dirty ? '. Save your changes first.' : !server.enabled ? '. Turn on AI assistance and save first.' : '.'}</p>
        <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
          <div style={{ flex: '1 1 260px' }}>
            <button type="button" onClick={test} disabled={!canUtilities}>{busy === 'test' ? <><Spinner />Testing…</> : 'Test connection'}</button>
            <div className="field-hint">Sends one tiny request to the provider to confirm the address, key and model work.</div>
          </div>
          <div style={{ flex: '1 1 260px' }}>
            <button type="button" onClick={reindex} disabled={!canUtilities || !can('kb.manage')} aria-busy={busy === 'reindex'}>{busy === 'reindex' ? <><Spinner />Rebuilding…</> : 'Rebuild knowledge index'}</button>
            <div className="field-hint">{can('kb.manage') ? 'Re-reads every published article. Run it after changing the embedding model. It can take a minute.' : 'Needs permission to manage the knowledge base.'}</div>
          </div>
        </div>
      </section>
    </>
  );
}

function NumberField({ id, label, hint, value, onChange, onBlur, error, min, max, step }: {
  id: string; label: string; hint: string; value: string; onChange(v: string): void; onBlur(): void; error?: string; min: number; max: number; step: string;
}) {
  return (
    <div>
      <label htmlFor={id} style={{ marginTop: 0 }}>{label}</label>
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur}
        aria-invalid={!!error} aria-describedby={error ? `${id}-err ${id}-hint` : `${id}-hint`} />
      {error && <div id={`${id}-err`} className="field-err" role="alert">{error}</div>}
      <div id={`${id}-hint`} className="field-hint">{hint}</div>
    </div>
  );
}

/** The key is write-only: it is never sent back to the browser, so this only ever shows "a key is saved" and lets you replace or remove it. */
function KeyField({ server, provider, preset, keyMode, setKeyMode, apiKey, setApiKey, onBlur, error, disabled }: {
  server: AiView; provider: string; preset?: Preset; keyMode: 'keep' | 'replace' | 'remove'; setKeyMode(m: 'keep' | 'replace' | 'remove'): void;
  apiKey: string; setApiKey(v: string): void; onBlur(): void; error?: string; disabled: boolean;
}) {
  const input = (autoFocus: boolean) => (
    <>
      <input id={FIELD_ID.apiKey} type="password" autoComplete="new-password" autoCapitalize="off" spellCheck={false} value={apiKey} autoFocus={autoFocus} disabled={disabled}
        onChange={(e) => setApiKey(e.target.value)} onBlur={onBlur} aria-invalid={!!error} aria-describedby={error ? 'ai-key-err ai-key-hint' : 'ai-key-hint'}
        placeholder={preset?.needsKey ? 'Paste your API key' : 'Not required for this provider'} />
      {error && <div id="ai-key-err" className="field-err" role="alert">{error}</div>}
    </>
  );

  if (!server.hasApiKey) {
    return (
      <>
        <label htmlFor={FIELD_ID.apiKey}>API key</label>
        {input(false)}
        <div id="ai-key-hint" className="field-hint">
          {server.usingPlatformKey ? 'No key of your own: the platform default key is used. Add your own to use your own account.'
            : preset?.needsKey ? 'No key is saved yet. It is stored encrypted and cannot be viewed again once saved.'
              : 'Optional for this provider. If you add one it is stored encrypted and cannot be viewed again.'}
        </div>
      </>
    );
  }
  return (
    <>
      <label htmlFor={keyMode === 'replace' ? FIELD_ID.apiKey : undefined} id="ai-key-label">API key</label>
      {keyMode === 'keep' && (
        <div className="card soft" role="group" aria-labelledby="ai-key-label" style={{ padding: 14 }}>
          <div className="row spread">
            <span className="row" style={{ gap: 8 }}><KeyRound size={16} aria-hidden /><strong>A key is saved</strong><span className="badge ok">Stored encrypted</span></span>
            <span className="row">
              <button type="button" className="sm" onClick={() => setKeyMode('replace')} disabled={disabled}>Replace key</button>
              <button type="button" className="sm danger" onClick={() => setKeyMode('remove')} disabled={disabled}><Trash2 size={14} aria-hidden />Remove key</button>
            </span>
          </div>
          <div id="ai-key-hint" className="field-hint">For your security the saved key can never be viewed again. If it may have leaked, replace it at your provider and paste the new one here.</div>
        </div>
      )}
      {keyMode === 'replace' && (
        <>
          {input(true)}
          <div id="ai-key-hint" className="field-hint">The new key replaces the saved one when you save settings. Keys cannot be viewed again afterwards.</div>
          <button type="button" className="sm mt-sm" onClick={() => { setApiKey(''); setKeyMode('keep'); }} disabled={disabled}><Undo2 size={14} aria-hidden />Keep the saved key</button>
        </>
      )}
      {keyMode === 'remove' && (
        <>
          <Alert kind="warn">
            The saved key will be removed when you save settings.{provider === 'groq' ? ' The platform default key will be used instead.' : ' Requests to the provider will then be sent without a key.'}
          </Alert>
          <div id="ai-key-hint" className="sr-only">Removal happens when you save.</div>
          <button type="button" className="sm mt-sm" onClick={() => setKeyMode('keep')} disabled={disabled}><Undo2 size={14} aria-hidden />Keep the saved key</button>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ usage */

interface UsageLoad { data: { data: Usage[] } | null; error: string | null; loading: boolean; refreshing: boolean; reload(): void }

function UsageCard({ usage }: { usage: UsageLoad }) {
  const rows = usage.data?.data;
  const totals = (rows ?? []).reduce((t, u) => ({ calls: t.calls + u.calls, failures: t.failures + u.failures, tokens: t.tokens + u.promptTokens + u.completionTokens }), { calls: 0, failures: 0, tokens: 0 });
  const first = !rows && usage.loading;
  return (
    <section className="card flush" aria-labelledby="ai-usage-h" aria-busy={first || usage.refreshing}>
      <div style={{ padding: '20px 20px 0' }}>
        <div className="row spread">
          <h2 id="ai-usage-h" style={{ margin: 0 }}>Usage, last 30 days</h2>
          {usage.refreshing && <span className="muted row" style={{ gap: 6 }}><Spinner size={14} />Updating…</span>}
        </div>
        {usage.error && (
          <div style={{ marginTop: 12 }}>
            <Alert kind="err">{rows ? 'The usage figures could not be refreshed. ' : 'The usage figures could not be loaded. '}{usage.error} <button type="button" className="sm" style={{ marginLeft: 8 }} onClick={usage.reload}>Retry</button></Alert>
          </div>
        )}
        {rows && rows.length > 0 && (
          <div className="tiles mt" style={{ marginBottom: 0 }}>
            <div className="card soft"><div className="muted">AI calls</div><div className="num" style={{ fontSize: 22, fontWeight: 650 }}>{fmtNum(totals.calls)}</div></div>
            <div className="card soft"><div className="muted">Failed calls</div><div className={`num ${totals.failures ? 'err' : ''}`} style={{ fontSize: 22, fontWeight: 650 }}>{fmtNum(totals.failures)}</div></div>
            <div className="card soft"><div className="muted">Tokens used</div><div className="num" style={{ fontSize: 22, fontWeight: 650 }}>{fmtNum(totals.tokens)}</div></div>
          </div>
        )}
      </div>
      {first && <div className="tablewrap mt"><table className="rtable"><tbody><TableSkeleton cols={5} rows={3} /></tbody></table></div>}
      {first && <span className="sr-only" role="status">Loading usage</span>}
      {rows && rows.length === 0 && (
        <EmptyState icon={<Sparkles size={22} />} title="No AI calls in the last 30 days">Usage appears here once the assistant analyses a ticket, drafts a reply or you test the connection.</EmptyState>
      )}
      {rows && rows.length > 0 && (
        <div className="tablewrap mt">
          <table className="rtable">
            <caption className="sr-only">AI usage by type of call over the last 30 days</caption>
            <thead><tr><th scope="col">Type of call</th><th scope="col" style={{ textAlign: 'right' }}>Calls</th><th scope="col" style={{ textAlign: 'right' }}>Failed</th><th scope="col" style={{ textAlign: 'right' }}>Prompt tokens</th><th scope="col" style={{ textAlign: 'right' }}>Completion tokens</th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.feature}>
                  <td className="cell-title">{USAGE_LABELS[u.feature] ?? FEATURE_LABELS[u.feature] ?? prettify(u.feature)}</td>
                  <td data-label="Calls" className="num" style={{ textAlign: 'right' }}>{fmtNum(u.calls)}</td>
                  <td data-label="Failed" className="num" style={{ textAlign: 'right' }}>
                    {u.failures ? <span className="err">{fmtNum(u.failures)} <span className="muted">({Math.round((u.failures / Math.max(1, u.calls)) * 100)}%)</span></span> : <span className="muted">0</span>}
                  </td>
                  <td data-label="Prompt tokens" className="num" style={{ textAlign: 'right' }}>{fmtNum(u.promptTokens)}</td>
                  <td data-label="Completion tokens" className="num" style={{ textAlign: 'right' }}>{fmtNum(u.completionTokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

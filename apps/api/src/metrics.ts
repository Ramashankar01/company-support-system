/** Minimal Prometheus-format metrics: request counts and latency histograms per route pattern. No dependencies. */
const BUCKETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export class Metrics {
  private counts = new Map<string, number>();
  private hist = new Map<string, { buckets: number[]; sum: number; count: number }>();
  private started = Date.now();

  /** `route` must be the route PATTERN (/tickets/:id), never the raw URL, or label cardinality would grow without bound. */
  observe(method: string, route: string, status: number, seconds: number) {
    const ck = `${method}\u0000${route}\u0000${status}`;
    this.counts.set(ck, (this.counts.get(ck) ?? 0) + 1);
    const hk = `${method}\u0000${route}`;
    const h = this.hist.get(hk) ?? { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
    BUCKETS.forEach((b, i) => { if (seconds <= b) h.buckets[i]++; });
    h.sum += seconds; h.count++;
    this.hist.set(hk, h);
  }

  render(extra: Record<string, number> = {}): string {
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
    const out: string[] = ['# TYPE cs_http_requests_total counter'];
    for (const [k, n] of this.counts) { const [m, r, s] = k.split('\u0000'); out.push(`cs_http_requests_total{method="${esc(m)}",route="${esc(r)}",status="${s}"} ${n}`); }
    out.push('# TYPE cs_http_request_duration_seconds histogram');
    for (const [k, h] of this.hist) {
      const [m, r] = k.split('\u0000'), l = `method="${esc(m)}",route="${esc(r)}"`;
      BUCKETS.forEach((b, i) => out.push(`cs_http_request_duration_seconds_bucket{${l},le="${b}"} ${h.buckets[i]}`));
      out.push(`cs_http_request_duration_seconds_bucket{${l},le="+Inf"} ${h.count}`, `cs_http_request_duration_seconds_sum{${l}} ${h.sum.toFixed(6)}`, `cs_http_request_duration_seconds_count{${l}} ${h.count}`);
    }
    const mem = process.memoryUsage();
    const gauges: Record<string, number> = {
      process_uptime_seconds: Math.round((Date.now() - this.started) / 1000), process_resident_memory_bytes: mem.rss, nodejs_heap_used_bytes: mem.heapUsed, ...extra,
    };
    for (const [k, v] of Object.entries(gauges)) out.push(`# TYPE ${k} gauge`, `${k} ${v}`);
    return `${out.join('\n')}\n`;
  }
}

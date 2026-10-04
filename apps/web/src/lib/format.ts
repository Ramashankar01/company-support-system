/** One place for how dates and sizes look, so every screen agrees. All take ISO strings and tolerate missing values. */
export const fmtDateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—');

export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(iso);
}

export const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Mirrors the server's attachment rules (packages/shared) so people hear "too big" before uploading. The server still enforces them. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'csv', 'log', 'docx', 'xlsx', 'pptx'];
export function attachmentProblem(f: File): string | null {
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ATTACHMENT_EXTENSIONS.includes(ext)) return `${f.name}: this file type is not allowed (use ${ATTACHMENT_EXTENSIONS.join(', ')})`;
  if (f.size > ATTACHMENT_MAX_BYTES) return `${f.name}: larger than ${fmtSize(ATTACHMENT_MAX_BYTES)}`;
  if (f.size === 0) return `${f.name}: the file is empty`;
  return null;
}

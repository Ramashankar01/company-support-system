export const TENANT_STATUSES = ['active', 'suspended', 'disabled', 'archived'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];
export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** Webhook event names an integrating app can subscribe to. Extended as modules are added. */
export const WEBHOOK_EVENTS = ['tenant.updated', 'user.created', 'user.updated', 'user.deleted', 'role.changed', 'department.changed', 'hierarchy.changed', 'ticket.created', 'ticket.updated', 'ticket.assigned', 'ticket.message', 'ticket.escalated', 'ticket.sla_warning', 'ticket.sla_breached', 'ticket.escalation_risk', 'ticket.resolved', 'kb.article_published'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Semantic meaning of a tenant-defined status. Names/colours are data; behaviour (timestamps, reopen) keys off this. */
export const STATUS_KINDS = ['open', 'waiting', 'resolved', 'closed'] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

export const FIELD_TYPES = ['text', 'textarea', 'number', 'dropdown', 'multiselect', 'radio', 'checkbox', 'date', 'datetime', 'user', 'department'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'csv', 'log', 'docx', 'xlsx', 'pptx'] as const;

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Features a tenant can switch on for its AI assistant. */
export const AI_FEATURES = ['sentiment', 'classification', 'priority', 'escalation_risk', 'summary', 'suggested_reply', 'knowledge_search'] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

/** Provider presets. All speak the OpenAI chat-completions dialect; base URL and key are tenant configuration. */
export const AI_PROVIDER_PRESETS = {
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', needsKey: true },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', needsKey: true },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true },
  ollama: { label: 'Ollama (self-hosted)', baseUrl: 'http://localhost:11434/v1', needsKey: false },
  custom: { label: 'Custom OpenAI-compatible', baseUrl: '', needsKey: false },
} as const;
export type AiProviderId = keyof typeof AI_PROVIDER_PRESETS;
export const AI_PROVIDER_IDS = Object.keys(AI_PROVIDER_PRESETS) as AiProviderId[];

export const KB_STATUSES = ['draft', 'published', 'archived'] as const;
export type KbStatus = (typeof KB_STATUSES)[number];
/** public = customers and staff; internal = staff only. */
export const KB_VISIBILITIES = ['public', 'internal'] as const;
export type KbVisibility = (typeof KB_VISIBILITIES)[number];

/** Events that can notify people. Labels are for the admin UI only. */
export const NOTIFICATION_EVENTS = {
  'ticket.created': 'Ticket created',
  'ticket.assigned': 'Ticket assigned',
  'ticket.message': 'New message on a ticket',
  'ticket.escalated': 'Ticket escalated',
  'ticket.sla_warning': 'SLA nearing breach',
  'ticket.sla_breached': 'SLA breached',
  'ticket.resolved': 'Ticket resolved',
  'ticket.escalation_risk': 'High escalation risk (AI)',
} as const;
export type NotificationEvent = keyof typeof NOTIFICATION_EVENTS;
export const NOTIFICATION_EVENT_IDS = Object.keys(NOTIFICATION_EVENTS) as NotificationEvent[];

/** Who receives a notification. `role` and `user` audiences carry an id. */
export const NOTIFICATION_AUDIENCES = ['requester', 'assignee', 'department_manager', 'role'] as const;
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCES)[number];

/** For message events: restrict to who wrote the message. */
export const NOTIFICATION_CONDITIONS = ['any', 'requester_message', 'staff_message'] as const;

/** Channels the platform knows about. Only in_app delivers today; the rest report why they cannot. */
export const NOTIFICATION_CHANNELS = {
  in_app: { label: 'In-app', available: true, reason: null },
  email: { label: 'Email', available: false, reason: 'No email provider is configured' },
  sms: { label: 'SMS', available: false, reason: 'No SMS provider is configured' },
  whatsapp: { label: 'WhatsApp', available: false, reason: 'No WhatsApp provider is configured' },
  push: { label: 'Push', available: false, reason: 'Push notifications are not set up' },
} as const;
export type NotificationChannel = keyof typeof NOTIFICATION_CHANNELS;

/** Variables templates may use, e.g. {{ticket.subject}}. Anything else renders as empty text. */
export const TEMPLATE_VARIABLES = [
  'customer.name', 'ticket.id', 'ticket.number', 'ticket.subject', 'ticket.priority', 'ticket.status', 'ticket.department',
  'agent.name', 'department.name', 'actor.name', 'event.from', 'event.to', 'event.reason', 'event.kind', 'event.due_at', 'event.risk_score',
] as const;

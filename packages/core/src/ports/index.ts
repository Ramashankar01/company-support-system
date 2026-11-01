/**
 * Storage ports. Business logic (services, API) depends ONLY on these interfaces.
 * Adapters (packages/db = Prisma/SQL today) implement them, so the database can be
 * swapped (Postgres, MySQL, DynamoDB, ...) without touching services or routes.
 */
export type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;

export interface Page<T> { items: T[]; total: number }
export interface PageQuery { limit?: number; offset?: number }

export interface TenantRecord {
  id: string; slug: string; name: string; status: string; planId: string | null; createdAt: Date; updatedAt: Date;
}
export interface TenantSettingsRecord {
  tenantId: string; branding: Json; locale: Json; businessHours: Json; authSettings: Json;
}
export interface PlanRecord { id: string; code: string; name: string; limits: Json }

export interface UserRecord {
  id: string; tenantId: string | null; email: string; name: string; passwordHash: string; status: string;
  isPlatformAdmin: boolean; failedLogins: number; lockedUntil: Date | null; mfaEnabled: boolean; createdAt: Date;
}
export interface RoleRecord {
  id: string; tenantId: string; name: string; description: string | null; landingPath: string; permissions: string[];
}
export interface PermissionRecord { id: string; code: string; group: string; description: string }
export interface SessionRecord {
  id: string; userId: string; tenantId: string | null; familyId: string; tokenHash: string; expiresAt: Date; revokedAt: Date | null;
}
export interface ApiKeyRecord {
  id: string; tenantId: string; name: string; prefix: string; keyHash: string; permissions: string[];
  expiresAt: Date | null; revokedAt: Date | null; lastUsedAt: Date | null; createdAt: Date;
}
export interface WebhookRecord {
  id: string; tenantId: string; url: string; secretEnc: string; events: string[]; active: boolean; createdAt: Date;
}
export interface WebhookDeliveryRecord {
  id: string; webhookId: string; tenantId: string; event: string; payload: Json; status: string; attempts: number;
  nextAttemptAt: Date | null; lastError: string | null;
}
export interface AuditRecord {
  id: string; tenantId: string | null; actorId: string | null; actorType: string; action: string; entity: string;
  entityId: string | null; before: Json | null; after: Json | null; ip: string | null; createdAt: Date;
}
export interface AuditInput {
  actorId?: string | null; actorType?: string; action: string; entity: string; entityId?: string | null;
  before?: Json | null; after?: Json | null; ip?: string | null;
}

export interface StatusRecord { id: string; tenantId: string; name: string; kind: string; position: number; isDefault: boolean; color: string | null }
export interface PriorityRecord { id: string; tenantId: string; name: string; position: number; isDefault: boolean; color: string | null }
export interface CategoryRecord { id: string; tenantId: string; name: string; parentId: string | null; departmentId: string | null; position: number; active: boolean }
export interface FieldRecord {
  id: string; tenantId: string; key: string; label: string; type: string; required: boolean; options: string[];
  categoryId: string | null; departmentId: string | null; position: number; active: boolean;
}
export interface TicketRecord {
  id: string; tenantId: string; number: number; subject: string; description: string; statusId: string; priorityId: string;
  categoryId: string | null; departmentId: string | null; requesterId: string; assigneeId: string | null; fieldValues: Record<string, unknown>;
  firstResponseAt: Date | null; resolvedAt: Date | null; closedAt: Date | null; createdAt: Date; updatedAt: Date;
  levelId: string | null; levelEnteredAt: Date | null; slaPolicyId: string | null;
  firstResponseDueAt: Date | null; firstResponseWarnAt: Date | null; firstResponseWarnedAt: Date | null; firstResponseBreachedAt: Date | null;
  resolutionDueAt: Date | null; resolutionWarnAt: Date | null; resolutionWarnedAt: Date | null; resolutionBreachedAt: Date | null;
  reopenCount: number;
}
/** Everything on a ticket that automation/SLA code may change after creation. */
export type TicketPatch = Partial<{
  subject: string; statusId: string; priorityId: string; categoryId: string | null; departmentId: string | null; assigneeId: string | null;
  fieldValues: Record<string, unknown>; firstResponseAt: Date | null; resolvedAt: Date | null; closedAt: Date | null;
  levelId: string | null; levelEnteredAt: Date | null; slaPolicyId: string | null;
  firstResponseDueAt: Date | null; firstResponseWarnAt: Date | null; firstResponseWarnedAt: Date | null; firstResponseBreachedAt: Date | null;
  resolutionDueAt: Date | null; resolutionWarnAt: Date | null; resolutionWarnedAt: Date | null; resolutionBreachedAt: Date | null;
  reopenCount: number;
}>;
export interface SlaPolicyRecord {
  id: string; tenantId: string; name: string; priorityId: string | null; departmentId: string | null; categoryId: string | null;
  firstResponseMinutes: number; resolutionMinutes: number; businessHoursOnly: boolean; warnPercent: number; position: number; active: boolean;
}
export interface RoutingRuleRecord { id: string; tenantId: string; name: string; position: number; active: boolean; conditions: unknown; actions: unknown }
export interface EscalationRecord { id: string; ticketId: string; fromLevelId: string | null; toLevelId: string; reason: string; auto: boolean; actorId: string | null; createdAt: Date }
export interface TicketMessageRecord { id: string; ticketId: string; authorId: string | null; kind: string; body: string; createdAt: Date }
export interface TicketAttachmentRecord { id: string; ticketId: string; messageId: string | null; filename: string; mime: string; size: number; storageKey: string; uploadedBy: string | null; createdAt: Date }
export interface AiConfigRecord {
  id: string; tenantId: string; enabled: boolean; provider: string; model: string | null; baseUrl: string | null; apiKeyEnc: string | null; embeddingModel: string | null;
  temperature: number; maxTokens: number; systemPrompt: string | null; features: string[]; riskThreshold: number; autoAnalyze: boolean;
}
export type AiConfigPatch = Partial<{
  enabled: boolean; provider: string; model: string | null; baseUrl: string | null; apiKeyEnc: string | null; embeddingModel: string | null; temperature: number; maxTokens: number;
  systemPrompt: string | null; features: string[]; riskThreshold: number; autoAnalyze: boolean; updatedBy: string | null;
}>;
export interface AiAnalysisRecord {
  id: string; ticketId: string; sentiment: string; sentimentScore: number; emotion: string | null; intent: string | null; urgency: string | null;
  frustration: number; summary: string | null; suggestions: { categoryId?: string; departmentId?: string; priorityId?: string };
  sentimentTrend: number[]; riskScore: number; riskFactors: { name: string; contribution: number; detail: string }[];
  riskAlertedAt: Date | null; firstRiskScore: number | null; firstAnalysedAt: Date | null; model: string; updatedAt: Date;
}
export interface AiUsageSummary { feature: string; calls: number; failures: number; promptTokens: number; completionTokens: number }
/** Minimal ticket columns for reporting. Aggregation happens in core so it is identical on every database. */
export interface TicketFact {
  id: string; createdAt: Date; resolvedAt: Date | null; firstResponseAt: Date | null; statusId: string; priorityId: string; categoryId: string | null;
  departmentId: string | null; assigneeId: string | null; levelId: string | null; requesterId: string; slaPolicyId: string | null;
  firstResponseDueAt: Date | null; resolutionDueAt: Date | null; firstResponseBreachedAt: Date | null; resolutionBreachedAt: Date | null;
  firstResponseWarnedAt: Date | null; resolutionWarnedAt: Date | null; reopenCount: number;
}
export interface RiskPredictionRow {
  ticketId: string; firstRiskScore: number; firstAnalysedAt: Date; statusKind: string;
  /** Earliest escalation after the prediction, and whether it was triggered automatically by a timeout. */
  escalatedAt: Date | null; escalatedAuto: boolean | null;
}
export interface RatingRecord { ticketId: string; userId: string; rating: number; comment: string | null; createdAt: Date }
export interface SessionInfo { id: string; familyId: string; ip: string | null; userAgent: string | null; createdAt: Date; expiresAt: Date }
export interface MfaState { enabled: boolean; secretEnc: string | null; recoveryHashes: string[]; lastStep: number | null }
export interface LoginHistoryRecord { id: string; userId: string | null; email: string; success: boolean; reason: string | null; ip: string | null; userAgent: string | null; createdAt: Date }
export interface PlatformStats {
  tenantsByStatus: Record<string, number>; users: number; ticketsTotal: number; tickets30d: number; aiCalls30d: number; aiTokens30d: number;
  aiFailed24h: number; storageBytes: number; webhooksFailed: number; webhooksPending: number;
  perTenant: { tenantId: string; users: number; tickets: number; aiTokens30d: number; storageBytes: number }[];
}
export interface KbCategoryRecord { id: string; tenantId: string; name: string; parentId: string | null; position: number }
export interface KbArticleRecord {
  id: string; tenantId: string; categoryId: string | null; slug: string; title: string; body: string; tags: string[]; status: string; visibility: string;
  currentVersion: number; publishedVersion: number | null; publishedTitle: string | null; publishedBody: string | null; publishedTags: string[] | null;
  publishedAt: Date | null; authorId: string | null; updatedAt: Date; createdAt: Date;
}
export interface KbVersionRecord { id: string; articleId: string; version: number; title: string; body: string; tags: string[]; note: string | null; editedBy: string | null; createdAt: Date }
export interface KbChunkInput { idx: number; text: string; terms: Record<string, number>; embedding: number[] | null }
export interface KbChunkRecord extends KbChunkInput { id: string; articleId: string; title: string; visibility: string; categoryId: string | null }
export interface KbArticleQuery { status?: string; categoryId?: string; visibilities?: string[]; tag?: string; titleContains?: string; publishedOnly?: boolean; limit?: number; offset?: number }
export interface NotificationRecord { id: string; tenantId: string; userId: string; event: string; title: string; body: string; link: string | null; ticketId: string | null; readAt: Date | null; createdAt: Date }
export interface NotificationTemplateRecord { id: string; tenantId: string; name: string; event: string; channel: string; title: string; body: string; active: boolean; position: number }
export interface NotificationRuleRecord { id: string; tenantId: string; event: string; audience: string; audienceId: string | null; condition: string; channel: string; templateId: string | null; active: boolean; position: number }
export interface TicketQuery {
  requesterId?: string; assigneeId?: string; unassigned?: boolean; statusId?: string; statusKind?: string; priorityId?: string;
  categoryId?: string; departmentId?: string; levelId?: string; slaState?: 'breached' | 'at_risk'; search?: string; limit?: number; offset?: number;
  risk?: 'high' | 'medium' | 'low';
}

/** Generic CRUD for small per-tenant configuration tables. */
export interface ConfigRepo<R, C, U> {
  list(): Promise<R[]>;
  get(id: string): Promise<R | null>;
  create(d: C & { id: string }): Promise<R>;
  update(id: string, d: U): Promise<R | null>;
  delete(id: string): Promise<boolean>;
}

export type UserWithRoleIds = UserRecord & { roleIds: string[] };

export interface DepartmentRecord {
  id: string; tenantId: string; name: string; code: string; description: string | null; managerId: string | null; status: string; memberCount: number;
}
export interface DepartmentMemberRecord { departmentId: string; userId: string; levelId: string | null }
export interface HierarchyLevelRecord {
  id: string; tenantId: string; name: string; position: number; description: string | null;
  escalationTimeoutMinutes: number | null; escalatesToId: string | null;
}

/** Repositories bound to ONE tenant. Implementations MUST scope every query by that tenant. */
export interface TenantScopedRepos {
  users: {
    get(id: string): Promise<UserWithRoleIds | null>;
    list(q: PageQuery): Promise<Page<UserWithRoleIds>>;
    findByEmail(email: string): Promise<UserRecord | null>;
    /** Display names only (never emails), for showing who wrote or owns something. Unknown ids are simply absent. */
    names(ids: string[]): Promise<Record<string, string>>;
    create(d: { id: string; email: string; name: string; passwordHash: string; roleIds: string[]; createdBy?: string | null }): Promise<UserRecord>;
    update(id: string, d: { name?: string; status?: string; passwordHash?: string; roleIds?: string[]; updatedBy?: string | null }): Promise<UserRecord | null>;
  };
  roles: {
    get(id: string): Promise<RoleRecord | null>;
    list(): Promise<RoleRecord[]>;
    create(d: { id: string; name: string; description?: string | null; landingPath: string; permissionCodes: string[]; createdBy?: string | null }): Promise<RoleRecord>;
    update(id: string, d: { name?: string; description?: string | null; landingPath?: string; permissionCodes?: string[]; updatedBy?: string | null }): Promise<RoleRecord | null>;
    delete(id: string): Promise<boolean>;
    countUsers(id: string): Promise<number>;
  };
  departments: {
    list(): Promise<DepartmentRecord[]>;
    get(id: string): Promise<DepartmentRecord | null>;
    create(d: { id: string; name: string; code: string; description?: string | null; managerId?: string | null; createdBy?: string | null }): Promise<DepartmentRecord>;
    update(id: string, d: { name?: string; code?: string; description?: string | null; managerId?: string | null; status?: string; updatedBy?: string | null }): Promise<DepartmentRecord | null>;
    delete(id: string): Promise<boolean>;
    listMembers(id: string): Promise<DepartmentMemberRecord[]>;
    /** Adds the user to the department or changes their level. */
    setMember(id: string, userId: string, levelId: string | null): Promise<void>;
    removeMember(id: string, userId: string): Promise<boolean>;
    countMembersAtLevel(levelId: string): Promise<number>;
  };
  hierarchy: {
    list(): Promise<HierarchyLevelRecord[]>;
    get(id: string): Promise<HierarchyLevelRecord | null>;
    create(d: { id: string; name: string; description?: string | null; escalationTimeoutMinutes?: number | null; escalatesToId?: string | null; createdBy?: string | null }): Promise<HierarchyLevelRecord>;
    update(id: string, d: { name?: string; description?: string | null; escalationTimeoutMinutes?: number | null; escalatesToId?: string | null; updatedBy?: string | null }): Promise<HierarchyLevelRecord | null>;
    delete(id: string): Promise<boolean>;
    /** Sets position by array order. Ids must be exactly the tenant's levels. */
    reorder(ids: string[]): Promise<void>;
  };
  ticketConfig: {
    statuses: ConfigRepo<StatusRecord, { name: string; kind: string; position?: number; isDefault?: boolean; color?: string | null }, Partial<{ name: string; kind: string; position: number; isDefault: boolean; color: string | null }>>;
    priorities: ConfigRepo<PriorityRecord, { name: string; position?: number; isDefault?: boolean; color?: string | null }, Partial<{ name: string; position: number; isDefault: boolean; color: string | null }>>;
    categories: ConfigRepo<CategoryRecord, { name: string; parentId?: string | null; departmentId?: string | null; position?: number; active?: boolean }, Partial<{ name: string; parentId: string | null; departmentId: string | null; position: number; active: boolean }>>;
    fields: ConfigRepo<FieldRecord, { key: string; label: string; type: string; required?: boolean; options?: string[]; categoryId?: string | null; departmentId?: string | null; position?: number; active?: boolean }, Partial<{ label: string; type: string; required: boolean; options: string[]; categoryId: string | null; departmentId: string | null; position: number; active: boolean }>>;
    slaPolicies: ConfigRepo<SlaPolicyRecord, { name: string; priorityId?: string | null; departmentId?: string | null; categoryId?: string | null; firstResponseMinutes: number; resolutionMinutes: number; businessHoursOnly?: boolean; warnPercent?: number; position?: number; active?: boolean }, Partial<{ name: string; priorityId: string | null; departmentId: string | null; categoryId: string | null; firstResponseMinutes: number; resolutionMinutes: number; businessHoursOnly: boolean; warnPercent: number; position: number; active: boolean }>>;
    routingRules: ConfigRepo<RoutingRuleRecord, { name: string; position?: number; active?: boolean; conditions: unknown; actions: unknown }, Partial<{ name: string; position: number; active: boolean; conditions: unknown; actions: unknown }>>;
    /** Clears the default flag on all other rows when one is made default. */
    setDefault(table: 'statuses' | 'priorities', id: string): Promise<void>;
    countTicketsUsing(column: 'statusId' | 'priorityId' | 'categoryId', id: string): Promise<number>;
  };
  tickets: {
    create(d: { id: string; subject: string; description: string; statusId: string; priorityId: string; categoryId?: string | null; departmentId?: string | null; requesterId: string; assigneeId?: string | null; fieldValues: Record<string, unknown>; createdAt?: Date } & TicketPatch): Promise<TicketRecord>;
    get(id: string): Promise<TicketRecord | null>;
    list(q: TicketQuery): Promise<Page<TicketRecord>>;
    update(id: string, d: TicketPatch): Promise<TicketRecord | null>;
    addMessage(d: { id: string; ticketId: string; authorId: string | null; kind: string; body: string; createdAt?: Date }): Promise<TicketMessageRecord>;
    listMessages(ticketId: string, includeInternal: boolean): Promise<TicketMessageRecord[]>;
    addAttachment(d: { id: string; ticketId: string; messageId?: string | null; filename: string; mime: string; size: number; storageKey: string; uploadedBy?: string | null }): Promise<TicketAttachmentRecord>;
    listAttachments(ticketId: string): Promise<TicketAttachmentRecord[]>;
    getAttachment(ticketId: string, id: string): Promise<TicketAttachmentRecord | null>;
    /** Open/waiting tickets, for the scheduler. */
    listActive(limit: number): Promise<TicketRecord[]>;
    addEscalation(d: { id: string; ticketId: string; fromLevelId: string | null; toLevelId: string; reason: string; auto: boolean; actorId?: string | null }): Promise<EscalationRecord>;
    listEscalations(ticketId: string): Promise<EscalationRecord[]>;
    /** Number of open/waiting tickets assigned to each given user (for least-loaded routing). */
    openCountByAssignee(userIds: string[]): Promise<Record<string, number>>;
  };
  ai: {
    getConfig(): Promise<AiConfigRecord | null>;
    saveConfig(id: string, d: AiConfigPatch): Promise<AiConfigRecord>;
    recordUsage(d: { id: string; feature: string; model: string; promptTokens: number; completionTokens: number; ok: boolean; latencyMs: number }): Promise<void>;
    usageSummary(since: Date): Promise<AiUsageSummary[]>;
    getAnalysis(ticketId: string): Promise<AiAnalysisRecord | null>;
    saveAnalysis(d: Omit<AiAnalysisRecord, 'id' | 'updatedAt' | 'riskAlertedAt' | 'firstRiskScore' | 'firstAnalysedAt'> & { id: string; riskAlertedAt?: Date | null; firstRiskScore?: number | null; firstAnalysedAt?: Date | null }): Promise<AiAnalysisRecord>;
    /** Raw call log rows for analytics (capped). */
    usageRows(from: Date, to: Date, cap: number): Promise<{ createdAt: Date; feature: string; ok: boolean; promptTokens: number; completionTokens: number; latencyMs: number }[]>;
    setRiskAlerted(ticketId: string, at: Date | null): Promise<void>;
    /** Latest risk score per ticket id, for queue badges. */
    riskScores(ticketIds: string[]): Promise<Record<string, number>>;
  };
  analytics: {
    /** Tickets created OR resolved inside [from, to). `truncated` is true when the row cap was hit. */
    ticketsInRange(from: Date, to: Date, cap: number): Promise<{ facts: TicketFact[]; truncated: boolean }>;
    /** Open and waiting tickets right now (snapshot metrics). */
    activeTickets(cap: number): Promise<TicketFact[]>;
    ownTicketKinds(requesterId: string): Promise<Record<string, number>>;
    escalationsInRange(from: Date, to: Date): Promise<{ ticketId: string; createdAt: Date; auto: boolean }[]>;
    analysesFor(ticketIds: string[]): Promise<Record<string, { sentiment: string; sentimentScore: number; riskScore: number }>>;
    /** First-ever risk prediction per ticket made in [from, to), with what happened afterwards, for model evaluation. */
    riskPredictions(from: Date, to: Date, cap: number): Promise<RiskPredictionRow[]>;
    /** Full ticket rows created in [from, to) for exports. */
    ticketRecordsInRange(from: Date, to: Date, cap: number): Promise<TicketRecord[]>;
    ratingsInRange(from: Date, to: Date): Promise<RatingRecord[]>;
  };
  ratings: {
    get(ticketId: string): Promise<RatingRecord | null>;
    save(d: { id: string; ticketId: string; userId: string; rating: number; comment: string | null }): Promise<RatingRecord>;
  };
  kb: {
    categories: ConfigRepo<KbCategoryRecord, { name: string; parentId?: string | null; position?: number }, Partial<{ name: string; parentId: string | null; position: number }>>;
    articles: {
      get(id: string): Promise<KbArticleRecord | null>;
      getBySlug(slug: string): Promise<KbArticleRecord | null>;
      list(q: KbArticleQuery): Promise<Page<KbArticleRecord>>;
      create(d: { id: string; slug: string; title: string; body: string; tags: string[]; categoryId?: string | null; visibility: string; authorId?: string | null }): Promise<KbArticleRecord>;
      /** Applies new content as the next version (history row + article head) and returns the updated article. */
      saveContent(id: string, d: { title: string; body: string; tags: string[]; categoryId: string | null; visibility: string; note?: string | null; editedBy?: string | null }): Promise<KbArticleRecord | null>;
      /** Changes access/placement without creating a content version. */
      setMeta(id: string, d: { categoryId: string | null; visibility: string }): Promise<KbArticleRecord | null>;
      publish(id: string, version: number): Promise<KbArticleRecord | null>;
      archive(id: string): Promise<KbArticleRecord | null>;
      versions(id: string): Promise<KbVersionRecord[]>;
      getVersion(id: string, version: number): Promise<KbVersionRecord | null>;
      delete(id: string): Promise<boolean>;
      countByCategory(): Promise<Record<string, number>>;
    };
    chunks: {
      replaceForArticle(articleMeta: { articleId: string; title: string; visibility: string; categoryId: string | null }, chunks: KbChunkInput[]): Promise<void>;
      deleteForArticle(articleId: string): Promise<void>;
      /** Visibility/category changes apply to the live index immediately, without re-chunking. */
      updateMeta(articleId: string, meta: { visibility: string; categoryId: string | null }): Promise<void>;
      /** Chunks of published articles the caller may see. Capped; see docs for scaling notes. */
      searchable(includeInternal: boolean, cap: number): Promise<KbChunkRecord[]>;
      countMissingEmbeddings(): Promise<number>;
    };
  };
  notifications: {
    inbox: {
      list(userId: string, q: { unreadOnly?: boolean; limit?: number; offset?: number }): Promise<Page<NotificationRecord>>;
      unreadCount(userId: string): Promise<number>;
      create(d: { id: string; userId: string; event: string; title: string; body: string; link?: string | null; ticketId?: string | null }): Promise<NotificationRecord>;
      /** Only ever touches the given user's own notifications. */
      markRead(userId: string, id: string): Promise<boolean>;
      markAllRead(userId: string): Promise<number>;
    };
    templates: ConfigRepo<NotificationTemplateRecord, { name: string; event: string; channel?: string; title: string; body: string; active?: boolean; position?: number }, Partial<{ name: string; event: string; title: string; body: string; active: boolean; position: number }>>;
    rules: ConfigRepo<NotificationRuleRecord, { event: string; audience: string; audienceId?: string | null; condition?: string; channel?: string; templateId?: string | null; active?: boolean; position?: number }, Partial<{ event: string; audience: string; audienceId: string | null; condition: string; templateId: string | null; active: boolean; position: number }>>;
  };
  apiKeys: {
    list(): Promise<ApiKeyRecord[]>;
    create(d: { id: string; name: string; prefix: string; keyHash: string; permissions: string[]; expiresAt?: Date | null; createdBy?: string | null }): Promise<ApiKeyRecord>;
    revoke(id: string): Promise<boolean>;
  };
  webhooks: {
    list(): Promise<WebhookRecord[]>;
    get(id: string): Promise<WebhookRecord | null>;
    create(d: { id: string; url: string; secretEnc: string; events: string[]; createdBy?: string | null }): Promise<WebhookRecord>;
    update(id: string, d: { url?: string; events?: string[]; active?: boolean }): Promise<WebhookRecord | null>;
    delete(id: string): Promise<boolean>;
    subscribedTo(event: string): Promise<WebhookRecord[]>;
  };
  audit: {
    write(d: AuditInput): Promise<void>;
    list(q: PageQuery): Promise<Page<AuditRecord>>;
  };
  loginHistory: {
    list(q: PageQuery & { userId?: string; failedOnly?: boolean }): Promise<Page<LoginHistoryRecord>>;
  };
}

/** Cross-tenant / platform-level repositories. Used only by auth, platform admin and the delivery worker. */
export interface PlatformRepos {
  tenants: {
    get(id: string): Promise<TenantRecord | null>;
    getBySlug(slug: string): Promise<TenantRecord | null>;
    list(q: PageQuery): Promise<Page<TenantRecord>>;
    create(d: { id: string; slug: string; name: string; planId?: string | null; createdBy?: string | null }): Promise<TenantRecord>;
    update(id: string, d: { name?: string; status?: string; planId?: string | null; updatedBy?: string | null }): Promise<TenantRecord | null>;
    getSettings(tenantId: string): Promise<TenantSettingsRecord | null>;
    upsertSettings(tenantId: string, d: Partial<Omit<TenantSettingsRecord, 'tenantId'>>, updatedBy?: string | null): Promise<TenantSettingsRecord>;
  };
  plans: { getByCode(code: string): Promise<PlanRecord | null>; list(): Promise<PlanRecord[]> };
  permissions: { list(): Promise<PermissionRecord[]> };
  auth: {
    findPlatformAdmin(email: string): Promise<UserRecord | null>;
    findUsersByEmail(email: string): Promise<UserRecord[]>;
    findUserInTenant(tenantId: string, email: string): Promise<UserRecord | null>;
    getUser(id: string): Promise<(UserRecord & { roles: RoleRecord[] }) | null>;
    recordLoginFailure(userId: string, lockUntil: Date | null): Promise<void>;
    recordLoginSuccess(userId: string): Promise<void>;
    createSession(s: { id: string; userId: string; tenantId: string | null; familyId: string; tokenHash: string; expiresAt: Date; ip?: string | null; userAgent?: string | null }): Promise<void>;
    findSessionByHash(hash: string): Promise<SessionRecord | null>;
    revokeSession(id: string): Promise<void>;
    revokeFamily(familyId: string): Promise<void>;
    revokeAllForUser(userId: string): Promise<void>;
    logLogin(d: { id: string; tenantId: string | null; userId: string | null; email: string; success: boolean; reason?: string | null; ip?: string | null; userAgent?: string | null }): Promise<void>;
    findApiKeyByHash(hash: string): Promise<ApiKeyRecord | null>;
    touchApiKey(id: string): Promise<void>;
    setPassword(userId: string, passwordHash: string): Promise<void>;
    /** Active (not revoked, not expired) refresh sessions of one user. */
    listSessions(userId: string): Promise<SessionInfo[]>;
    /** Revokes the session's whole token family, only if it belongs to the user. */
    revokeSessionOf(userId: string, sessionId: string): Promise<boolean>;
    getMfaState(userId: string): Promise<MfaState | null>;
    startMfaEnrollment(userId: string, secretEnc: string): Promise<void>;
    enableMfa(userId: string, recoveryHashes: string[], step: number): Promise<void>;
    disableMfa(userId: string): Promise<void>;
    /** Removes a recovery code if present; true if it was valid (single use). */
    consumeRecoveryCode(userId: string, hash: string): Promise<boolean>;
    setMfaLastStep(userId: string, step: number): Promise<void>;
  };
  webhookDeliveries: {
    enqueue(d: { id: string; webhookId: string; tenantId: string; event: string; payload: Json }): Promise<void>;
    due(now: Date, limit: number): Promise<WebhookDeliveryRecord[]>;
    markResult(id: string, r: { status: string; attempts: number; nextAttemptAt: Date | null; lastError: string | null }): Promise<void>;
    getWebhook(id: string): Promise<WebhookRecord | null>;
  };
  audit: { write(tenantId: string | null, d: AuditInput): Promise<void> };
  stats: {
    overview(now: Date): Promise<PlatformStats>;
    dbPing(): Promise<number>;
  };
  seed: {
    syncPermissions(items: ReadonlyArray<{ code: string; group: string; description: string }>): Promise<void>;
    upsertPlan(d: { code: string; name: string; limits: Json }): Promise<PlanRecord>;
  };
}

export interface DataStore {
  platform: PlatformRepos;
  /** Returns repos hard-bound to the tenant. The ONLY way to touch tenant-owned data. */
  forTenant(tenantId: string): TenantScopedRepos;
  disconnect(): Promise<void>;
}

You are a Principal Software Architect, Senior Full-Stack Engineer,
SaaS Architect, UI/UX Designer, DevSecOps Engineer and AI Systems Engineer.

I want you to architect and build a production-grade, futuristic,
fully configurable MULTI-TENANT CUSTOMER SUPPORT + AI TICKETING SaaS
platform.

PROJECT TYPE:
Enterprise-grade multi-tenant customer support, helpdesk, ticketing,
workflow automation and AI-powered escalation prediction platform.

IMPORTANT:
This must NOT be designed specifically for one company.

It must be a generic SaaS product that can be deployed for:
- Retail companies
- IT companies
- E-commerce companies
- Banks/fintech
- Telecom
- Healthcare
- Logistics
- Universities
- Government organizations
- Any company with customer/support operations

NO COMPANY-SPECIFIC LOGIC.
NO HARDCODED DEPARTMENTS.
NO HARDCODED ROLES.
NO HARDCODED TICKET CATEGORIES.
NO HARDCODED SLA.
NO HARDCODED BRANDING.
NO HARDCODED AI PROVIDER.
NO HARDCODED ESCALATION LEVELS.

Everything must be configurable through the Admin UI.

====================================================
1. CORE PRODUCT CONCEPT
====================================================

Build a multi-tenant SaaS platform.

Example:

Platform
│
├── Tenant A – Retail Company
│   ├── Departments
│   │   ├── Billing
│   │   ├── IT
│   │   ├── Store Operations
│   │   └── HR
│   │
│   ├── L1 Agents
│   ├── L2 Specialists
│   ├── L3 Experts
│   └── Managers/Admins
│
├── Tenant B – E-commerce Company
│   ├── Orders
│   ├── Payments
│   ├── Delivery
│   └── Technical Support
│
└── Tenant C – Another Company
    └── Completely different configuration

Every tenant must be isolated.

Tenant A must NEVER be able to access:
- Tenant B users
- Tenant B tickets
- Tenant B departments
- Tenant B AI configuration
- Tenant B reports
- Tenant B files
- Tenant B database records

====================================================
2. SINGLE LOGIN SYSTEM
====================================================

Create ONE modern login page.

The login page should support:

- Customer login
- Agent login
- L1/L2/L3 users
- Department managers
- Tenant administrators
- Super administrators

Do NOT create separate login pages.

After authentication, determine:

tenant
+
user
+
role
+
permissions
+
department
+
organization hierarchy

and automatically redirect the user to the correct dashboard.

Example:

Customer
→ Customer Dashboard

L1 Agent
→ Agent Dashboard

L2 Agent
→ L2 Queue / Agent Dashboard

L3 Specialist
→ Specialist Dashboard

Department Manager
→ Department Dashboard

Tenant Admin
→ Tenant Admin Dashboard

Platform Super Admin
→ SaaS Administration Dashboard

Use RBAC + configurable permissions.

====================================================
3. TENANT MANAGEMENT
====================================================

Create a complete SaaS tenant management system.

Platform Super Admin must be able to:

- Create tenant
- Disable tenant
- Activate tenant
- Suspend tenant
- Delete/archive tenant
- Configure tenant name
- Configure tenant logo
- Configure favicon
- Configure brand colors
- Configure timezone
- Configure language
- Configure date/time format
- Configure business hours
- Configure holidays
- Configure subscription/plan
- Configure AI provider
- Configure ticket settings
- Configure SLA
- Configure departments
- Configure roles
- Configure escalation hierarchy
- Configure notification settings
- Configure authentication settings
- Configure integrations

Each tenant should have its own configuration.

====================================================
4. ORGANIZATION HIERARCHY
====================================================

Do NOT hardcode L1, L2 and L3.

Instead create a configurable hierarchy engine.

Example:

Customer
↓
L1 Support
↓
L2 Technical Specialist
↓
L3 Senior Specialist
↓
Department Manager
↓
Regional Manager
↓
Head of Support

But another tenant may configure:

Customer
↓
Support Executive
↓
Technical Team
↓
Senior Engineer
↓
Manager

Another tenant could have:

Tier 1
Tier 2
Tier 3
Tier 4
Tier 5

The system must support dynamic levels.

Admin should be able to:

- Create level
- Rename level
- Reorder level
- Delete level
- Define permissions
- Define escalation conditions
- Define escalation timeout
- Assign departments
- Assign users
- Define who can escalate to whom

====================================================
5. DEPARTMENT MANAGEMENT
====================================================

Departments must be completely dynamic.

Admin UI:

Departments
→ Add Department

Examples:

Billing
IT Support
Technical Support
HR
Finance
Operations
Store Operations
Logistics
Sales
Customer Care

But these are only examples.

Database must NOT contain hardcoded departments.

Each department can have:

- Name
- Code
- Description
- Manager
- Members
- Ticket categories
- Priority rules
- SLA
- Escalation hierarchy
- Working hours
- Notification rules
- AI configuration
- Auto-routing rules

====================================================
6. DYNAMIC TICKET CREATION
====================================================

Create a powerful configurable ticket creation system.

Customer should see:

Create Ticket

Then dynamically display fields based on tenant configuration.

Example:

Department:
[ Billing ▼ ]

Category:
[ Payment Issue ▼ ]

Subcategory:
[ Refund ▼ ]

Priority:
[ Medium ▼ ]

Subject:
[................]

Description:
[................]

Attachment:
[ Upload ]

Another company might have:

Department:
IT

Category:
Hardware

Device:
Laptop

Location:
Store 105

Asset ID:
XXXX

These fields must come from database/configuration.

DO NOT hardcode forms.

Create a dynamic form builder.

Admin can create:

- Text fields
- Number fields
- Dropdown
- Multi-select
- Radio buttons
- Checkbox
- Date
- Date/time
- File upload
- User selector
- Department selector
- Location selector
- Asset selector

====================================================
7. AUTOMATIC TICKET ROUTING
====================================================

Build a configurable ticket routing engine.

Ticket can automatically route based on:

- Department
- Category
- Subcategory
- Location
- Priority
- Customer type
- Keywords
- AI classification
- Agent availability
- Agent workload
- Skill
- SLA
- Business hours

Example:

Customer submits:

"Payment deducted but transaction failed"

AI detects:

Department = Billing
Category = Payment
Priority = High

System automatically assigns:

Billing → L1 Billing Queue

If unresolved within configured SLA:

L1
↓
L2

Then:

L2
↓
L3

Then:

L3
↓
Manager

Everything configurable.

====================================================
8. AI PROVIDER ABSTRACTION
====================================================

Do NOT hardcode OpenAI or any single AI provider.

Create an AI Provider abstraction layer.

Supported providers should include:

- OpenAI
- Ollama
- Gemini
- Anthropic
- OpenRouter
- JEV AI / other compatible providers
- Self-hosted models
- Custom OpenAI-compatible APIs

Admin should be able to select:

AI Provider:
[ Ollama ▼ ]

Model:
[ qwen / llama / etc ]

API Key:
[ ******** ]

Base URL:
[ configurable ]

Temperature:
[ configurable ]

Max Tokens:
[ configurable ]

Embedding Model:
[ configurable ]

System Prompt:
[ configurable ]

AI Features:
[x] Sentiment Analysis
[x] Ticket Classification
[x] Priority Prediction
[x] Escalation Prediction
[x] Summarization
[x] Suggested Reply
[x] Knowledge Search
[x] Auto Tagging

Never expose API keys to frontend clients.

Encrypt sensitive credentials.

====================================================
9. AI SENTIMENT + ESCALATION ENGINE
====================================================

Implement the core concept from the original project.

Every incoming message can be analyzed for:

- Sentiment
- Emotion
- Intent
- Topic
- Priority
- Urgency
- Escalation probability
- Customer frustration
- Repeated issue
- SLA risk

Maintain conversation-level sentiment.

Example:

Message 1 → Positive
Message 2 → Neutral
Message 3 → Negative
Message 4 → Very Negative

System detects worsening sentiment.

Escalation Risk:

32%
→ 54%
→ 78%
→ 91%

At configurable threshold:

ALERT SUPERVISOR

The risk model should consider:

- Sentiment trend
- Number of replies
- Response time
- Reopen count
- Priority
- SLA breach risk
- Customer history
- Department
- Ticket age
- Previous escalations

AI must be assistive.

Human agents/supervisors remain responsible for final decisions.

====================================================
10. AGENT DASHBOARD
====================================================

Create a modern agent workspace.

Dashboard should include:

- My Tickets
- Assigned Tickets
- Unassigned Tickets
- Priority Tickets
- SLA At Risk
- Escalated Tickets
- AI Risk Alerts
- Waiting for Customer
- Waiting for Internal Team
- Resolved
- Closed

Ticket workspace:

------------------------------------------------
Customer Information
------------------------------------------------
Customer Name
Customer ID
Company
Previous Tickets
Customer History
Sentiment Trend

------------------------------------------------
Ticket
------------------------------------------------
Subject
Description
Priority
Department
Category
Status
SLA
Assigned Agent

------------------------------------------------
Conversation
------------------------------------------------
Customer Message
Agent Reply
Internal Note
Attachments

------------------------------------------------
AI Assistant
------------------------------------------------
Sentiment: Negative
Escalation Risk: 78%
Suggested Category: Billing
Suggested Priority: High

Suggested Reply:
[AI-generated response]

[Use Reply]
[Regenerate]
[Edit]

------------------------------------------------

Agents should be able to:

- Reply
- Add internal note
- Assign
- Reassign
- Escalate
- Change priority
- Change category
- Add tags
- Attach files
- Mention colleagues
- Resolve
- Reopen
- Merge tickets
- Split tickets
- Link tickets

====================================================
11. CUSTOMER DASHBOARD
====================================================

Customer portal should be extremely simple.

Customer can:

- Create ticket
- View tickets
- Search tickets
- Reply
- Upload files
- Track status
- See SLA information where appropriate
- Reopen eligible tickets
- Rate support
- View knowledge base
- Contact support

Modern UX.

Minimal complexity.

====================================================
12. ADMIN DASHBOARD
====================================================

Build a comprehensive tenant administration dashboard.

Main dashboard:

Total Tickets
Open Tickets
Resolved Tickets
Escalated Tickets
SLA Breaches
Average Resolution Time
Average First Response
Customer Satisfaction
AI Escalation Risk
Department Performance
Agent Workload

Charts:

- Tickets over time
- Tickets by department
- Tickets by category
- Tickets by priority
- Sentiment distribution
- Escalation trend
- SLA performance
- Agent workload
- Resolution time
- Customer satisfaction

Allow:

Today
7 Days
30 Days
90 Days
Custom Range

====================================================
13. SUPER ADMIN DASHBOARD
====================================================

Platform owner dashboard.

Show:

Total Tenants
Active Tenants
Users
Tickets
AI Requests
AI Token Usage
Storage Usage
API Usage
System Health
Errors
Failed Jobs

Tenant management table:

Tenant
Plan
Users
Tickets
AI Usage
Status
Created
Actions

====================================================
14. ROLE & PERMISSION BUILDER
====================================================

Create a visual permission management system.

Admin can create:

Role:
[Technical Supervisor]

Permissions:

Tickets
[x] View
[x] Create
[x] Edit
[x] Assign
[x] Escalate
[x] Resolve
[ ] Delete

Users
[x] View
[ ] Create
[ ] Delete

Reports
[x] View

AI
[x] View AI Analysis
[x] Generate Reply

Configuration
[ ] Manage

Do not hardcode permissions.

Use permission-based authorization.

====================================================
15. WORKFLOW BUILDER
====================================================

Create a visual workflow builder.

Example:

Ticket Created
↓
AI Classification
↓
Department Detection
↓
Priority Detection
↓
Assign L1
↓
Wait 4 Hours
↓
SLA Risk?
├── No → Continue
└── Yes → Escalate L2
              ↓
          Notify Manager

Admin should be able to visually configure workflows.

Support:

IF
AND
OR
THEN
WAIT
ESCALATE
ASSIGN
NOTIFY
WEBHOOK
AI CLASSIFY
AI ANALYZE
CHANGE STATUS

====================================================
16. SLA MANAGEMENT
====================================================

SLA must be configurable per tenant.

Admin can define:

First Response SLA
Resolution SLA
Priority-based SLA
Department-based SLA
Category-based SLA
Business hours
Holidays

Example:

Critical → 30 min
High → 2 hours
Medium → 8 hours
Low → 24 hours

These values are examples only.

Nothing should be hardcoded.

====================================================
17. NOTIFICATION ENGINE
====================================================

Build configurable notification system.

Channels:

- In-app
- Email
- SMS
- WhatsApp
- Push
- Webhook

Admin can define:

When ticket created
When assigned
When escalated
When SLA near breach
When SLA breached
When customer replies
When ticket resolved

Template editor:

Subject
Message
Variables

Example:

{{customer.name}}
{{ticket.id}}
{{ticket.priority}}
{{agent.name}}
{{department.name}}

====================================================
18. KNOWLEDGE BASE
====================================================

Create tenant-specific knowledge bases.

Features:

- Articles
- Categories
- Search
- Tags
- Versioning
- Draft
- Published
- Archived
- Access control

AI can use knowledge base content through RAG.

Architecture:

Documents
↓
Chunking
↓
Embeddings
↓
Vector Database
↓
Retrieval
↓
LLM
↓
Answer

Tenant data must remain isolated.

====================================================
19. MULTI-TENANT ARCHITECTURE
====================================================

Use proper tenant isolation.

Every tenant-owned entity must be associated with:

tenant_id

Never trust tenant_id from frontend requests.

Determine tenant from authenticated context/session/token.

Implement:

- Tenant middleware
- RBAC
- Permission middleware
- Data isolation
- API authorization
- Audit logging

Consider PostgreSQL Row-Level Security where appropriate.

====================================================
20. SECURITY
====================================================

Implement enterprise security.

Requirements:

- Secure authentication
- JWT/session strategy
- Refresh tokens
- Password hashing
- MFA-ready architecture
- RBAC
- Permission checks
- Tenant isolation
- CSRF protection where applicable
- XSS protection
- SQL injection protection
- Rate limiting
- API validation
- Secure file upload
- Encryption for sensitive configuration
- Audit logs
- Login history
- Session management

API keys must NEVER appear in:

- frontend code
- browser localStorage
- logs
- URLs
- error messages

====================================================
21. AUDIT LOGGING
====================================================

Track important actions.

Example:

User:
Rama

Action:
Changed ticket priority

Old:
Medium

New:
High

Time:
Timestamp

IP:
...

Tenant:
Tenant ID

Also log:

- Login
- Logout
- Ticket changes
- Assignment
- Escalation
- Permission changes
- AI configuration changes
- User creation
- User deletion
- Workflow changes

====================================================
22. MODERN UI/UX
====================================================

Design a futuristic but professional enterprise SaaS interface.

Do NOT make it look like a generic AI-generated dashboard.

Design principles:

- Clean
- Premium
- Fast
- Minimal
- Responsive
- Accessible
- Data-dense where necessary
- Excellent typography
- Consistent spacing
- Clear hierarchy
- Dark/light mode
- Keyboard shortcuts
- Command palette
- Responsive tables
- Advanced filtering
- Search everywhere

Use modern SaaS patterns similar to high-quality enterprise products.

Create:

- Design system
- Reusable components
- Cards
- Tables
- Charts
- Modals
- Drawers
- Forms
- Toasts
- Notifications
- Empty states
- Loading states
- Error states
- Skeleton loaders

====================================================
23. TECH STACK
====================================================

Use a modern scalable stack.

FRONTEND:

Next.js
React
TypeScript
Tailwind CSS
shadcn/ui
TanStack Query
React Hook Form
Zod
Recharts / ECharts

BACKEND:

Node.js
TypeScript
NestJS OR Fastify

DATABASE:

PostgreSQL

ORM:

Prisma OR Drizzle

CACHE:

Redis

QUEUE:

BullMQ

REAL-TIME:

WebSockets / Socket.IO

AI SERVICE:

Python
FastAPI

ML:

PyTorch
Hugging Face Transformers
Scikit-learn

VECTOR DATABASE:

pgvector initially

Storage:

S3-compatible object storage

AUTH:

Secure session/JWT architecture
OAuth-ready

CONTAINERIZATION:

Docker
Docker Compose

REVERSE PROXY:

Nginx

OBSERVABILITY:

Structured logging
Metrics
Health checks
Error tracking

====================================================
24. DATABASE DESIGN
====================================================

Create a normalized and scalable schema.

Core entities:

Tenant
TenantSettings
Subscription
User
Role
Permission
RolePermission
Department
DepartmentMember
HierarchyLevel
Ticket
TicketMessage
TicketAttachment
TicketCategory
TicketField
TicketFieldValue
TicketTag
TicketAssignment
TicketEscalation
TicketStatus
SLA
Workflow
WorkflowNode
WorkflowExecution
Notification
NotificationTemplate
AIProvider
AIConfiguration
AIUsage
AIAnalysis
SentimentRecord
EscalationRisk
KnowledgeBase
KnowledgeArticle
Embedding
AuditLog
Integration
Webhook
APIKey

Use UUIDs.

Add:

created_at
updated_at
created_by
updated_by

where appropriate.

Use proper indexes.

====================================================
25. NO HARD-CODED BUSINESS LOGIC
====================================================

This is one of the most important requirements.

BAD:

if department == "Billing":
    assign_billing_team()

GOOD:

load routing rule from database/configuration.

BAD:

if priority == "High":
    escalate_to_L2()

GOOD:

load escalation policy configured by tenant admin.

BAD:

roles = ["Admin", "Agent", "Customer"]

GOOD:

roles are database-driven.

BAD:

departments = ["IT", "Billing", "HR"]

GOOD:

departments are tenant-configurable.

The platform must behave like a product, not a project customized for one company.

====================================================
26. CONFIGURATION CENTER
====================================================

Create:

ADMIN
→ SETTINGS

Sections:

General
Organization
Branding
Users
Roles
Permissions
Departments
Hierarchy
Ticket Configuration
Categories
Custom Fields
Workflows
SLA
Notifications
AI
AI Providers
Models
Knowledge Base
Integrations
API
Webhooks
Security
Authentication
Audit Logs
Billing
Subscription

Everything configurable through UI.

====================================================
27. API-FIRST ARCHITECTURE
====================================================

Create clean REST APIs or REST + GraphQL where appropriate.

Examples:

POST /api/auth/login
POST /api/tickets
GET /api/tickets
GET /api/tickets/:id
PATCH /api/tickets/:id
POST /api/tickets/:id/escalate
POST /api/tickets/:id/messages

Admin:

GET /api/admin/users
POST /api/admin/users
GET /api/admin/departments
POST /api/admin/departments
GET /api/admin/workflows
POST /api/admin/workflows

AI:

POST /api/ai/analyze
POST /api/ai/sentiment
POST /api/ai/classify
POST /api/ai/escalation-risk

Use consistent API responses.

====================================================
28. SEARCH
====================================================

Global search should support:

Tickets
Customers
Users
Departments
Articles
Messages

Filters:

Status
Priority
Department
Agent
Category
Date
SLA
Sentiment
Escalation Risk

====================================================
29. ANALYTICS
====================================================

Provide tenant-specific analytics.

Metrics:

Ticket volume
Resolution time
First response time
SLA compliance
Escalation rate
Sentiment trend
Agent workload
Department workload
Customer satisfaction
Reopen rate
AI prediction statistics

AI model metrics:

Precision
Recall
F1
ROC-AUC

Keep model evaluation separate from operational dashboard metrics.

====================================================
30. SAAS BILLING ARCHITECTURE
====================================================

Make the architecture subscription-ready.

Plans can be configured:

Free
Starter
Professional
Enterprise

Possible limits:

Users
Agents
Tickets
Storage
AI requests
API calls
Knowledge-base size

Do not hardcode these limits.

====================================================
31. FRONTEND ROUTE STRUCTURE
====================================================

Example:

/login

/customer
/customer/tickets
/customer/tickets/new
/customer/tickets/[id]

/agent
/agent/tickets
/agent/tickets/[id]
/agent/queue

/admin
/admin/dashboard
/admin/users
/admin/departments
/admin/roles
/admin/hierarchy
/admin/workflows
/admin/sla
/admin/ai
/admin/integrations
/admin/settings

/super-admin
/super-admin/dashboard
/super-admin/tenants
/super-admin/usage
/super-admin/system

Use route guards based on permissions.

====================================================
32. RESPONSIVENESS
====================================================

Must work on:

Desktop
Laptop
Tablet
Mobile

The agent workspace should be optimized for desktop.

Customer portal should be highly mobile friendly.

====================================================
33. DEVELOPER EXPERIENCE
====================================================

Provide:

.env.example
Docker Compose
Database migrations
Seed system
API documentation
OpenAPI/Swagger
README
Architecture documentation
ER diagram
API documentation
Deployment documentation

Create development:

npm run dev

Production:

Docker Compose / Kubernetes-ready architecture.

====================================================
34. TESTING
====================================================

Implement:

Unit tests
Integration tests
API tests
Authentication tests
RBAC tests
Tenant-isolation tests
Workflow tests
AI service tests
Ticket lifecycle tests
E2E tests

MOST IMPORTANT TEST:

Tenant A must NEVER access Tenant B data.

====================================================
35. SEED DATA
====================================================

Create demo data through seed scripts only.

Example tenant:

"Demo Retail"

Departments:

IT
Billing
Operations

Roles:

Customer
L1 Agent
L2 Agent
L3 Specialist
Manager
Admin

But these must be seed data, NOT hardcoded platform logic.

====================================================
36. AI ARCHITECTURE
====================================================

Create:

AIProviderInterface

Example:

OpenAIProvider
OllamaProvider
GeminiProvider
AnthropicProvider
OpenRouterProvider
CustomOpenAICompatibleProvider

The application should communicate with the interface rather than directly
calling a specific vendor.

Example:

AIService
    ↓
AIProviderInterface
    ↓
Selected Provider

Tenant configuration determines which provider is used.

====================================================
37. FUTURE EXTENSIBILITY
====================================================

Architect the system so future modules can be added without rewriting
the core.

Potential future modules:

- WhatsApp support
- Email ticket ingestion
- Voice support
- Chatbot
- AI voice agent
- Mobile app
- Asset management
- CMDB
- Employee helpdesk
- ITSM
- Change management
- Incident management
- Problem management
- Service requests
- Knowledge management
- Customer feedback
- CSAT/NPS
- Advanced RAG
- AI autonomous agents

====================================================
38. FINAL PRODUCT REQUIREMENT
====================================================

Do not build a simple CRUD ticketing application.

Build a genuine configurable SaaS architecture.

The final system should allow me to onboard a completely new company
without modifying source code.

Example:

I create:

TENANT:
ABC Retail

Then through Admin UI I configure:

Branding
Departments
Roles
Hierarchy
Ticket categories
Custom fields
SLAs
Workflows
Agents
Permissions
AI provider
AI model
Notification rules

Then another company:

XYZ Logistics

can have completely different:

Departments
Hierarchy
Ticket forms
Workflows
SLAs
Roles
Branding
AI provider
Business rules

without changing the application source code.

====================================================
39. IMPLEMENTATION APPROACH
====================================================

Do NOT generate the entire application blindly in one step.

First produce:

1. System architecture
2. Architecture diagram
3. Module breakdown
4. Database ERD
5. Database schema
6. Authentication architecture
7. Multi-tenancy strategy
8. RBAC strategy
9. Workflow architecture
10. AI provider architecture
11. API specification
12. Frontend route architecture
13. UI design system
14. Folder structure
15. Development roadmap

Then implement in phases.

PHASE 1:
Foundation
- Monorepo
- Database
- Authentication
- Tenant system
- RBAC

PHASE 2:
Users
- Roles
- Permissions
- Departments
- Hierarchy

PHASE 3:
Ticketing
- Ticket creation
- Dynamic forms
- Assignment
- Conversation
- Attachments
- Status

PHASE 4:
Workflow
- SLA
- Escalation
- Routing
- Automation

PHASE 5:
AI
- Provider abstraction
- Sentiment
- Classification
- Escalation prediction
- AI assistant

PHASE 6:
Dashboards
- Customer
- Agent
- Manager
- Tenant Admin
- Super Admin

PHASE 7:
Knowledge Base + RAG

PHASE 8:
Notifications + Integrations

PHASE 9:
Analytics

PHASE 10:
Security hardening
Testing
Performance
Deployment

====================================================
40. QUALITY BAR
====================================================

Think like a team building a commercial SaaS product.

Prioritize:

Scalability
Security
Maintainability
Tenant isolation
Configurability
Performance
Accessibility
Observability
Developer experience
Excellent UX

Avoid:

Hardcoded business rules
Duplicated logic
Vendor lock-in
Tight coupling
Poor database design
Direct AI-provider calls throughout the application
Frontend-controlled authorization
Tenant data leakage
Monolithic unstructured code

Every major design decision should favor:

CONFIGURATION > HARD-CODING
ABSTRACTION > VENDOR LOCK-IN
MULTI-TENANCY > SINGLE-COMPANY LOGIC
RBAC > FIXED ROLES
WORKFLOW ENGINE > IF/ELSE BUSINESS LOGIC
API-FIRST > FRONTEND-COUPLED LOGIC
SECURITY > CONVENIENCE

Start by presenting the complete architecture and implementation plan.
Do not start coding until the architecture is clearly defined.

                    ┌──────────────────────────┐
                    │      SaaS PLATFORM       │
                    └────────────┬─────────────┘
                                 │
                ┌────────────────▼────────────────┐
                │       SINGLE LOGIN PAGE         │
                └────────────────┬────────────────┘
                                 │
                    Authentication + Tenant
                                 │
          ┌──────────────────────┼──────────────────────┐
          │                      │                      │
       CUSTOMER                AGENT                 ADMIN
          │                      │                      │
          │              ┌───────┼────────┐             │
          │              │       │        │             │
          │             L1      L2       L3        CONFIGURATION
          │              │       │        │             │
          │              └───────┼────────┘             │
          │                      │                      │
          └──────────────────────┼──────────────────────┘
                                 │
                         TICKET ENGINE
                                 │
              ┌──────────────────┼──────────────────┐
              │                  │                  │
           ROUTING             SLA              WORKFLOW
              │                  │                  │
              └──────────────────┼──────────────────┘
                                 │
                            AI ENGINE
                                 │
       ┌──────────────┬──────────┼──────────┬──────────────┐
       │              │          │          │              │
   Sentiment      Classify    Priority   Escalation      RAG
       │              │          │          │              │
       └──────────────┴──────────┼──────────┴──────────────┘
                                 │
                        AI PROVIDER LAYER
                                 │
       ┌──────────┬──────────┬───┴────┬──────────┬──────────┐
       │          │          │        │          │          │
     OpenAI     Ollama    Gemini   Anthropic  OpenRouter  Custom

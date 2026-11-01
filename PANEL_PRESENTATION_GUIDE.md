# Minor Project Panel Presentation Guide
## Problem Statement #15: AI-Driven Customer Sentiment & Escalation Prediction System

> **College / Evaluation Panel Ready**  
> **Tenant**: `demo-retail` (Demo Retail Enterprise)  
> **Universal Password for ALL Accounts**: `ChangeMe-12345`  
> **API Server**: `http://localhost:4000` | **Web UI**: `http://localhost:3100`

---

## 1. Problem Statement Requirements Mapping

| # | Problem Statement Requirement | Implementation in System | Where to Showcase to Panel |
|---|-------------------------------|--------------------------|----------------------------|
| **1** | **Real-Time Sentiment Analysis** on incoming messages | Integrated Groq LLM pipeline (`openai/gpt-oss-20b`, ~360ms) + Lexical fallbacks calculating polarity `[-1.0, +1.0]`, discrete sentiment (`very_negative` to `very_positive`), emotion, frustration score, and urgency per turn. | Open any ticket in `/agent/tickets/[id]`. Show the inline sentiment badges on message cards and the live Assistant panel. |
| **2** | **Escalation-Risk Prediction Model** based on patterns | Multi-factor risk engine computing 0–100% risk score using: sentiment velocity across turns, repeated unresolved reopen cycles, SLA deadline urgency, high dollar impact keywords, and priority weighting. | AI Assistant Sidebar showing **Escalation Risk Score**, contributing risk factor breakdown, and sentiment trajectory sparkline. |
| **3** | **Automated Alerts to Supervisors** for high-risk conversations | Deterministic event engine emits `ticket.escalation_risk` when risk ≥ 70%. In-app notification dispatcher routes direct alerts to the assigned Department Manager / Escalations Lead. | Log in as **Elena Vance** (`supervisor@demo-retail.local`). Click bell icon in header to view unread urgent escalation risk alerts. |
| **4** | **Historical Trend Dashboards** (sentiment over time, by agent/team) | Executive Analytics & Operations Dashboard: 30-day sentiment timeline, risk score distribution histogram, department-by-department average sentiment, and live Escalation Risk Watchlist. | Navigate to `/manager/reports` or `/manager` as **Elena Vance** or **David Kim**. |
| **5** | **Integration with Chat / Support Pipeline** | Full multi-tenant ticketing platform with dynamic forms, SLA timers, routing rules, RBAC, knowledge base grounding, and audit logging. | Customer files a ticket (`/customer`), Agent reviews live (`/agent`), Manager supervises (`/manager`). |

---

## 2. Enterprise Organization Structure (5 Departments & 16 Users)

All demo accounts share the password: **`ChangeMe-12345`**.

### The 5 Active Departments:
1. **IT Systems & Cloud Infrastructure** (`IT`) — Managed by **Elena Vance**
2. **Billing & Accounts Receivable** (`BILL`) — Managed by **Rachel Adams**
3. **Retail & Hardware Field Operations** (`OPS`) — Managed by **Carlos Mendez**
4. **Enterprise Customer Success** (`CS`) — Managed by **Jessica Taylor**
5. **Security, Privacy & Compliance** (`SEC`) — Managed by **Elena Vance**

---

### The 16 Realistic Users by Role:

#### A. Platform / CX Leadership (Administrator — `/admin`)
| Name | Email | Title / Responsibility |
|------|-------|------------------------|
| **David Kim** | `admin@demo-retail.local` | Director of CX & Enterprise Administrator |

#### B. Supervisors & Department Heads (Managers — `/manager`)
| Name | Email | Department / Role |
|------|-------|-------------------|
| **Elena Vance** | `supervisor@demo-retail.local` | **PRIMARY DEMO ACCOUNT**: Head of Customer Escalations & IT Support |
| **Rachel Adams** | `manager.billing@demo-retail.local` | Head of Billing & Financial Operations |
| **Carlos Mendez** | `manager.ops@demo-retail.local` | Director of Retail & Hardware Field Operations |
| **Jessica Taylor** | `manager.cs@demo-retail.local` | Head of Enterprise Customer Success |

#### C. Specialists & Engineers (Agents — `/agent`)
| Name | Email | Specialty & Department |
|------|-------|------------------------|
| **Marcus Brody** | `agent@demo-retail.local` | Tier 1 Incident Specialist (IT & Field Ops) |
| **Sarah Chen** | `agent2@demo-retail.local` | Tier 2 Senior Systems Engineer (IT & Billing) |
| **Vikram Patel** | `agent.billing@demo-retail.local` | Accounts & Revenue Specialist (Billing) |
| **James Wilson** | `agent.ops@demo-retail.local` | POS Hardware Logistics Specialist (Field Ops) |
| **Maya Lin** | `agent.cs@demo-retail.local` | Enterprise Accounts Success Specialist (Customer Success) |
| **Liam Torres** | `agent.sec@demo-retail.local` | Security & Compliance Analyst (Security & IT) |

#### D. Diverse Enterprise & Retail Clients (Customers — `/customer`)
| Name | Email | Company & Persona |
|------|-------|-------------------|
| **Alex Morgan** | `customer@demo-retail.local` | Lead DevOps Engineer, TechCorp Enterprise |
| **Sophia Martinez** | `customer2@demo-retail.local` | Store Operations Lead, Metro Retail Stores |
| **Daniel Wu** | `customer.fintech@demo-retail.local` | VP of Engineering, QuantumPay Global |
| **Emma Watson** | `customer.logistics@demo-retail.local` | Supply Chain Director, SwiftLine Freight |
| **Priya Sharma** | `customer.retail@demo-retail.local` | Regional Store Manager, Apex Department Stores |

---

## 3. Six Curated Showcase Tickets Across Departments

### Ticket 1: Sev-1 Webhook Gateway 504 Timeouts (IT Department)
- **Subject**: `Production Webhook Gateway 504 Timeouts affecting payment settlement`
- **Customer**: Alex Morgan (TechCorp Enterprise) | **Assignee**: Marcus Brody | **Manager**: Elena Vance
- **Priority**: Critical (15 min SLA) | **Status**: Open
- **Escalation Risk**: **91% (Active Supervisor Alert)**
- **Sentiment Trajectory**: `+0.05` $\to$ `-0.55` $\to$ `-0.92` (Severe frustration / contract penalties threat)
- **Key Talking Point for Panel**: *"Notice how the customer started polite, but when the initial support reply suggested client-side network issues, the customer escalated. The AI model detected a severe negative sentiment trajectory (+0.05 to -0.92) and calculated a 91% risk score, immediately triggering a high-priority alert on Elena Vance's dashboard."*

### Ticket 2: Duplicate $14,500 Subscription Charge (Billing Department)
- **Subject**: `Duplicate Enterprise Annual Subscription charge ($14,500) on corporate AMEX`
- **Customer**: Alex Morgan (TechCorp) | **Assignee**: Vikram Patel | **Manager**: Rachel Adams
- **Priority**: High | **Status**: Open
- **Escalation Risk**: **81% (Active Supervisor Alert)**
- **Trajectory**: `-0.20` $\to$ `-0.74` (Customer rejected standard 2-day bank investigation SLA due to credit line freeze)
- **Key Talking Point for Panel**: *"Here the escalation engine caught financial risk: high transaction value ($14,500) coupled with explicit customer rejection of standard turnaround times."*

### Ticket 3: Warehouse Scanners Delivery (Field Operations — CSAT Recovery)
- **Subject**: `Damaged warehouse barcode scanners batch delivery (Order #PO-88412)`
- **Customer**: Sophia Martinez (Metro Retail) | **Assignee**: James Wilson | **Manager**: Carlos Mendez
- **Priority**: High | **Status**: Resolved | **Rating**: 5 Stars
- **Trajectory**: `-0.80` (Damaged delivery) $\to$ `+0.20` (Priority replacement dispatched) $\to$ `+0.85` (Arrived before audit)
- **Key Talking Point for Panel**: *"This showcases de-escalation tracking. The system detects when an agent successfully rescues a failing customer relationship, reflected in the +0.85 sentiment recovery and 5-star customer rating."*

### Ticket 4: Store #402 POS Terminal Reopened Incident (Field Operations)
- **Subject**: `Store #402 POS Checkout Terminal touchscreen unresponsive`
- **Customer**: Sophia Martinez | **Assignee**: Marcus Brody | **Department**: Field Operations
- **Priority**: High | **Status**: Waiting
- **Escalation Risk**: **76%** | **Escalated**: L1 Support $\to$ L2 Technical
- **Key Talking Point for Panel**: *"Demonstrates multi-tier hierarchy and reopen detection: when an issue recurs after being closed, the risk model spikes the score and tracks the formal escalation handoff."*

### Ticket 5: Enterprise QBR SLA Breach Penalty (Customer Success Department)
- **Subject**: `Enterprise Contract QBR SLA Breach Penalty Notice ($25,000 credit dispute)`
- **Customer**: Daniel Wu (QuantumPay Global) | **Assignee**: Maya Lin | **Manager**: Jessica Taylor
- **Priority**: Critical | **Status**: Open
- **Escalation Risk**: **88% (Active Supervisor Alert)**
- **Trajectory**: `-0.65` $\to$ `-0.88` (Customer procurement threatened contract cancellation / vendor transition)
- **Key Talking Point for Panel**: *"Catches business churn threats: the AI detected an ultimatum threatening contract termination ahead of a procurement vote, alerting Jessica Taylor immediately."*

### Ticket 6: SOC2 Type II Audit Evidence Report (Security Department — Low Risk Benchmark)
- **Subject**: `SOC2 Type II Annual Audit Evidence & Pentest Vulnerability Assessment Report`
- **Customer**: Emma Watson (SwiftLine Freight) | **Assignee**: Liam Torres | **Manager**: Elena Vance
- **Priority**: Medium | **Status**: Resolved | **Rating**: 5 Stars
- **Sentiment**: `+0.78` (Positive inquiry) | **Risk Score**: **8%**
- **Key Talking Point for Panel**: *"Acts as the positive control benchmark: routine enterprise requests receive low risk scores and swift compliance closure."*

---

## 4. Step-by-Step Live Panel Walkthrough Script (5-Minute Tour)

### Step 1: Boot the Platform
In terminal:
```powershell
cd d:\customer-support
npm run dev
```
Open browser to `http://localhost:3100`.

---

### Step 2: Log in as Elena Vance (Escalations Supervisor)
- **Email**: `supervisor@demo-retail.local`
- **Password**: `ChangeMe-12345`

#### What to Show the Panel:
1. **Automated Escalation Risk Notifications**:
   - Click the notification bell icon in the top header.
   - Point out the active high-risk alerts:
     - `High escalation risk on ticket #1 (91%)`
     - `High escalation risk on ticket #2 (81%)`
     - `High escalation risk on ticket #4 (76%)`
     - `High escalation risk on ticket #5 (88%)`
   - Explain: *"Our deterministic event engine routes high-risk conversation warnings directly to the department head without requiring supervisors to manually read every thread."*

2. **Operations Dashboard & Live Risk Watchlist**:
   - Go to `/manager`.
   - Show the **Escalation Risk Watchlist** table prominently displayed under the KPI tiles.
   - Show how it lists each high-risk ticket with its **Risk % Badge**, assignee, department, and an instant **Inspect Risk** link.

3. **5-Department Performance Metrics**:
   - Point to the **Department Performance** table:
     - IT Systems & Cloud Infrastructure
     - Billing & Accounts Receivable
     - Retail & Hardware Field Operations
     - Enterprise Customer Success
     - Security, Privacy & Compliance
   - Show that each department shows real-time metrics including **Average Sentiment** and **High-Risk Ticket Counts**.

4. **Historical Analytics & Model Accuracy**:
   - Scroll down to the analytics charts:
     - **Sentiment over time**: Positive, neutral, and negative trends across 30 days.
     - **Risk Score Distribution**: Categorized histogram across all tickets.
     - **Prediction Evaluation**: Compares AI risk predictions against actual resolution and reopen outcomes.

---

### Step 3: Deep-Dive into Showcase Ticket #1 (Agent View)
- Click `Inspect Risk` on Ticket #1 (or open it from `/agent/tickets`).

#### What to Show the Panel:
1. **Per-Message Sentiment Badges**:
   - Show the conversation turns:
     - Message 1 has a neutral sentiment pill (`+0.05`).
     - Message 3 has a bright red badge: `Very negative (-0.92)`.
   - Point out that agents can instantly recognize when a client relationship is deteriorating.
2. **AI Escalation Assistant Sidebar**:
   - Highlight the banner: `⚠️ Supervisor Alert Active — Escalation Risk > 70%`.
   - Point out the **Escalation Risk: 91%** gauge.
   - Expand the **Risk Factors**:
     - *Frustration Surge (+40% contribution)*
     - *Negative Sentiment Trajectory (+30% contribution)*
     - *Sev-1 Financial Impact (+21% contribution)*
   - Point to the **Sentiment Trend Sparkline**: `0.05 → -0.55 → -0.92`.
   - Point out the AI Root Cause Summary.

---

### Step 4: Show Queue Triage by Risk
- Click **Tickets** in the top navigation bar.
- On the sidebar, click the **AI High Risk** quick view.
- Show that the queue filters immediately to only tickets where `riskScore >= 70`.
- Explain how agents and supervisors use this queue to prioritize at-risk clients before SLA deadlines breach.

---

### Step 5: Department & Staff Management Tour
- Navigate to **Departments** (`/manager/departments` or `/admin/departments`).
- Show all 5 departments with their respective managers, member counts, and routing rules.
- Navigate to **Users** (`/manager/users` or `/admin/users`).
- Show the 16 realistic staff and client users across their respective roles.

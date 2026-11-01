from docx.shared import Inches, Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH
from report_builder.styles import (
    add_heading_1, add_heading_2, add_heading_3, add_p,
    add_styled_table, add_callout
)

def build_chapter_1(doc):
    add_heading_1(doc, "CHAPTER 1: INTRODUCTION", page_break=True)
    
    # -------------------------------------------------------------
    # 1.1 Background & Industry Context
    # -------------------------------------------------------------
    add_heading_2(doc, "1.1 Background & Industry Context")
    
    add_p(doc, 
        "In the contemporary global digital economy, customer support and incident management systems constitute "
        "the primary operational touchpoint between enterprise service providers and their end-users. With the "
        "widespread transition toward Software-as-a-Service (SaaS), cloud computing platforms, and digital-first "
        "business models, organizations now process billions of technical inquiries, billing queries, bug reports, "
        "and service disruption tickets annually. Customer service is no longer merely a peripheral cost center; "
        "rather, it functions as a critical determinant of customer retention, Net Promoter Score (NPS), and long-term "
        "enterprise valuation. Research by Bain & Company reveals that increasing customer retention rates by a mere "
        "5% increases profits by 25% to 95%, whereas a single catastrophic customer service failure frequently results "
        "in immediate brand defection, contractual dispute, and severe reputational damage across digital channels."
    )
    
    add_p(doc,
        "Despite massive financial investments in classical Customer Relationship Management (CRM) and helpdesk "
        "software (such as legacy installations of Zendesk, ServiceNow, or Jira Service Management), the core workflow "
        "of enterprise customer support remains fundamentally reactive. In traditional helpdesk architectures, a customer "
        "submits an incident ticket through a web form or email portal, assigns a subjective priority level via a static "
        "dropdown menu ('Low', 'Medium', 'High', 'Urgent'), and enters a chronological queue. Human frontline agents "
        "manually inspect inbound tickets in a First-In-First-Out (FIFO) or basic round-robin fashion, attempting to "
        "diagnose technical issues while simultaneously managing strict contractual Service Level Agreements (SLAs). "
        "This structural workflow suffers from three catastrophic systemic vulnerabilities:"
    )
    
    add_p(doc,
        "1. Priority Inflation and Information Asymmetry: Customers universally perceive their immediate issue as critically "
        "urgent, leading to widespread 'priority inflation' where over 70% of inbound tickets are flagged as 'High' or 'Urgent' "
        "by the submitter. Conversely, enterprise clients experiencing severe silent dissatisfaction may select a default 'Normal' "
        "priority, remaining completely buried in queue backlogs until commercial cancellation or legal escalation ensues."
    )
    
    add_p(doc,
        "2. Dynamic Sentiment Deterioration in Multi-Turn Dialogues: Support incidents rarely conclude in a single turn. "
        "A typical complex enterprise incident spans multiple back-and-forth exchanges between the customer and various "
        "specialist agents. While an opening message may exhibit a neutral or mildly inquisitive tone, unhelpful responses, "
        "unexplained delays, or repetitive troubleshooting steps cause customer sentiment to rapidly degenerate into extreme "
        "frustration, hostility, and threats of commercial contract termination. Traditional ticketing databases treat tickets "
        "as static text containers, failing to monitor emotional velocity across conversation turns."
    )
    
    add_p(doc,
        "3. Cognitive Overload, Compassion Fatigue, and Agent Burnout: Frontline support personnel are subjected to relentless "
        "inbound queues, repetitive inquiries, and emotionally charged interactions. The inability of support platforms to "
        "automatically prioritize genuinely distressed accounts forces agents to manually parse dozens of tickets to locate "
        "urgent cases, directly exacerbating cognitive fatigue, high employee turnover rates (averaging 30-45% annually in IT "
        "support operations), and preventable SLA breaches."
    )

    # -------------------------------------------------------------
    # 1.2 Problem Definition (Problem Statement #15)
    # -------------------------------------------------------------
    add_heading_2(doc, "1.2 Problem Definition (Problem Statement #15)")
    
    add_p(doc,
        "This minor project is formally positioned to solve Problem Statement #15 from the Minor Project Evaluation Syllabus, "
        "officially entitled: 'AI-Driven Customer Sentiment & Escalation Prediction System'. The core mandate of this problem "
        "statement requires the conceptualization, mathematical formulation, architectural design, software implementation, and "
        "empirical validation of an enterprise-grade customer support platform that leverages artificial intelligence and natural "
        "language processing to proactively anticipate and mitigate customer escalations before they inflict commercial harm."
    )
    
    add_callout(doc,
        "Problem Statement #15 Core Mandate:\n"
        "To develop an intelligent, multi-tenant customer support and ticketing platform capable of analyzing customer dialogue "
        "sentiment in real time across multi-turn interactions, dynamically predicting escalation probability using a multi-factor "
        "risk engine, and executing automated supervisory alerting and intelligent department triage to prevent SLA breaches and "
        "customer churn.",
        title="Formal Academic Problem Statement"
    )
    
    add_p(doc,
        "To satisfy the rigorous expectations of an enterprise software artifact, the system must move far beyond superficial AI "
        "prototyping or toy dashboard mockups. It must realize a complete, end-to-end production architecture featuring:"
    )
    
    add_p(doc,
        "• Real-time, turn-by-turn conversational sentiment analysis capable of capturing linguistic nuance, frustration intensity, "
        "and sentiment shifts across lengthy transcripts without inducing prohibitive inference latencies.\n"
        "• A mathematically robust escalation risk prediction engine that integrates emotional sentiment, SLA countdown timers, "
        "historical churn indicators, customer priority tiers, and sentiment velocity into an actionable composite risk score (0-100).\n"
        "• Automated supervisory intervention workflows that automatically flag high-risk cases (Risk >= 70%), notify team leads, "
        "and inject dynamic routing adjustments.\n"
        "• Strict multi-tenant data isolation guaranteeing zero cross-organization information leakage across shared database infrastructure.\n"
        "• Comprehensive enterprise administrative controls, including hierarchical departmental structures (IT, Billing, Cloud "
        "Operations, Customer Success, Security), keyword-based automated routing rules, and real-time operational watchlists."
    )

    # -------------------------------------------------------------
    # 1.3 Project Motivation & Significance
    # -------------------------------------------------------------
    add_heading_2(doc, "1.3 Project Motivation & Significance")
    
    add_p(doc,
        "The motivation driving this research and software engineering endeavor lies in bridging the deep divide between academic "
        "Natural Language Processing (NLP) advancements and real-world enterprise software architecture. While recent breakthroughs "
        "in transformer models (e.g., BERT, RoBERTa, LLMs) have yielded state-of-the-art results on isolated sentiment classification "
        "benchmarks, the practical realization of these models inside high-throughput, multi-tenant SaaS environments is severely "
        "impeded by latency constraints, compute costs, and architectural coupling."
    )
    
    add_p(doc,
        "Most commercial support solutions that advertise 'AI capabilities' merely append a third-party API wrapper around a general-purpose "
        "Large Language Model. Such naive integrations suffer from severe architectural limitations: synchronous HTTP blocking during "
        "ticket creation (degrading user experience), exorbitant API cost scaling under enterprise ticket volumes, lack of dialogue "
        "recency weighting (treating an opening greeting with equal weight as a recent hostile escalation), and failure to synthesize "
        "textual sentiment with temporal SLA contractual deadlines. By engineering an asynchronous, decoupled event-driven pipeline "
        "that combines lightweight lexicon-heuristic rules with transformer embeddings and multi-factor mathematical scoring, this project "
        "delivers an enterprise-viable solution operating at sub-50ms query latencies with negligible infrastructure overhead."
    )

    # -------------------------------------------------------------
    # 1.4 Key Project Objectives
    # -------------------------------------------------------------
    add_heading_2(doc, "1.4 Key Project Objectives")
    
    add_p(doc, "The primary technical and research objectives established for this minor project are enumerated below:")
    
    add_p(doc,
        "1. Architectural Decoupling via Domain-Driven Clean Architecture: Design and implement a modular monorepo architecture "
        "separating core domain business rules, multi-tenant database repositories, REST API controllers, and frontend presentation "
        "layers using the Hexagonal Ports-and-Adapters pattern in TypeScript.\n"
        "2. Multi-Tenant Relational Data Isolation: Engineer an enterprise database schema using Prisma ORM that enforces strict "
        "row-level tenancy scoping across all entities (Users, Departments, Tickets, Messages, AI Analyses, Audit Logs), eliminating "
        "the possibility of cross-tenant data leakage or Insecure Direct Object Reference (IDOR) vulnerabilities.\n"
        "3. Turn-Level Sentiment and Exponential Recency Decay Modeling: Formulate and evaluate a mathematical recency decay function "
        "that scores sentiment at every customer dialogue turn and calculates an aggregated conversation sentiment index that exponentially "
        "weights recent turns over historical pleasantries.\n"
        "4. Continuous Multi-Factor Escalation Risk Scoring: Formulate an algorithmic risk evaluation engine combining aggregated sentiment, "
        "SLA elapsed time ratios, client commercial tiers, and sentiment velocity to output a normalized risk metric (0-100) with discrete "
        "operational triage classifications (Low, Medium, High Risk).\n"
        "5. Automated Supervisory Intervention and Watchlist UI: Implement real-time alerting mechanisms that flag critical tickets "
        "(Risk >= 70%), notify departmental managers, and surface active threats on an interactive Escalation Risk Watchlist.\n"
        "6. Empirical Validation and Verification: Subject the entire software artifact to an exhaustive testing suite encompassing unit, "
        "integration, load/concurrency, and tenant isolation tests, targeting 100% test pass rates and sub-50ms API response benchmarks."
    )

    # -------------------------------------------------------------
    # 1.5 Research Questions & Hypotheses
    # -------------------------------------------------------------
    add_heading_2(doc, "1.5 Research Questions & Hypotheses")
    
    add_p(doc, "To guide the scientific evaluation of the proposed system, three formal research questions were formulated:")
    
    add_p(doc,
        "• Research Question 1 (RQ1): How does the application of an exponential recency decay weighting function compare against "
        "traditional unweighted dialogue averaging in accurately identifying customer dissatisfaction trajectories?\n"
        "  - Hypothesis 1 (H1): Weighting dialogue turns with an exponential decay factor (lambda = 0.4) will significantly improve "
        "early escalation detection sensitivity (True Positive Rate) by over 15% without inflating false alarms on resolved issues.\n\n"
        "• Research Question 2 (RQ2): Can a composite multi-factor risk model (integrating sentiment, SLA urgency, and client priority) "
        "outperform traditional static threshold rules in predicting managerial escalations?\n"
        "  - Hypothesis 2 (H2): A multi-factor risk index will achieve an Area Under the ROC Curve (AUC-ROC) exceeding 0.90, substantially "
        "outperforming static rule baselines (AUC < 0.78).\n\n"
        "• Research Question 3 (RQ3): Can an asynchronous decoupled queue architecture maintain sub-50ms p95 API response times during "
        "inbound message bursts while executing multi-step AI inference?\n"
        "  - Hypothesis 3 (H3): Decoupling NLP analysis into an asynchronous worker pipeline will isolate user-facing HTTP request latencies "
        "from model inference compute cycles, sustaining sub-50ms response times even under concurrent load."
    )

    # -------------------------------------------------------------
    # 1.6 Sustainable Development Goals (SDG) Alignment & Justification
    # -------------------------------------------------------------
    add_heading_2(doc, "1.6 Sustainable Development Goals (SDG) Alignment & Justification")
    
    add_p(doc,
        "Engineering projects evaluated within higher education institutions must substantiate their societal relevance by "
        "demonstrating tangible alignment with the United Nations Sustainable Development Goals (SDGs). This project directly "
        "advances three specific United Nations goals: SDG 8 (Decent Work and Economic Growth), SDG 9 (Industry, Innovation, and "
        "Infrastructure), and SDG 12 (Responsible Consumption and Production), as detailed in Table 1.1."
    )
    
    sdg_headers = ["Sustainable Development Goal", "Target Clause", "System Alignment & Technical Realization"]
    sdg_data = [
        ["SDG 8: Decent Work & Economic Growth", "Target 8.5 & Target 8.8\n(Safe and secure working environments)", 
         "Mitigates cognitive exhaustion, emotional burnout, and occupational stress among frontline support agents. "
         "Automated sentiment triage shields workers from unbuffered abusive escalations, intelligently reallocating hostile cases "
         "to experienced managers and balancing emotional workloads."],
        ["SDG 9: Industry, Innovation & Infrastructure", "Target 9.4 & Target 9.5\n(Resilient infrastructure & technological capabilities)", 
         "Upgrades legacy, brittle customer service software architectures into resilient, cloud-native, multi-tenant digital "
         "infrastructure. Implements high-throughput asynchronous event queues, resilient database scoping, and automated triage "
         "that modernizes enterprise technological capabilities."],
        ["SDG 12: Responsible Consumption & Production", "Target 12.6\n(Sustainable practices & resource efficiency)", 
         "Promotes energy-efficient and computationally sustainable software engineering. By utilizing an optimized hybrid "
         "Lexicon-Transformer pipeline and asynchronous event queues, the system drastically cuts redundant GPU/cloud compute "
         "cycles compared to naive continuous LLM polling, reducing datacenter power consumption and carbon footprints."]
    ]
    add_styled_table(doc, sdg_headers, sdg_data, col_widths=[1.8, 1.6, 2.6], 
                     caption="Table 1.1: Mapping of Project Objectives to United Nations Sustainable Development Goals")
    
    add_heading_3(doc, "1.6.1 Academic Justification for SDG 8 (Decent Work & Worker Well-Being)")
    add_p(doc,
        "Frontline customer service personnel represent one of the most psychologically vulnerable workforce segments in the modern "
        "services sector. Numerous occupational health studies cite chronic exposure to hostile, aggressive customer language as the "
        "leading cause of emotional exhaustion, depersonalization, and clinical burnout in technical support centers. Traditional support "
        "software forces agents to absorb abusive tickets indiscriminately. By embedding automated turn-by-turn sentiment detection "
        "and supervisory escalation alarms directly into the ticket workflow, our system acts as a protective cognitive filter. Hostile "
        "tickets exceeding high-risk thresholds (Risk >= 70%) are automatically highlighted and reassigned to managerial oversight, "
        "ensuring junior agents are not subjected to prolonged hostility without organizational backup. This directly fulfills SDG Target 8.8 "
        "by fostering safe, secure, and humane working environments for digital information workers."
    )
    
    add_heading_3(doc, "1.6.2 Academic Justification for SDG 9 (Resilient Industrial Infrastructure)")
    add_p(doc,
        "Global digital commerce depends on robust, highly available technical infrastructure. When critical enterprise services "
        "(such as cloud databases, payment gateways, or healthcare software) experience outages, delayed support escalation leads to "
        "prolonged industrial downtime. By implementing multi-tenant architectural scoping, keyword-based automated routing to specialized "
        "departments (IT, Security, Operations), and dynamic SLA countdown monitoring, this platform provides the resilient digital "
        "backbone required for mission-critical enterprise operations, fulfilling SDG Target 9.4."
    )
    
    add_heading_3(doc, "1.6.3 Academic Justification for SDG 12 (Sustainable Resource Utilization)")
    add_p(doc,
        "Modern artificial intelligence applications frequently incur massive carbon footprints due to unconstrained GPU consumption. "
        "Executing dense 70-billion-parameter neural models on every trivial inbound ticket represents an environmentally unsustainable "
        "practice. Our system implements a tiered, resource-efficient algorithmic pipeline: fast heuristic filters and lightweight sentiment "
        "lexicons process 90% of routine interactions with sub-millisecond CPU execution, reserving computationally intensive deep transformer "
        "evaluations strictly for ambiguous or multi-turn escalations. Coupled with an event-driven queue that batches background tasks, "
        "the architecture maximizes hardware efficiency and minimizes datacenter kilowatt-hour consumption per resolved ticket, directly "
        "supporting sustainable software production under SDG 12."
    )

    # -------------------------------------------------------------
    # 1.7 Report Organization
    # -------------------------------------------------------------
    add_heading_2(doc, "1.7 Report Organization")
    
    add_p(doc,
        "The remainder of this Minor Project Report is systematically structured into five comprehensive chapters, followed by academic "
        "references, technical appendices, and a publication-ready research paper draft:\n\n"
        "• Chapter 2 (Literature Survey): Provides an exhaustive review of historical support architectures, sentiment analysis methodologies, "
        "machine learning escalation models, multi-tenant cloud isolation paradigms, and a comparative matrix of commercial solutions.\n"
        "• Chapter 3 (Research Methodology & System Architecture): Details the formal mathematical formulations for sentiment decay and "
        "escalation risk, Clean Architecture domain patterns, Prisma relational ERD schemas, and REST API specifications.\n"
        "• Chapter 4 (System Implementation & Code Realization): Discusses the concrete implementation across the monorepo workspaces, "
        "including repository adapters, API controllers, Next.js UI components, and the realistic enterprise seed simulation dataset.\n"
        "• Chapter 5 (Experimental Results, Verification & Evaluation): Presents empirical findings from 22 automated test suites (237 passing "
        "tests), confusion matrix analysis, ROC-AUC curves, k6 latency/throughput benchmarks, and tenant isolation security audits.\n"
        "• Chapter 6 (Conclusion, Summary & Future Scope): Synthesizes major research contributions, verifies compliance with Problem Statement #15, "
        "discusses practical deployment feasibility, outlines limitations, and identifies future research vectors.\n"
        "• References: Compiles 35 peer-reviewed academic references adhering strictly to IEEE citation format.\n"
        "• Appendices & Research Paper: Includes the complete Prisma schema, API route signatures, core algorithm source listings, automated "
        "test catalogs, and a camera-ready 6-page IEEE conference paper manuscript."
    )

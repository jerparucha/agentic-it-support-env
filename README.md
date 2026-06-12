# Agentic IT Support Environment

An agentic IT support system built on **EspoCRM** and **n8n**. AI agents handle the full support ticket lifecycle — from triage to knowledge creation — running on a self-hosted GCP VM.

## Vision

The goal is a fully autonomous AI IT resource that resolves customer issues end-to-end without human intervention. The current pipeline covers the periphery of the ticket lifecycle. The autonomous resolver (the core) is reserved as the next major phase.

---

## Architecture

```
Customer → EspoCRM Portal → Cases → n8n Agents → Discord Alerts
                                         ↓
                                  KB Article (EspoCRM)
```

| Layer | Tool | Purpose |
|-------|------|---------|
| Ticket system | EspoCRM | Customer portal, case management, knowledge base |
| Automation | n8n | Agent workflows, polling, AI orchestration |
| AI | OpenAI (gpt-4o-mini) | Triage, SLA analysis, resolution detection, KB writing |
| Alerts | Discord | Error notifications, SLA alerts, KB draft ready |
| Infrastructure | GCP VM + Docker Compose | Hosts all services |
| Observability | Prometheus + Grafana + Loki | Metrics, dashboards, log aggregation |

---

## Agents

All agents follow the **Poller + Worker + Error Handler** pattern:
- **Poller** — runs on a schedule, claims eligible cases, dispatches to the worker
- **Worker** — processes one case per execution using an AI Agent
- **Error Handler** — catches failures, posts an internal note to the case, alerts Discord

### Triage Agent
Triggers on new unprocessed cases (`cTriageStatus = Not Triaged`). The AI classifies the issue, sets priority, posts a triage note, and marks the case `In Review`.

### SLA Monitor Agent
Runs every 15 minutes. Checks open cases against SLA thresholds (Urgent 4h / High 8h / Normal 24h / Low 72h). Sends a customer message on warning (75%) and an internal alert on breach. Clock pauses when the case is `Pending Customer`.

### Resolution Agent
Detects cases that have been resolved (`cResolvedAt` set within the last 24 hours). Triggers the Knowledge Agent to draft a KB article, then notifies the team.

### Reopen Agent
Polls resolved cases for new customer activity. If a customer replies after resolution, the agent reopens the case and notifies the team.

### Knowledge Agent
Drafts a KB article in EspoCRM from the resolved case's activity stream. Uses the case's `cKnowledgeCategory` to select the correct article template (Functioning as Expected / Best Practice & How-to / Deferral). Posts a Discord notification when the draft is ready for review.

---

## Repo Structure

```
agentic-it-support-env/
├── workflows/
│   ├── triage/
│   │   ├── poller.json
│   │   └── triage-agent.json
│   ├── sla-monitor/
│   │   ├── poller.json
│   │   └── agent.json
│   ├── resolution-agent/
│   │   ├── poller.json
│   │   └── agent.json
│   ├── reopen-agent/
│   │   ├── poller.json
│   │   └── agent.json
│   ├── knowledge-agent/
│   │   ├── poller.json
│   │   └── agent.json
│   └── error-handlers/
│       ├── agent-error-handler.json      # Shared — SLA, Resolution, Reopen, Knowledge agents
│       ├── poller-error-handler.json     # Shared — all pollers
│       └── triage-error-handler.json     # Triage-specific (also patches cTriageStatus = Triage Failed)
└── infra/
    ├── docker-compose.yml
    ├── nginx.conf
    ├── prometheus.yml
    ├── loki-config.yml
    ├── promtail-config.yml
    ├── .env.example
    └── mysqld-exporter.cnf.example
```

---

## Infrastructure

All services run on a single GCP VM (`asia-southeast1-c`) via Docker Compose.

| Service | Image | Purpose |
|---------|-------|---------|
| `espocrm` | espocrm/espocrm | IT support ticket system + customer portal |
| `n8n` | n8nio/n8n | Workflow automation + AI agent runtime |
| `db` | mariadb | Database for EspoCRM and n8n |
| `nginx` | nginx | Reverse proxy + SSL termination |
| `prometheus` | prom/prometheus | Metrics collection (15d retention) |
| `grafana` | grafana/grafana | Dashboards |
| `loki` | grafana/loki | Log aggregation |
| `promtail` | grafana/promtail | Log shipping from Docker |
| `node_exporter` | prom/node-exporter | VM host metrics |
| `mysqld_exporter` | prom/mysqld-exporter | MariaDB metrics |
| `blackbox_exporter` | prom/blackbox-exporter | Endpoint probing |

### Setup

> **The VM is the source of truth for infra.** Always apply changes on the VM first, then pull files down to the repo.

1. Clone the repo
2. Copy `infra/.env.example` → `infra/.env` and fill in all values
3. Copy `infra/mysqld-exporter.cnf.example` → `infra/mysqld-exporter.cnf` and fill in the exporter password
4. SSH into the VM, place the files in the project directory
5. Run `docker compose up -d`

### Environment Variables (`.env`)

| Variable | Description |
|----------|-------------|
| `DB_ROOT_PASSWORD` | MariaDB root password |
| `DB_PASSWORD` | MariaDB app user password |
| `ESPO_ADMIN_PASSWORD` | EspoCRM admin password |
| `EXPORTER_PASSWORD` | MySQL exporter user password |
| `GRAFANA_PASSWORD` | Grafana admin password |
| `DOMAIN` | VM IP or domain |

---

## n8n Credentials

The following credentials must be configured in n8n before importing workflows:

| Credential | Type | Used by |
|------------|------|---------|
| `EspoCRM` | Custom Auth (API Key) | All agents |
| `n8n` | Header Auth | Agent + Poller error handlers (n8n API) |
| `OpenAI account` | OpenAI | Triage, SLA, Resolution, Reopen, Knowledge agents |
| `Error Webhook` | Discord Webhook | Agent + Poller error handlers |
| `SLA Reminder` | Discord Webhook | SLA Monitor Agent |
| `Knowledge Review Notification` | Discord Webhook | Knowledge Agent |

---

## Workflow Import

1. In n8n, create a folder called `IT Support` and a folder called `Error`
2. Import each workflow JSON from `workflows/` into the matching folder
3. Set the error handlers as `errorWorkflow` in the relevant agent settings (already configured in the JSON exports)
4. Activate the pollers and error handlers — workers do **not** need to be active (they run via Execute Workflow)

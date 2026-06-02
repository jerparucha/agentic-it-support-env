# SLA Monitor — Plan

Tracking issue: #23
Branch: `feat/sla-monitor-agent`

Workflows:
- **SLA Poller** (orchestrator) — `QQcvdjSDK5yZJgsW`
- **SLA Agent** (worker) — `dIhCURZJz4g2UZkt`
- **[IT] SLA - Error Handler** — to build

## 1. Concept

A scheduled watchdog over open cases. As a case ages toward its SLA deadline it:
- **Proactively warns the customer** (AI-written, context-aware) when approaching breach.
- **Escalates internally** on breach — AI escalation analysis as an internal note + Discord alert.

Periphery only: it communicates and escalates but never *works or resolves* the ticket (resolution is reserved for the future autonomous resolver).

**Agentic where it matters:** clock detection + state transitions are deterministic; a small **SLA agent investigates the case** (details, activity history, related cases) and reasons before writing.

## 2. SLA rules (defined by us — EspoCRM has no built-in SLA)

Resolution targets from `createdAt`:

| Priority | Target | Warn @75% |
|----------|--------|-----------|
| Urgent | 4h | 3h |
| High | 8h | 6h |
| Normal | 24h | 18h |
| Low | 72h | 54h |

Clock **pauses** while `status = Pending Customer`.

## 3. State machine — `cSlaStage` enum: `None / Warned / Breached`

```
None ──(≥75%)──> Warned ──(≥100%)──> Breached
  └────────────(already ≥100% when first seen)──> Breached
```

Each transition fires once. The Poller claims (`Warned`/`Breached`) **before** dispatch; the GET filter excludes `Breached`, and the Code node only warns when stage is `None` — so no duplicates and no nagging. A failed *warn* still allows the later *breach* (stage `Warned ≠ Breached`).

## 4. Architecture

```
SLA Poller (schedule 15m)
  GET open cases (exclude Closed/Rejected/Duplicate, Pending Customer, Breached; maxSize 5; severity order)
  → Split Out → Check SLA (label WARN | BREACH | drop) → Switch(action)
      ├─ warn   → Set to Warned   ─┐
      └─ breach → Set to Breached ─┴─→ Call 'SLA Agent' (Execute Workflow, each, no-wait)

SLA Agent (worker, one case per execution)
  When Executed by Another Workflow
  → AI Agent (conditional prompt on cSlaStage; tools: Get Case Details / Get Case Activity / Search Related Cases)
  → Switch(cSlaStage)
      ├─ Breached → Send Internal Message → Discord (@everyone)
      └─ Warned   → Send Customer Message
```

| Layer | Who | What |
|-------|-----|------|
| Detection | Deterministic | clock math, threshold + stage decision |
| Judgment | AI agent | investigate history, reason, write |
| State/actions | Deterministic | claim stage, post notes, alert |

## 5. Build — Poller (DONE)
- Schedule 15m
- GET `/Case`: `where[0]` notIn status `[Closed,Rejected,Duplicate,Pending Customer]`; `where[1]` notIn cSlaStage `[Breached]`; `select id,number,name,description,priority,status,createdAt,cSlaStage`; `maxSize 5`; `orderBy priority`, `order desc`
- Split Out `list`
- Check SLA (Code): compute elapsed vs per-priority target + stage → label `warn`/`breach`/drop; severity sort
- Switch on `{{ $json.action }}`
- Set to Warned / Set to Breached: PATCH `/Case/{{ $('Switch').item.json.id }}`, body `cSlaStage`
- Call 'SLA Agent': Execute Workflow, mode each, wait off

## 6. Build — SLA Agent worker (DONE)
- Trigger: When Executed by Another Workflow (passthrough)
- AI Agent prompt: single expression, conditional on `$json.cSlaStage` (Warned → customer update; else → internal escalation, with elapsed/target recomputed inline from `createdAt`/`priority`)
- Tools (read-only): Get Case Details, Get Case Activity (`/Case/{id}/stream`), Search Related Cases — each with `toolDescription`
- Switch on `{{ $('When Executed by Another Workflow').item.json.cSlaStage }}`: `Breached` → Send Internal Message; `Warned` → Send Customer Message
- Send Internal Message: POST `/Note`, isInternal `true`, parentId trigger id, post `{{ $('AI Agent').item.json.output }}`
- Send Customer Message: POST `/Note`, isInternal `false`, parentId trigger id, post `{{ $('AI Agent').item.json.output }}`
- Discord (breach only): content `@everyone`, embed (case #, name, priority, the internal note, case link)
- (No memory node — one-shot per-case execution; memory adds nothing)

## 7. Error handling & retries (TO BUILD)

**Approach: node retries + alert-only error handler.** No `SLA Failed` stage — in a two-stage SLA it would suppress the later breach after a warn failure. The claim states already prevent loops; the error handler provides visibility.

### 7a. Node-level retries (Retry On Fail = on, 3 tries)
- SLA Agent: AI Agent (5000ms), Send Internal Message, Send Customer Message, Discord (3000ms)
- SLA Poller: GET Cases, Set to Warned, Set to Breached (3000ms)

Safe to retry: the worker's AI Agent is read-only (writes happen in separate POST nodes); note/Discord retries only fire on actual failure.

### 7b. `[IT] SLA - Error Handler` (alert-only)
Flow: `Error Trigger → GET Execution Details → GET Case Details → POST Internal Note → Discord`
- GET Execution Details: GET `http://n8n:5678/api/v1/executions/{{ $json.execution.id }}` (Header Auth), `includeData=true`
- GET Case Details: GET `/Case/{{ $json.data.resultData.runData['When Executed by Another Workflow'][0].data.main[0][0].json.id }}`
- POST Internal Note: isInternal `true`, post `⚠️ Automated SLA handling failed — please review. Error: {{ $('Error Trigger').item.json.execution.error.message }}`
- Discord: `@everyone`, embed with case #, workflow, execution URL, last node, error

### 7c. Wire it
- **SLA Agent** → Settings → Error Workflow = `[IT] SLA - Error Handler` (required — worker is fire-and-forget, must catch its own errors)
- SLA Poller → optional (poll-level failures self-heal next cycle; runData has no `When Executed…` node, so case-ID extraction won't resolve for poller failures)

## 8. Test plan
1. Case backdated >target → internal escalation note, Discord, `cSlaStage=Breached`.
2. Case at ~80% → AI customer note, `cSlaStage=Warned`.
3. Re-run → no duplicate actions.
4. `Pending Customer` case → never picked up.
5. Force an AI failure → error handler posts note + Discord alert; case keeps its stage.

## 9. Ship
Export → `workflows/sla-monitor/{poller,agent,error-handler}.json`; activate the **SLA Poller** (worker + error handler inactive — called/triggered respectively); commit `feat: add SLA monitor agent (refs #23)`; PR to `develop`.

## 10. Known limitations / future
- **Claimed-but-failed visibility:** a hard failure leaves the case in its claim state (`Warned`/`Breached`) with an error note + Discord alert; a human resolves it. No auto-retry across cycles for the failed action (node retries cover transient blips).
- `maxSize=5` per cycle bounds throughput (~drains backlogs gradually); severity sort handles oldest/critical first; per-priority cutoffs/pagination if scaled.
- Determinism guarantee: AI writes content only; stage transitions are deterministic nodes (same principle as triage backlog #21).
- No automatic priority change on breach (deliberate — alert only).

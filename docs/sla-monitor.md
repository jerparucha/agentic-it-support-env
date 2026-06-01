# SLA Monitor Agent — Plan

Tracking issue: #23
Branch: `feat/sla-monitor-agent`

## 1. Concept

A scheduled watchdog over open cases that, as a case ages toward its SLA deadline:

- **Proactively warns the customer** with an AI-written, context-aware update when the case is *approaching* breach.
- **Escalates internally** when the case *breaches* — posts an AI escalation analysis as an internal note and alerts the team on Discord. (No automatic priority change — alert only.)

It is **periphery**: it communicates and escalates but never *works or resolves* the ticket. Resolution stays reserved for the future autonomous resolver.

**Why it's agentic (not just a cron + GPT call):** clock detection is deterministic, but at each judgment point a small **SLA agent investigates the case** (reads details, activity history, related cases) and *reasons* before writing. AI owns the judgment/content; deterministic nodes own the state transitions and actions.

## 2. SLA rules (defined by us — EspoCRM has no built-in SLA)

Resolution targets measured from `createdAt`:

| Priority | Target | Warn at 75% |
|----------|--------|-------------|
| Urgent | 4h | 3h |
| High | 8h | 6h |
| Normal | 24h | 18h |
| Low | 72h | 54h |

**Clock pauses** while `status = Pending Customer` (waiting on the customer, not IT).

## 3. Two-stage state machine

```
None ──(≥75% elapsed)──> Warned ──(≥100% elapsed)──> Breached
  │                                                      
  └──(already ≥100% when first seen)───────────────────> Breached
```

| Stage | Trigger | Actions |
|-------|---------|---------|
| **Warn** | ≥75% elapsed & stage=None | AI investigates → writes informed customer update → post **customer-visible** note → set stage=`Warned` |
| **Breach** | ≥100% elapsed & stage≠Breached | set stage=`Breached` (claim) → AI escalation analysis as internal note → Discord @everyone alert |

Each transition fires its actions **exactly once**. `cSlaStage` gates re-runs; `Breached` cases are filtered out of the fetch entirely.

## 4. State model

New EspoCRM field **`cSlaStage`** — Enum: `None` / `Warned` / `Breached`, default `None`.

This is the dedupe mechanism — the monitor runs every 15 min, so without a stage flag it would re-message/re-alert every cycle.

## 5. High-level flow

```
SCHEDULE (15m)
  → FETCH open cases (exclude Closed/Rejected/Duplicate, Pending Customer, Breached)
  → CHECK SLA (deterministic): label each case WARN | BREACH | drop
  → SWITCH
     ├─ WARN  → SLA Agent (Get Case / Get Activity / Search Related) writes customer update
     │         → POST customer-visible note → set cSlaStage=Warned
     └─ BREACH→ set cSlaStage=Breached (claim)
               → SLA Agent writes escalation analysis → POST internal note
               → Discord @everyone alert
```

| Layer | Who | What |
|-------|-----|------|
| Detection | Deterministic | clock math, threshold + stage decision |
| Judgment | AI agent | investigate case history, reason, write |
| State/actions | Deterministic | post notes, advance `cSlaStage`, alert |

## 6. Build steps

### Part A — EspoCRM schema  ✅ DONE
1. Admin → Entity Manager → Case → Fields → Add Field
2. Type: **Enum**, Name `cSlaStage`, Label "SLA Stage"
3. Options: `None`, `Warned`, `Breached`; Default `None`
4. Add to detail + list layouts

### Part B — Workflow `[IT] SLA Monitor`

**Node 1 — Schedule Trigger** — every **15 minutes**.

**Node 2 — HTTP GET "Get Open Cases"** (Custom Auth)
- GET `http://espocrm/api/v1/Case`
- Query params:

| Name | Value |
|------|-------|
| `where[0][type]` | `notIn` |
| `where[0][attribute]` | `status` |
| `where[0][value][0]` | `Closed` |
| `where[0][value][1]` | `Rejected` |
| `where[0][value][2]` | `Duplicate` |
| `where[0][value][3]` | `Pending Customer` |
| `where[1][type]` | `notIn` |
| `where[1][attribute]` | `cSlaStage` |
| `where[1][value][0]` | `Breached` |
| `select` | `id,number,name,description,priority,status,createdAt,cSlaStage` |
| `maxSize` | `50` |
| `orderBy` | `priority` |
| `order` | `desc` |

> Note: EspoCRM enum ordering may be alphabetical, not severity. The Code node also sorts by severity rank (reliable) — see below. API order only matters when open cases exceed `maxSize`.

**Node 3 — Split Out** — field `list`.

**Node 4 — Code node "Check SLA"** (Run Once for All Items)
```js
const targets = { Urgent: 4, High: 8, Normal: 24, Low: 72 };
const rank    = { Urgent: 4, High: 3, Normal: 2, Low: 1 }; // severity sort
const WARN_PCT = 0.75;
const now = Date.now();
const out = [];

for (const item of $input.all()) {
  const c = item.json;
  const created  = new Date(c.createdAt.replace(' ', 'T') + 'Z').getTime();
  const targetH  = targets[c.priority] ?? 24;
  const elapsedH = (now - created) / 3600000;
  const pct      = elapsedH / targetH;
  const stage    = c.cSlaStage || 'None';

  let action = null;
  if (pct >= 1.0 && stage !== 'Breached') action = 'breach';
  else if (pct >= WARN_PCT && stage === 'None') action = 'warn';
  if (!action) continue;

  out.push({ json: {
    ...c, action, targetH,
    elapsedH: Math.round(elapsedH * 10) / 10,
  }});
}

// severity order: Urgent first
out.sort((a, b) => (rank[b.json.priority] ?? 0) - (rank[a.json.priority] ?? 0));
return out;
```

**Node 5 — Switch** on `{{ $json.action }}` → outputs `warn` and `breach`.

#### Warn branch
**5a — AI Agent "Write Customer Update"** with tools:
- `Get Case Details` — GET `/api/v1/Case/{{ $fromAI('case_id') }}`
- `Get Case Activity` — GET `/api/v1/Case/{{ $fromAI('case_id') }}/stream`
- `Search Related Cases` — GET `/api/v1/Case?textFilter={{ $fromAI('keyword') }}`
- Prompt: investigate the case's actual progress, then write a brief, warm, professional customer-facing update reflecting what's really happening. Do NOT promise a resolution time. Return ONLY the message text.

**5b — HTTP POST "Post Customer Note"**
- POST `/api/v1/Note`: `type=Post`, `parentType=Case`, `parentId={{ $('Check SLA').item.json.id }}`, `isInternal=false`, `post={{ $json.output }}`

**5c — HTTP PATCH "Mark Warned"**
- PATCH `/api/v1/Case/{{ $('Check SLA').item.json.id }}`: `cSlaStage=Warned`

#### Breach branch
**6a — HTTP PATCH "Mark Breached"** (claim first)
- PATCH `/api/v1/Case/{{ $json.id }}`: `cSlaStage=Breached`

**6b — AI Agent "Write Escalation Analysis"** (same 3 read-tools)
- Prompt: investigate the case + activity, reason about *why* it's stalled, and write a concise internal escalation analysis with a recommended next action. Return ONLY the note text.

**6c — HTTP POST "Internal Note"**
- POST `/api/v1/Note`: `isInternal=true`, `parentId={{ $('Check SLA').item.json.id }}`, `post={{ $json.output }}`

**6d — Discord "Alert Team"** (copy from Error Handler)
- `@everyone`, embed title `SLA Breach`, description: case #, priority, elapsed vs target.

**Wiring:** `Schedule → Get Open Cases → Split Out → Check SLA → Switch →` warn(5a→5b→5c) / breach(6a→6b→6c→6d). No loop — nodes run once per item.

**Note on `$('Check SLA')` references:** after a PATCH, `$json` becomes the response and computed fields vanish — read `elapsedH`/`targetH`/`id` from the Code node by name.

## 7. Edge cases handled
- Already breached when first seen (e.g. returned from `Pending Customer`) → straight to `breach`, skips warn.
- Paused cases (`Pending Customer`) → excluded from fetch; clock stops.
- No re-spam → `cSlaStage` gates each action once; `Breached` cases filtered out of the query.
- One warning only (`None → Warned`), no nagging.

## 8. Test plan
1. Urgent case backdated >4h → internal escalation analysis note, Discord, `cSlaStage=Breached`.
2. Case at ~80% → AI customer note posted, `cSlaStage=Warned`.
3. Re-run both → no duplicate actions.
4. Set a case `Pending Customer` → never picked up.

## 9. Ship
Export → `workflows/sla-monitor/monitor.json` → commit `feat: add SLA monitor agent (refs #23)` → PR to `develop`.

## 10. Known limitations / future
- `maxSize=50` cap: if open cases exceed 50, some are unchecked per cycle. Mitigations: severity sort in Code node (in place); per-priority date-cutoff queries or pagination at scale.
- EspoCRM enum ordering (`orderBy=priority`) may be alphabetical, not severity — Code-node sort is the reliable severity ordering.
- Determinism guarantee: AI writes content only; `cSlaStage` flag writes are deterministic nodes (same principle as the triage hardening backlog, #21).
- No automatic priority change on breach (deliberate — alert only).

# Knowledge Agent — Design Spec

**Date:** 2026-06-06
**Tracking issue:** TBD

---

## 1. Overview

The Knowledge Agent is the fifth and final stage in the IT support lifecycle pipeline. After a case is closed and categorised by the Resolution Agent, this agent converts it into a Draft KB article and notifies IT for review.

```
Triage → SLA Monitor → Resolution → Reopen → Knowledge Agent [this spec]
                                                    │
                                        Polls: status=Closed
                                               cKnowledgeCategory IN (FAE, Best Practice, Deferral)
                                               cKbNumber empty
                                                    │
                                        Creates KB article as Draft
                                        Writes article number → cKbNumber (de-claim)
                                        Discord notif → IT reviews → Publishes
```

**Scope:** The Knowledge Agent's only job is to convert a closed, categorised case into a Draft KB article and hand it off to IT for review. It does not publish articles, does not notify the customer, and does not close anything.

---

## 2. EspoCRM Schema Changes

### 2.1 No changes to the Case entity

`cKnowledgeCategory` and `cKbNumber` already exist from the Resolution Agent spec.

### 2.2 Custom fields on `KnowledgeBaseArticle`

All fields below are added in the EspoCRM UI before any workflow is built.

| Field | Type | Used by category |
|-------|------|-----------------|
| `cArticleNumber` | Number (auto-increment), prefix `KB`, pad `5` | All — generates KB00001, KB00002 etc.; written back to `Case.cKbNumber` |
| `cArticleType` | Enum (`Functioning as Expected`, `Best Practice & How-to`, `Deferral`) | All — mirrors `cKnowledgeCategory` from the source case |
| `cRelatedCaseNumber` | Varchar | All — stores the case number the article was generated from |
| `cAuthor` | Many-to-One relationship → User | All — assignee from the source case; empty if no assignee |
| `cScope` | Text | All — comma-separated specific tags (e.g. `Microsoft, Microsoft Word 2021, Upload, Upload Image`) |
| `description` | Text (built-in) | Functioning as Expected — built-in field, no custom field needed |
| `cProblem` | Text | Best Practice & How-to |
| `cHowTo` | Text | Best Practice & How-to |
| `cKnownIssue` | Text | Deferral |
| `cWorkaround` | Text | Deferral |
| `cAdditionalInfo` | Text | All |

**Article status:** Articles are created with `status = Draft`. IT staff review in EspoCRM and manually publish.

---

## 3. Workflows (3 total, build in order)

| # | Workflow | Type | Purpose |
|---|----------|------|---------|
| 1 | **Knowledge Agent** | Worker (AI agent) | Reads case + stream, writes KB article, patches cKbNumber |
| 2 | **Knowledge Error Handler** | Error handler | Internal note on case + Discord alert on failure |
| 3 | **Knowledge Poller** | Orchestrator (schedule 30m) | Queries eligible closed cases, fans out to workers |

Build order: worker first (get its ID), error handler second (get its ID), poller last (references both).

---

## 4. Knowledge Poller

**Schedule:** Every 30 minutes.

**GET `/Case` query parameters:**

| Parameter | Value |
|-----------|-------|
| `where[0][type]` | `equals` |
| `where[0][attribute]` | `status` |
| `where[0][value]` | `Closed` |
| `where[1][type]` | `in` |
| `where[1][attribute]` | `cKnowledgeCategory` |
| `where[1][value]` | `Functioning as Expected, Best Practice & How-to, Deferral` |
| `where[2][type]` | `isEmpty` |
| `where[2][attribute]` | `cKbNumber` |
| `select` | `id,number,name,status,cKnowledgeCategory,cKbNumber` |
| `maxSize` | `5` |
| `orderBy` | `createdAt` |
| `order` | `asc` |

**Flow:**
```
Schedule Trigger → GET Cases (retryOnFail) → Split Out list → Call 'Knowledge Agent' (mode: each, waitForSubWorkflow: false)
```

**De-claim pattern:** Once the agent writes `cKbNumber`, the case disappears from the `cKbNumber isEmpty` query naturally. Cases that fail stay `Closed` with `cKbNumber` empty and are retried next cycle automatically.

---

## 5. Knowledge Agent (Worker)

**Trigger:** When Executed by Another Workflow (passthrough — receives case `id` from poller)

**Flow:**
```
Trigger → GET Case Details → GET Case Activity → AI Agent → Patch cKbNumber → Discord Notify
```

No pre-filter Code node — every case that reaches this worker is guaranteed to need an article (the poller already filtered for it).

### Read Nodes

| Node | Endpoint | Notes |
|------|----------|-------|
| GET Case Details | `GET /Case/{id}?select=id,number,name,description,status,cKnowledgeCategory,cKbNumber,assignedUserName,assignedUserId` | `retryOnFail`: true |
| GET Case Activity | `GET /Case/{id}/stream` | `retryOnFail`: true |

### AI Agent Node

- **Model:** gpt-4o-mini
- **retryOnFail:** false — side-effecting node
- **Input:** Case details and full stream injected via system prompt
- **errorWorkflow:** Knowledge Error Handler
- **callerPolicy:** workflowsFromSameOwner

### Write Tools

| Tool | Endpoint | Body |
|------|----------|------|
| `Create KB Article` | `POST /KnowledgeBaseArticle` | All relevant fields, `status: Draft` |
| `Patch Case KB Number` | `PATCH /Case/{id}` | `cKbNumber: <article number from Create response>` |

### System Prompt

```
You are a Knowledge Base Article writer for an IT support team.

You will be given a closed support case including its details and activity stream.
Your job is to create a structured KB article based on the case.

=== STRICT RULES ===
- Only write what is explicitly stated in the case details or stream.
- Do not infer, assume, or invent any information.
- If you are unsure about something, omit it entirely. Do not mention it at all.
- Do not use phrases like "it appears", "likely", "possibly", or "may have".
- If a field has nothing to fill in, omit that field from the Create KB Article call.

=== SCOPE FORMAT ===
The cScope field must be specific and comma-separated.
Go from broad to narrow. Example: "Microsoft, Microsoft Word 2021, Document, Upload Image"
Extract scope tags from the case subject, description, and stream.

=== ARTICLE TYPE SELECTION ===
Read the cKnowledgeCategory from the case. Use the matching template below.

--- TEMPLATE: Functioning as Expected ---
Use when cKnowledgeCategory = "Functioning as Expected"
Tone: factual, neutral, explanatory.

Fields to populate:
- cScope: specific comma-separated tags
- description: Describe what the user reported, how they encountered it,
  why the system is functioning as expected, and how that was determined.
  Only include points that are documented in the case. Omit anything unclear.
- cAdditionalInfo: Any workarounds, related observations, or context not
  covered in the description. Omit this field entirely if nothing additional exists.

--- TEMPLATE: Best Practice & How-to ---
Use when cKnowledgeCategory = "Best Practice & How-to"
Tone: instructional, clear, step-oriented.

Fields to populate:
- cScope: specific comma-separated tags
- cProblem: Explain what the user was trying to do or resolve.
  Only from what is documented. Do not add context.
- cHowTo: Write a numbered step-by-step guide based on the resolution.
  Format each step as:
    Step N: [action]
    Explanation: [optional — only include if explicitly documented]
  Do not add steps that are not documented in the case.
- cAdditionalInfo: Any additional context not covered above. Omit if nothing extra exists.

--- TEMPLATE: Deferral ---
Use when cKnowledgeCategory = "Deferral"
Tone: transparent, factual, helpful.

Fields to populate:
- cScope: specific comma-separated tags
- cKnownIssue: Describe the known problem and why it is being deferred.
  Only state what is documented. Do not speculate on timelines or causes.
- cWorkaround: Provide the workaround steps if they are documented in the case.
  Omit this field entirely if no workaround was documented.
- cAdditionalInfo: Any extra context not covered above. Omit if nothing extra exists.

=== FIELDS ALWAYS INCLUDED ===
Regardless of category, always populate:
- name: a clear, concise article title derived from the case subject (EspoCRM API field is `name`, not `title`)
- cArticleType: copy the cKnowledgeCategory value exactly
- cRelatedCaseNumber: the case number from the input
- cAuthorId: use assignedUserId from the case if present; omit if no assignee
- status: Draft

=== AFTER WRITING THE ARTICLE ===
1. Call Create KB Article with all populated fields.
2. From the response, retrieve the article number.
3. Call Patch Case KB Number with that article number.
```

---

## 6. Discord Notification (Success Path)

After `Patch Case KB Number` succeeds, a Discord message is sent to notify IT that a new Draft KB article is ready for review.

**Message content:**
- Article title
- Article type (`cKnowledgeCategory` value)
- Related case number
- Prompt to review in EspoCRM Knowledge Base (no deep link — IT navigates to Knowledge Base and filters by Draft)

**Credential:** A new Discord webhook for the `#knowledge-review` channel (to be created and configured before implementation). Separate from the error alert webhook.

This is a plain HTTP Request node — not part of the AI Agent's tools.

---

## 7. Knowledge Error Handler

**Flow:**
```
Error Trigger → GET Execution Details (n8n API, includeData: true) → GET Case Details → POST Internal Note → Discord Notify
```

**Case ID extraction:**
```
$json.data.resultData.runData['When Executed by Another Workflow'][0].data.main[0][0].json.id
```

**Internal note message:** `"Automated Knowledge Article creation failed — please review error. ***Error: <message>***"`

**Discord embed title:** `"Knowledge Agent Failed"`

**Discord credential:** Error Webhook (`qnlCF7zk4NMoHPHS`)

Alert-only — no retry logic. Case stays `Closed` with `cKbNumber` empty and is retried next cycle automatically.

---

## 8. Test Plan

| # | Scenario | Expected result |
|---|----------|-----------------|
| 1 | Closed case, `cKnowledgeCategory = Functioning as Expected`, full stream | FAE article created as Draft, `cScope`/`cDescription` populated, Discord notif sent, `cKbNumber` written back |
| 2 | Closed case, `cKnowledgeCategory = Best Practice & How-to`, full stream | How-to article created, `cProblem` + `cHowTo` populated with numbered steps, `cKbNumber` written back |
| 3 | Closed case, `cKnowledgeCategory = Deferral`, no workaround documented | Deferral article created, `cWorkaround` omitted entirely, `cKbNumber` written back |
| 4 | Case with sparse stream (minimal notes) | Article created with only fields that have data — no invented content |
| 5 | `cKbNumber` already set on a case | Poller excludes it — not reprocessed |
| 6 | `cKnowledgeCategory = Not Applicable` | Poller excludes it — never reaches the worker |
| 7 | Force AI failure | Error handler fires, internal note on case, Discord alert, `cKbNumber` stays empty, retried next cycle |
| 8 | Two eligible cases in one poll cycle | Two parallel worker executions, both articles created independently |

---

## 9. Known Limitations & Assumptions

- **Sparse case streams:** If IT or the customer documented very little, the article may have mostly empty fields. This is intentional — the agent does not fabricate content.
- **Article quality depends on case documentation:** The agent is only as good as what IT wrote in the case. Poor documentation = thin KB article.
- **Draft articles require human review:** IT must manually publish each article. No automated publish path.
- **Duplicate article possible:** If `Create KB Article` succeeds but `Patch Case KB Number` fails, the next cycle creates a second article. Rare; accepted for now — same limitation as the Resolution Agent's closing note.
- **cScope accuracy:** Scope tags are AI-extracted from the case subject and stream. Quality depends on how specifically the case was filed.

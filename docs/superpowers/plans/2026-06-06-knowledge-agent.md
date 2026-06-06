# Knowledge Agent Implementation Plan

**Goal:** Build the Knowledge Agent — a 3-workflow n8n pipeline that converts closed, categorised EspoCRM cases into Draft KB articles and notifies IT for review via Discord.

**Architecture:** Knowledge Poller (30-min schedule) queries all `Closed` cases where `cKnowledgeCategory` is set and `cKbNumber` is empty, fans out to the Knowledge Agent worker. The worker pre-fetches case details and stream, passes both to an AI Agent that writes a category-specific KB article (Draft), patches `cKbNumber` on the case to de-claim it, and sends a Discord notification to `#knowledge-review`. A Knowledge Error Handler covers worker failures.

**Tech Stack:** n8n, EspoCRM REST API (`http://espocrm`), OpenAI gpt-4o-mini, Discord webhook

---

### Task 0: GitHub Setup

- [x] **Step 0.1: Create GitHub issue**
- [x] **Step 0.2: Create feature branch** (`feat/knowledge-agent` off `develop`)

---

### Task 1: EspoCRM Schema

Navigate to: **Admin → Entity Manager → KnowledgeBaseArticle → Fields → Add Field**

- [x] **Step 1.1: Add cArticleType**

  | Setting | Value |
  |---------|-------|
  | Field type | Enum |
  | Name | `articleType` |
  | Label | `Article Type` |
  | Options | `Functioning as Expected`, `Best Practice & How-to`, `Deferral` |

- [x] **Step 1.2: Add cRelatedCaseNumber**

  | Setting | Value |
  |---------|-------|
  | Field type | Varchar |
  | Name | `relatedCaseNumber` |
  | Label | `Related Case Number` |
  | Max length | 100 |

- [x] **Step 1.3: Add cScope**

  | Setting | Value |
  |---------|-------|
  | Field type | Text |
  | Name | `scope` |
  | Label | `Scope` |

- [x] **Step 1.4: Add cProblem**

  | Setting | Value |
  |---------|-------|
  | Field type | Text |
  | Name | `problem` |
  | Label | `Problem` |

- [x] **Step 1.5: Add cHowTo**

  | Setting | Value |
  |---------|-------|
  | Field type | Text |
  | Name | `howTo` |
  | Label | `How To` |

- [x] **Step 1.6: Add cKnownIssue**

  | Setting | Value |
  |---------|-------|
  | Field type | Text |
  | Name | `knownIssue` |
  | Label | `Known Issue` |

- [x] **Step 1.7: Add cWorkaround**

  | Setting | Value |
  |---------|-------|
  | Field type | Text |
  | Name | `workaround` |
  | Label | `Workaround` |

- [x] **Step 1.8: Add cAdditionalInfo**

  | Setting | Value |
  |---------|-------|
  | Field type | Text |
  | Name | `additionalInfo` |
  | Label | `Additional Information` |

- [x] **Step 1.9: Add cArticleNumber**

  | Setting | Value |
  |---------|-------|
  | Field type | Number (auto-increment) |
  | Name | `articleNumber` |
  | Label | `Article Number` |
  | Prefix | `KB` |
  | Pad length | `5` |

- [x] **Step 1.10: Add cAuthor (Many-to-One relationship)**

  Navigate to: **Admin → Entity Manager → KnowledgeBaseArticle → Relationships → Add Relationship**

  | Setting | Value |
  |---------|-------|
  | Type | Many-to-One |
  | Entity | `User` |
  | Name | `author` |
  | Label (left) | `Author` |

- [x] **Step 1.11: Add layout fields**

  Navigate to: **Admin → Entity Manager → KnowledgeBaseArticle → Layouts → Detail**

  Add all custom fields to the layout:
  `cArticleNumber`, `cArticleType`, `cAuthor`, `cScope`, `description`, `cProblem`, `cHowTo`, `cKnownIssue`, `cWorkaround`, `cAdditionalInfo`

  Repeat for **Edit View** and **Detail Small** layouts.

- [x] **Step 1.12: Set Dynamic Logic — description** (visible when `Article Type = Functioning as Expected`)
- [x] **Step 1.13: Set Dynamic Logic — cProblem** (visible when `Article Type = Best Practice & How-to`)
- [x] **Step 1.14: Set Dynamic Logic — cHowTo** (visible when `Article Type = Best Practice & How-to`)
- [x] **Step 1.15: Set Dynamic Logic — cKnownIssue** (visible when `Article Type = Deferral`)
- [x] **Step 1.16: Set Dynamic Logic — cWorkaround** (visible when `Article Type = Deferral`)

- [x] **Step 1.17: Add before-save formula**

  Navigate to: **Admin → Entity Manager → KnowledgeBaseArticle → Formula → Before Save**

  ```
  ifThen(
      isEmpty(expirationDate),
      expirationDate = addYears(datetime\now(), 1)
  );

  ifThen(
      status == 'Published' && isEmpty(publishDate),
      publishDate = date\today()
  );
  ```

- [x] **Step 1.18: cKbNumber on Case — recreate as Varchar**

  `cKbNumber` on the **Case** entity must be type **Varchar** (not URL). If it was URL, delete and recreate.

---

### Task 2: Discord Setup

- [x] **Step 2.1: Create `#knowledge-review` channel in Discord**

- [x] **Step 2.2: Create webhook for `#knowledge-review`**

  Discord: **Channel Settings → Integrations → Webhooks → New Webhook** → copy URL.

- [x] **Step 2.3: Add Discord Webhook credential in n8n**

  **Credentials → Add Credential → Discord Webhook**:
  - **Name:** `Knowledge Review Notification`
  - **Webhook URL:** *(paste the webhook URL)*

---

### Task 3: Build Knowledge Agent (Worker) Workflow

Create a new workflow in n8n named **"Knowledge Agent"**.

- [ ] **Step 3.1: Add trigger node**

  | Setting | Value |
  |---------|-------|
  | Node type | When Executed by Another Workflow |
  | Name | `When Executed by Another Workflow` |
  | Input data mode | Accept all data |

- [ ] **Step 3.2: Add GET Case Details node**

  Connect from: `When Executed by Another Workflow`

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request |
  | Name | `GET Case Details` |
  | Method | GET |
  | URL | `http://espocrm/api/v1/Case/{{ $json.id }}` |
  | Authentication | Generic Credential Type → Custom Auth account |
  | Send query params | ✅ |
  | Retry on fail | ✅ — Max tries: 3, Wait: 3000ms |

  Query parameters:

  | Name | Value |
  |------|-------|
  | `select` | `id,number,name,description,status,cKnowledgeCategory,cKbNumber,assignedUserName,assignedUserId` |

- [ ] **Step 3.3: Add GET Case Activity node**

  Connect from: `GET Case Details`

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request |
  | Name | `GET Case Activity` |
  | Method | GET |
  | URL | `http://espocrm/api/v1/Case/{{ $('When Executed by Another Workflow').first().json.id }}/stream` |
  | Authentication | Generic Credential Type → Custom Auth account |
  | Retry on fail | ✅ — Max tries: 3, Wait: 3000ms |

- [ ] **Step 3.4: Add AI Agent node**

  Connect from: `GET Case Activity`

  | Setting | Value |
  |---------|-------|
  | Node type | AI Agent |
  | Name | `AI Agent` |
  | Prompt | Define (expression mode — paste below) |
  | Retry on fail | ❌ (side-effecting) |

  Prompt:

  ```
  =You are a Knowledge Base Article writer for an IT support team.

  You are working on the following case:
  - Case ID: {{ $('GET Case Details').first().json.id }}
  - Case Number: {{ $('GET Case Details').first().json.number }}
  - Case Name: {{ $('GET Case Details').first().json.name }}
  - Category: {{ $('GET Case Details').first().json.cKnowledgeCategory }}

  Case Activity Stream (JSON):
  {{ JSON.stringify($('GET Case Activity').first().json.list) }}

  =========================
  STRICT RULES
  =========================
  - Only write what is explicitly stated in the case details or stream above.
  - Do not infer, assume, or invent any information.
  - If you are unsure about something, omit it entirely. Do not mention it at all.
  - Do not use phrases like "it appears", "likely", "possibly", or "may have".
  - If a field has nothing to fill in, pass an empty string for that field.

  =========================
  SCOPE FORMAT
  =========================
  The cScope field must be specific and comma-separated.
  Go from broad to narrow. Example: "Microsoft, Microsoft Word 2021, Document, Upload Image"
  Extract scope tags from the case name, description, and stream.

  =========================
  ARTICLE TYPE SELECTION
  =========================
  Read the Category value above. Use the matching template below.

  --- TEMPLATE: Functioning as Expected ---
  Use when Category = "Functioning as Expected"
  Tone: factual, neutral, explanatory.

  Fields to populate:
  - cScope: specific comma-separated tags
  - description: Describe what the user reported, how they encountered it,
    why the system is functioning as expected, and how that was determined.
    Only include points that are documented in the case. Omit anything unclear.
    Pass empty string if nothing can be stated with certainty.
  - cAdditionalInfo: Look for any of the following in the case stream:
    edge cases or specific conditions that trigger the behavior, affected
    environments or software versions, related symptoms reported, or
    observations that add context to why the system behaves this way.
    Only include what is documented. Omit if none of the above exist.
  - Pass empty string for cProblem, cHowTo, cKnownIssue, cWorkaround.

  --- TEMPLATE: Best Practice & How-to ---
  Use when Category = "Best Practice & How-to"
  Tone: instructional, clear, step-oriented.

  Fields to populate:
  - cScope: specific comma-separated tags
  - cProblem: Explain what the user was trying to do or resolve.
    Only from what is documented. Do not add context.
    Pass empty string if not documented.
  - cHowTo: Write a numbered step-by-step guide based on the resolution.
    Format each step as:
      Step N: [action]
      Explanation: [optional — only include if explicitly documented]
    Do not add steps that are not documented in the case.
    Pass empty string if the resolution steps are not documented.
  - cAdditionalInfo: Look for any of the following in the case stream:
    prerequisites before following the steps, common mistakes to avoid,
    alternative approaches mentioned, or version-specific notes.
    Only include what is documented. Omit if none of the above exist.
  - Pass empty string for description, cKnownIssue, cWorkaround.

  --- TEMPLATE: Deferral ---
  Use when Category = "Deferral"
  Tone: transparent, factual, helpful.

  Fields to populate:
  - cScope: specific comma-separated tags
  - cKnownIssue: Describe the known problem and why it is being deferred.
    Only state what is documented. Do not speculate on timelines or causes.
    Pass empty string if not documented.
  - cWorkaround: Provide the workaround steps if they are documented in the case.
    Pass empty string if no workaround was documented.
  - cAdditionalInfo: Look for any of the following in the case stream:
    the scope of impact (affected users or systems), any temporary
    mitigations beyond the workaround, or context about why the fix
    is being deferred. Only include what is documented. Omit if none
    of the above exist.
  - Pass empty string for description, cProblem, cHowTo.

  =========================
  FIELDS ALWAYS INCLUDED (all categories)
  =========================
  Regardless of category, always populate:
  - name: a clear, concise article title derived from the case name and context
  - cArticleType: copy the Category value exactly as shown above
  - cRelatedCaseNumber: use the Case Number shown above
  - cAuthorId: use the assignedUserId from the case if present; omit this field entirely if no assignee
  - status: always "Draft"

  =========================
  EXECUTION ORDER
  =========================
  1. Call Create KB Article with all fields populated as instructed above.
  2. From the Create KB Article response, retrieve the `cArticleNumber` value.
  3. Call Patch Case KB Number using the Case ID and the `cArticleNumber` value.
  ```

- [ ] **Step 3.5: Add OpenAI Chat Model subnode**

  | Setting | Value |
  |---------|-------|
  | Node type | OpenAI Chat Model |
  | Model | `gpt-4o-mini` |
  | Credential | OpenAI account |

- [ ] **Step 3.6: Add Window Buffer Memory subnode**

  | Setting | Value |
  |---------|-------|
  | Node type | Window Buffer Memory |
  | Name | `Simple Memory` |
  | Session ID type | Custom Key |
  | Session Key | `={{ $('When Executed by Another Workflow').first().json.id }}` |
  | Context window length | `10` |

- [ ] **Step 3.7: Add Create KB Article tool node**

  Connect as **AI Tool** to the AI Agent:

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request Tool |
  | Name | `Create KB Article` |
  | Tool description | `Call this FIRST. Creates a Draft KB article in EspoCRM. Pass all fields as instructed. Returns the created article including its number — use the number in Patch Case KB Number.` |
  | Method | POST |
  | URL | `http://espocrm/api/v1/KnowledgeBaseArticle` |
  | Authentication | Generic Credential Type → Custom Auth account |
  | Send body | ✅ |

  Body parameters:

  | Name | Value |
  |------|-------|
  | `name` | `={{ $fromAI('name') }}` |
  | `status` | `Draft` |
  | `cArticleType` | `={{ $fromAI('cArticleType') }}` |
  | `cRelatedCaseNumber` | `={{ $fromAI('cRelatedCaseNumber') }}` |
  | `cAuthorId` | `={{ $fromAI('cAuthorId') }}` |
  | `cScope` | `={{ $fromAI('cScope') }}` |
  | `description` | `={{ $fromAI('description') }}` |
  | `cProblem` | `={{ $fromAI('cProblem') }}` |
  | `cHowTo` | `={{ $fromAI('cHowTo') }}` |
  | `cKnownIssue` | `={{ $fromAI('cKnownIssue') }}` |
  | `cWorkaround` | `={{ $fromAI('cWorkaround') }}` |
  | `cAdditionalInfo` | `={{ $fromAI('cAdditionalInfo') }}` |

- [ ] **Step 3.8: Add Patch Case KB Number tool node**

  Connect as **AI Tool** to the AI Agent:

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request Tool |
  | Name | `Patch Case KB Number` |
  | Tool description | `Call this SECOND, after Create KB Article succeeds. Writes the KB article number back to the originating case. Requires the case ID and the cArticleNumber from the Create KB Article response.` |
  | Method | PATCH |
  | URL | `=http://espocrm/api/v1/Case/{{ $fromAI('case_id') }}` |
  | Authentication | Generic Credential Type → Custom Auth account |
  | Send body | ✅ |

  Body parameters:

  | Name | Value |
  |------|-------|
  | `cKbNumber` | `={{ $fromAI('cArticleNumber') }}` |

- [ ] **Step 3.9: Add Discord Notify node**

  Connect from: `AI Agent` (main output)

  | Setting | Value |
  |---------|-------|
  | Node type | Discord |
  | Name | `Discord Notify` |
  | Credential | `Knowledge Review Notification` |
  | Resource | Webhook |
  | Operation | Send a Message |
  | Message | *(leave empty)* |

  Enable **Embeds** → **Add Embed** → Input Method: `Enter Fields`:

  | Setting | Value |
  |---------|-------|
  | Title | `New KB Draft Ready for Review` |
  | Color | `#3498DB` |

  Description — click ✨ to switch to expression mode:

  ```
  A new Draft KB article has been created and is awaiting your review.

  **Case:** {{ $('GET Case Details').first().json.number }} — {{ $('GET Case Details').first().json.name }}
  **Category:** {{ $('GET Case Details').first().json.cKnowledgeCategory }}

  Review in EspoCRM → Knowledge Base → filter by Status: Draft
  ```

- [ ] **Step 3.10: Configure workflow settings**

  Workflow **Settings** panel:

  | Setting | Value |
  |---------|-------|
  | Error workflow | *(leave blank — set in Task 5)* |
  | Caller policy | Workflows from same owner |

- [ ] **Step 3.11: Save and note workflow ID**

  Save the workflow. Copy the ID from the browser URL — the Poller needs it.

---

### Task 4: Build Knowledge Error Handler Workflow

Create a new workflow in n8n named **"Knowledge Error Handler"**.

- [ ] **Step 4.1: Add Error Trigger node**

  | Setting | Value |
  |---------|-------|
  | Node type | Error Trigger |
  | Name | `Error Trigger` |

- [ ] **Step 4.2: Add GET Execution Details node**

  Connect from: `Error Trigger`

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request |
  | Name | `GET Execution Details` |
  | Method | GET |
  | URL | `http://localhost:5678/api/v1/executions/{{ $json.execution.id }}` |
  | Authentication | Generic Credential Type → n8n API |
  | Send query params | ✅ |

  Query parameters:

  | Name | Value |
  |------|-------|
  | `includeData` | `true` |

- [ ] **Step 4.3: Add GET Case Details node**

  Connect from: `GET Execution Details`

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request |
  | Name | `GET Case Details` |
  | Method | GET |
  | URL | `=http://espocrm/api/v1/Case/{{ $json.data.resultData.runData['When Executed by Another Workflow'][0].data.main[0][0].json.id }}` |
  | Authentication | Generic Credential Type → Custom Auth account |

- [ ] **Step 4.4: Add POST Internal Note node**

  Connect from: `GET Case Details`

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request |
  | Name | `POST Internal Note` |
  | Method | POST |
  | URL | `http://espocrm/api/v1/Note` |
  | Authentication | Generic Credential Type → Custom Auth account |
  | Send body | ✅ |

  Body parameters:

  | Name | Value |
  |------|-------|
  | `type` | `Post` |
  | `parentType` | `Case` |
  | `parentId` | `={{ $('GET Case Details').first().json.id }}` |
  | `isInternal` | `true` |
  | `post` | `=Automated Knowledge Article creation failed — please review error. ***Error: {{ $('Error Trigger').first().json.execution.error.message }}***` |

- [ ] **Step 4.5: Add Discord Notify node**

  Connect from: `POST Internal Note`

  | Setting | Value |
  |---------|-------|
  | Node type | Discord |
  | Name | `Discord Notify` |
  | Credential | Error Webhook (`qnlCF7zk4NMoHPHS`) |
  | Resource | Webhook |
  | Operation | Send a Message |
  | Message | *(leave empty)* |

  Enable **Embeds** → **Add Embed** → Input Method: `Enter Fields`:

  | Setting | Value |
  |---------|-------|
  | Title | `Knowledge Agent Failed` |
  | Color | `#E74C3C` |

  Description — click ✨ to switch to expression mode:

  ```
  The Knowledge Agent failed to process a case. Please review the error and check the case in EspoCRM.

  **Case:** {{ $('GET Case Details').first().json.number }} — {{ $('GET Case Details').first().json.name }}
  **Error:** {{ $('Error Trigger').first().json.execution.error.message }}

  Case stays Closed with cKbNumber empty — retried next cycle automatically.
  ```

- [ ] **Step 4.6: Save and note Error Handler workflow ID**

---

### Task 5: Wire Error Handler to Knowledge Agent

- [ ] **Step 5.1: Set errorWorkflow on Knowledge Agent**

  Open **Knowledge Agent** → **Settings**:

  | Setting | Value |
  |---------|-------|
  | Error workflow | *(paste Knowledge Error Handler workflow ID from Step 4.6)* |

- [ ] **Step 5.2: Activate both workflows**

  Toggle ON: Knowledge Agent, Knowledge Error Handler.

---

### Task 6: Build Knowledge Poller Workflow

Create a new workflow in n8n named **"Knowledge Poller"**.

- [ ] **Step 6.1: Add Schedule Trigger node**

  | Setting | Value |
  |---------|-------|
  | Node type | Schedule Trigger |
  | Trigger interval | Every 30 minutes |

- [ ] **Step 6.2: Add GET Cases node**

  Connect from: `Schedule Trigger`

  | Setting | Value |
  |---------|-------|
  | Node type | HTTP Request |
  | Name | `GET Cases` |
  | Method | GET |
  | URL | `http://espocrm/api/v1/Case` |
  | Authentication | Generic Credential Type → Custom Auth account |
  | Send query params | ✅ |
  | Retry on fail | ✅ — Max tries: 3, Wait: 3000ms |

  Query parameters:

  | Name | Value |
  |------|-------|
  | `where[0][type]` | `equals` |
  | `where[0][attribute]` | `status` |
  | `where[0][value]` | `Closed` |
  | `where[1][type]` | `in` |
  | `where[1][attribute]` | `cKnowledgeCategory` |
  | `where[1][value][0]` | `Functioning as Expected` |
  | `where[1][value][1]` | `Best Practice & How-to` |
  | `where[1][value][2]` | `Deferral` |
  | `where[2][type]` | `isEmpty` |
  | `where[2][attribute]` | `cKbNumber` |
  | `select` | `id,number,name,status,cKnowledgeCategory,cKbNumber` |
  | `maxSize` | `5` |
  | `orderBy` | `createdAt` |
  | `order` | `asc` |

  > Use explicit indices (`[0]`, `[1]`, `[2]`) for array values — not `[]`. n8n combines `[]` params into a single array object which EspoCRM cannot parse. Explicit indices are sent as separate query string entries and work correctly.

- [ ] **Step 6.3: Add Split Out node**

  Connect from: `GET Cases`

  | Setting | Value |
  |---------|-------|
  | Node type | Split Out |
  | Field to split out | `=list` *(expression mode)* |

- [ ] **Step 6.4: Add Execute Workflow node**

  Connect from: `Split Out`

  | Setting | Value |
  |---------|-------|
  | Node type | Execute Workflow |
  | Name | `Execute Knowledge Agent` |
  | Source | Database |
  | Workflow | *(select Knowledge Agent — ID from Step 3.11)* |
  | Mode | Run once for each item |
  | Wait for sub-workflow | ❌ |

- [ ] **Step 6.5: Activate Knowledge Poller**

---

### Task 7: Test

- [ ] **Test 1 — FAE:** Close a case, set `cKnowledgeCategory = Functioning as Expected`, clear `cKbNumber`. Trigger poller. Expect: Draft article created, `description` populated, `cKbNumber` written back, Discord notification sent.

- [ ] **Test 2 — Best Practice:** Close a case, set `cKnowledgeCategory = Best Practice & How-to`. Expect: `cProblem` + `cHowTo` populated, `cKbNumber` written back, Discord notification sent.

- [ ] **Test 3 — Deferral (no workaround):** Close a case, set `cKnowledgeCategory = Deferral`, no workaround documented. Expect: `cKnownIssue` populated, `cWorkaround` empty, `cKbNumber` written back.

- [ ] **Test 4 — De-claim:** Re-trigger poller after Test 1. Expect: case not reprocessed (`cKbNumber` is set, excluded by filter).

- [ ] **Test 5 — Not Applicable excluded:** Set a case to `cKnowledgeCategory = Not Applicable`. Expect: poller never picks it up.

- [ ] **Test 6 — Error handler:** Break the Knowledge Agent (e.g. invalid URL). Run poller. Expect: error handler fires, internal note on case, Discord error alert, `cKbNumber` stays empty. Restore broken URL after confirming.

- [ ] **Test 7 — Sparse stream:** Use a case with minimal documentation. Expect: article created with only fields that have data — no invented content.

- [ ] **Test 8 — Two cases:** Close two cases with different categories, both `cKbNumber` empty. Trigger poller. Expect: two parallel executions, two Draft articles, two Discord notifications.

---

### Task 8: Export, Commit, and PR

- [ ] **Step 8.1: Export workflows**

  In n8n: open each workflow → **⋮ menu → Download**:
  - `workflows/knowledge-agent/agent.json`
  - `workflows/knowledge-agent/error-handler.json`
  - `workflows/knowledge-agent/poller.json`

- [ ] **Step 8.2: Commit**

  ```bash
  git add workflows/knowledge-agent/agent.json workflows/knowledge-agent/error-handler.json workflows/knowledge-agent/poller.json
  git commit -m "feat: add knowledge agent workflows (refs #<issue-number>)"
  ```

- [ ] **Step 8.3: Push and create PR**

  ```bash
  git push -u origin feat/knowledge-agent
  ```

  PR:
  - **Title:** `feat: knowledge agent`
  - **Base branch:** `develop`
  - **Body:** Implements the Knowledge Agent — converts closed, categorised EspoCRM cases into Draft KB articles. Notifies IT via Discord #knowledge-review for manual review and publish. Closes #<issue-number>.

- [ ] **Step 8.4: After PR merges — close GitHub issue**

  Close the GitHub issue with a comment: *"Resolved in PR #<pr-number>, merged to develop."*

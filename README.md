# ai-ticket-triager

Monorepo for the AI Ticket Triager project — an n8n workflow that automatically triages support tickets, paired with an Angular UI for reviewing and re-triaging cases.

## Structure

```
ai-ticket-triager/
├── ui/           # Angular frontend (retriage-ui)
└── workflows/    # n8n workflow definitions
```

## ui/

Angular 21 app that displays a ticket table and triggers re-triage via webhook.

```bash
cd ui
npm install
npm start        # dev server at http://localhost:4200
npm run build    # production build → ui/dist/
npm test         # unit tests via Vitest
```

> Copy `ui/src/environments/environment.example.ts` to `environment.ts` and fill in your webhook URL before running.

## workflows/

Contains the exported n8n workflow JSON (`AI Ticket Triager.json`). Import it into your n8n instance to set up the triage automation.

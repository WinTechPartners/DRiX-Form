# DRiX Form

A lead form. When the visitor presses Submit, two things happen.

1. **Research.** The submission (name, email, company, product/solution, notes) fires DRiX modules:
   `company-research`, `pain-points` (company level), `question-blocks`. The result goes to the seller's team
   (Rain Networks, see `forms.json`) as one email.
2. **Acknowledgement.** The customer gets a thank-you that says someone will be with them shortly, plus an
   **In the meantime...** section from TDE (the `sma` module, which answers only from cited TDE atoms).
   A copy of that exact email is inside the team email.

The visitor never waits on research. The acknowledgement lane (TDE answer, then email) runs beside the research
lane, and the team email goes out when both finish. Any step that fails is recorded and shown in the team email;
the run carries on.

## Rules it keeps

- **No paid lookups.** `individual-research` and treg are never called (the client refuses it, and a test checks).
- **No guessed domains.** The company domain comes from the work email only. Personal mail (gmail etc.) skips
  company research and the team email says so.
- **No invented guidance.** If TDE has no cited answer, the customer email says so plainly instead of padding.
- **Provider keys stay in the modules.** The modules send their LLM, search and lookup calls through KeyProxy.
  This service holds only `MODULE_API_KEY` and `RESEND_API_KEY`.
- **Abuse limits.** Honeypot field, 10 posts per IP per hour, 2 per inbox per day, 20 KB body cap, all user text
  HTML-escaped in both emails, line breaks stripped from anything that lands in a header.

## Run

```
cp .env.example .env   # fill in, then export the variables
npm test               # 12 tests, no network
npm start              # http://localhost:8080  (the Rain form)
```

Zero npm dependencies. Node 20+. On Railway: one service, a volume mounted at `DATA_DIR`
(submissions are kept as JSON lines in `submissions.jsonl`).

## Endpoints

| | |
|---|---|
| `GET /` or `/f/:key` | the hosted form (embeddable in an iframe from `FORM_ALLOWED_ORIGINS`) |
| `POST /api/submit/:key` | JSON or form-encoded. 202 at once. 400 with per-field errors. |
| `GET /api/submissions/:id/status` | state only, no personal data |
| `POST /api/chat/:id` | 501. Reserved for the v2 text SMA chat bot. |

Submit from the seller's own site by posting JSON to `/api/submit/rain` (add its origin to `FORM_ALLOWED_ORIGINS`).

## Add another seller

Add a block to `forms.json`. Nothing else in the code names a seller.

## v2: text SMA chat bot

Left room, not built: `chat` on each submission record, the reserved route, and the `sma` module already answers
from TDE with sources. The bot would be offered from the acknowledgement email and use the product/solution KB and
partner KB.

## Known limits

- A restart in the middle of a run leaves that submission in state `running`; it is not retried (retrying could
  email the customer twice).
- `company-research` and `pain-points` need a deployed module service each; `question-blocks` needs
  `callLLM`. See the DRiX-Modules README for the `MODULE_URL_*` names.
- Fork decision: no form builder was forked. See the project thread.

# AwareNet study

Materials for the online experiment in AwareNet's `docs/research/research_proposal.txt` (private):
3 arms (no message / plain warning / mechanism card), pre-test → staged browsing → post-test.

## What is here

- `index.html` + `study/` — the study site (one static page runs the whole session; section "Study site").
- `retest.html` — the optional delayed retest (form Z), entered with the code saved at the end of the session.
- `apps-script/Code.gs` — the Google Apps Script backend (allocation + data rows into a Google Sheet).

- `pages/` — the 6 staged browsing pages, in study order (`items.json` → `browsing`). Plain HTML, no
  AwareNet badge: the study site adds the badge and card per arm. Must work from 360 px to 1100 px wide.
- `quiz/src/` — quiz items as HTML (forms X, Y and optional retest form Z, 12 items each);
  `quiz/img/` — the rendered PNGs shown to participants.
- `items.json` — manifest: form, correct answer, trick type and source of every item.
- `tools/render.js` — renders `quiz/src/*.html` to `quiz/img/*.png`.
- `analysis/` — the preregistered analysis script, a simulator and its checks (section "Analysis").

## Rules for every stimulus

- Knock-offs only: fictional brands and domains; no real logos, faces, phone numbers or QR codes;
  no links out; Vietnamese text (English kept only for terms such as casino, jackpot, Black Friday).
- One trick per manipulative item, so "which trick?" has one correct answer. Ordinary items carry no
  urgency, scarcity or decoy pricing.
- The author's original screenshots of real sites are never committed here.

## Render

```bash
node tools/render.js          # all items
node tools/render.js X03_ldw_rong Y01_bonus_150
```

Playwright is borrowed from `../AwareNet/training/collector/node_modules/playwright`
(override with `PLAYWRIGHT_PATH`). Fonts load from Google Fonts, so rendering needs network access.

## Study site

Session (research_proposal.txt section 4): consent -> screener (age 18-24, never gambled; criteria never
shown) -> baseline (+ attention check 1) -> server allocation (block randomisation: 3 arms x 2 form
orders in blocks of 6) -> pre-test (form X or Y, 12 items, random item order) -> 6 staged pages in a
simulated browser (25 s minimum, visible time only; one page question each) -> post-test (other form,
+ appeal 1-7) -> message probe (+ ratings in P/C, attention check 2) -> GFM -> honesty item, retest
opt-in -> submit -> debrief, completion code (+ retest code).

Arms: N no badge; P the flagged badge with the line "Trang này có thể đang thao túng bạn thế nào?" as
plain text (since 23/12); C the same badge and line + explainer panel open with one fixed card per
page ("Xem thêm" works, no rotation). Badge/panel styles are copied from AwareNet's content.js; card
text is generated from AwareNet's edu-cards.js by `node tools/sync-cards.js` (do not edit
`study/js/cards.js` by hand). Participant-facing text lives in `study/js/content.js`; settings and
the `[FILL]` values in `study/js/config.js`.

Run locally (any static server; the pages need http://, not file://):

```bash
python3 -m http.server 8000
# http://localhost:8000/?dev=1&arm=C&order=XY   dev: 3 s pages, nothing sent, JSON shown at the end
# http://localhost:8000/?pilot=1                pilot: data marked pilot, also takes form Z
# http://localhost:8000/retest.html?dev=1       delayed retest
node tools/e2e.js C XY 1280   # automated run-through (arm, order, width[, pilot=1])
```

Only a completed session is sent (one row); a screen-out sends its reason only. No name, email,
IP, user agent or URL is stored. Progress is kept in localStorage, so a reload resumes the session.

### Deploy (before the pilot)

1. Google Sheet (data) -> Extensions -> Apps Script -> paste `apps-script/Code.gs` -> Deploy -> New
   deployment -> Web app, execute as Me, access Anyone -> put the `/exec` URL in `config.js` `endpoint`.
   Sheets `allocations`, `sessions`, `screenouts`, `retest` are created on first use.
2. Payment: a separate Google Form (completion code, phone/MoMo, session date, "invite me to the
   retest"). Its responses go to a different Sheet. "Collect email addresses" OFF and "Limit to 1
   response" OFF (decided 8/12: it forces a Google sign-in); duplicates are caught by the
   phone/MoMo number. Get a pre-filled link with code `XXX` and put
   it in `paymentFormUrl` with `{code}` in place of `XXX`. Same for `retestPaymentFormUrl`.
3. Fill `contact` and `paymentText`; decide `retestEnabled` (proposal 4.5 go/no-go) and `withdrawBy`.
4. Push to GitHub (public repo) -> Settings -> Pages -> Deploy from branch `main`, folder `/`.
5. Run one `?pilot=1` session yourself and check the row appears in the Sheet. Then DELETE that
   row from `sessions`: completed pilot rows count toward the pilot cap.

### What is open (Apps Script -> Project Settings -> Script properties; no re-deploy needed)

| Property | Values | Effect |
|---|---|---|
| `PHASE` | `pilot` (default if missing), `main`, `closed` | pilot: only `?pilot=1` works, up to `PILOT_CAP`; main: only the main link works; closed: no new starts, sessions in progress can still be submitted |
| `PILOT_CAP` | number, default 15 | A place = a completed pilot session, or a start (past the screener) in the last 90 min not yet submitted |
| `MAIN_CAP` | number, default 175 (for ~150 valid) | Same counting for the main study. Counts COMPLETED sessions, not valid ones: raise it if exclusions leave fewer than 150 valid (stop rule: 150 valid or 28/12) |
| `RETEST` | `open` | `retest.html` accepts answers; anything else = closed |

### Retest invitations (`apps-script/invites.gs`)

Emails the retest link once to everyone on day 7-10 who opted in, every morning between 8:00 and 9:00,
from the Google account that owns the payment Sheet, and sends you a summary (counts only).

1. Payment form: the retest question offers 5.000đ; "Có" leads to a section with one required short-answer
   question, "Email để nhận lời mời" (response validation: Text -> Email); "Không" goes to Submit.
2. Payment Sheet -> Extensions -> Apps Script -> paste `invites.gs` (NOT into the data Sheet's script).
3. Set `START_DATE` to the first day of the main study, so pilot rows are skipped.
4. Run `setup` once and accept the permissions, then `sendTest` and check the email you get.

Before day 7: fill `retestPaymentFormUrl` and set `RETEST` = `open`. If either is missing, nobody is emailed
and the summary says why. `BY HAND` rows have no usable email: use the Zalo link and message, tick `Sent`.
Keep the `Invites` tab until the retest closes (it records who was invited); delete it with the contact
details within 30 days of the last payment. Test: `node tools/test-invites.js`.

`?dev=1` is never locked (it sends nothing). Closed links show "Khảo sát hiện chưa mở"; a full pilot
shows "Đợt thử nghiệm đã đủ người". When the pilot ends: set `PHASE` to `closed` until the
preregistration is done, then `main`.

### Data (`sessions` sheet, column `json`; long rows continue in the next columns)

`arm`, `order`, `data.alloc` (source `server` or `local` if the server was unreachable),
`data.screener`, `data.baseline` (`ac1Pass`), `data.quiz_pre` / `quiz_post` / `quiz_pilotz`
(`form`, `order`, `items[]`: `id`, `pos`, `yes`, `trick`, `appeal`, `rtMs`, `zooms`), `data.browse[]`
(`page`, `durMs` visible time, `maxScroll` 0-1, `q.correct`, `msg`: `panelOpenMs`, `hoverMs`, `taps`,
`moreOpens`, `panelCloses`, `panelReopens`, `badgeClosed`), `data.msg` (`probe`, ratings, `ac2Pass`),
`data.gfm.answers` (letters a-d per item; key in proposal 4.6), `data.final` (`honest`, `retest`),
`totalMs`, `hiddenMs`, `reloads`, `viewport`. Scoring is done by the analysis script from `items.json`.
Before sharing on OSF: drop `completionCode` and `retestCode`.

## Analysis

`analysis/analysis.py` reads the `sessions` tab downloaded as CSV (File → Download → CSV, one tab
at a time), scores everyone from `items.json`, applies the preregistered exclusions and writes
`report.md`, `tables/*.csv` and `participants.csv` (anonymised: no codes, free text or timestamps).
The plan it implements is the AwareNet proposal, sections 3, 4.2, 4.5, 4.6 and 8. Finer choices are listed at
the end of the report.

```bash
python3 -m venv analysis/.venv && analysis/.venv/bin/pip install -r analysis/requirements.txt
analysis/.venv/bin/python analysis/check_sim.py                 # checks on simulated data (~1-2 min, uses several cores)
analysis/.venv/bin/python analysis/simulate.py /tmp/sim         # one fake dataset, Sheet format
analysis/.venv/bin/python analysis/analysis.py /tmp/sim/sessions.csv --retest /tmp/sim/retest.csv --out /tmp/sim/out
analysis/.venv/bin/python analysis/analysis.py data/sessions.csv --pilot      # pilot checks only
```

- Blinding: without `--unblind` the arms are random letters (key in `blind_key.json`), contrasts
  are all pairs with no Holm correction, and the message tables are skipped because they reveal
  the arms. Use it to check the exclusions and assumptions, then fix the script, then unblind.
- `check_sim.py` verifies: split-cell CSV parsing; every planted bad row excluded for its reason
  and no clean row excluded; H1 family-wise error ≤ 5% and H2 false positives ≤ 5% on null data;
  unbiased estimates and ~95% CI coverage on a planted effect (d ≈ 0.5); the mixed model against
  statsmodels and with arm effects that vary by item; and it reports the power, also at the pilot hit rate.
- Keep real data in `analysis/data/` and results in `analysis/out/` (both git-ignored).
- After the last payment, the retest close and the withdrawal date (`withdrawBy`): run
  `analysis/anonymise.py` (links retests, removes all codes, applies withdrawals), then delete the
  code columns / Sheets and the raw exports, and analyse the anonymised `.jsonl` from then on.
  `participants.csv` (the OSF file) is disclosure-checked: age bands, rare categories merged, no
  codes, free text, timestamps or screen width.

# MVSS AUTOMOBILES — PHASE 11: WHATSAPP AUTOMATION REPAIR & DELIVERY REPORT

**Date:** 2026-12-13  
**Official Sender:** `+91 91771 77509` (`Phone Number ID: 1372086429332074`, `WABA ID: 1185500474138946`)  
**Disallowed Legacy Sender:** `+91 76748 19765` (Confirmed unused outbound everywhere)  
**Approved Test Recipient (Live Step 7):** `+91 8008092742`  
**Overall Phase 11 Status:** **CODE & PACKAGE READY / LOCAL TESTS PASS — LIVE SUBMISSION, WEBHOOK SECRET & LIVE DEVICE TEST BLOCKED (Awaiting Owner Deploy + Render Secret + Meta Template Approval)**

---

## 1. Executive Summary

All approved code repairs (**BUG-01 through BUG-10**), the new **`mvss_vehicle_photos_doc`** `DOCUMENT`-header utility template pipeline, granular 8-stage delivery status tracking, strict production webhook HMAC enforcement, Estimate concurrency locks, and the rebuilt frontend deployment bundle ([dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip)) are **implemented and verified in automated tests**.

Per Step 5 and Step 7 safety rules, **live Meta template submission, production webhook testing, and live handset delivery to `+91 8008092742` are cleanly `BLOCKED`** and held here because:
1. Local workspace `.env` intentionally does not store `META_WA_ACCESS_TOKEN` or `META_WA_APP_SECRET` (secrets reside privately in Render / Meta Business Manager).
2. Updated Phase 11 backend changes are not yet pushed/deployed to Render (`https://mvss-erp-backend.onrender.com`).
3. `META_WA_APP_SECRET` must be entered privately by the owner in Render Environment Variables.
4. `mvss_vehicle_photos_doc` must be submitted to Meta WABA `1185500474138946` and reach `APPROVED` before executing live expired-window delivery against `+91 8008092742`.

---

## 2. Files Changed

| File Path | Summary of Changes |
| :--- | :--- |
| [backend/services/feedbackReminderService.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/services/feedbackReminderService.js) | `BUG-01`: Set default delay to `THREE_DAYS_MS` (`3 * 24 * 60 * 60 * 1000` = 3 days); replaced `customAxios = null` default with `undefined` and passed `customAxios || undefined` to `sendTemplateMessage`. |
| [backend/services/whatsappService.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/services/whatsappService.js) | `BUG-01, BUG-02, BUG-03, BUG-04, BUG-08, BUG-10` + Unwired template telemetry: guarded `customAxios \|\| axios` across HTTP methods; strict production rejection in `verifyWebhookSignature` when `META_WA_APP_SECRET` is missing; tracked `hasCompletedLiveMetaSync` for pre-sync `CONFIG_FALLBACK`; fixed `templatesAudit.count`; updated stale WABA comment; persisted template `components` on `$set` retries; returned `mediaId` from `sendDocumentMessage`; added `mvss_vehicle_photos_doc` spec, `createVehiclePhotosDocTemplate`, `registerMissingTemplates` handler & `getPhotoTemplateStatus().docPhotoTemplate`; tagged 5 unwired templates with `triggerWired: false` / `triggerMode` without inventing triggers. |
| [backend/models/WhatsAppLog.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/models/WhatsAppLog.js) | `BUG-04`: Added optional `trackingStatus` enum matching granular delivery stages alongside existing `components` and `metadata`. |
| [backend/models/JobCard.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/models/JobCard.js) | Step 3C: Added `trackingStatus` (`PDF_GENERATED`, `MEDIA_UPLOADED`, `QUEUED`, `SUBMITTED`, `SENT`, `DELIVERED`, `READ`, `FAILED`), `mediaId`, and `statusTimeline` to `whatsappHistory` (and item `trackingStatus`). |
| [backend/routes/whatsapp.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/routes/whatsapp.js) | `BUG-04, BUG-05, BUG-06, BUG-08` + Step 2/3C: Added `POST /setup-vehicle-photos-doc-template`; guarded startup `syncMetaTemplates`; updated Estimate `whatsappHistory` webhook sync to `arrayFilters` (plus safe fallback) so all matching sub-entries update; added atomic `'sending'` lock + deterministic idempotency key on queued Estimate reply PDF release; updated `/logs/:id/retry` to block disabled templates, guard missing legacy components (`400`), and retry `document` & `image` logs; synced granular `trackingStatus` + `statusTimeline` on JobCard webhooks. |
| [backend/routes/jobcards.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/routes/jobcards.js) | `BUG-03, BUG-07` + Step 3: Added `mvss_vehicle_photos_doc` zero-reply PDF dispatch (upload via `uploadMediaToMeta` -> attach `DOCUMENT` header + 3 body params) when approved on Meta, preserving `mvss_vehicle_photos_available` reply-queue fallback; recorded `trackingStatus` + `statusTimeline`; awaited isolated deposit/final payment WhatsApp sends with `jobCardNo` fallback instead of `'N/A'` and deterministic keys. |
| [frontend/src/pages/JobCardDetails.jsx](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/frontend/src/pages/JobCardDetails.jsx) | `BUG-09` + Step 3: Supports `mvss_vehicle_photos_doc` direct send when approved while preserving queue UI fallback; displays granular `trackingStatus` code pills; extends delivery polling to 40 cycles + adds manual `Refresh Status` button. |
| [frontend/src/pages/Estimates.jsx](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/frontend/src/pages/Estimates.jsx) | `BUG-09`: Separates `SUBMITTED (AWAITING DELIVERY)` (`sent`/`accepted`) from confirmed `DELIVERED` / `READ` in estimate WhatsApp history UI. |
| [backend/tests/test_phase11_whatsapp_repairs.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/tests/test_phase11_whatsapp_repairs.js) | New self-contained mocked automated verification suite covering BUG-01–10, HMAC security, Estimate locks/arrayFilters, log retry, `mvss_vehicle_photos_doc`, granular tracking, and disabled automation protection. |
| [dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip) & `dist/` | Rebuilt frontend bundle & deployment archive synced with Phase 11 frontend edits (`4,012,646` bytes). |

---

## 3. BUG-01 Through BUG-10 Individual Repair & Verification Results

| Bug ID | Root Cause | Code Fix Verification | Live / Prod Status |
| :---: | :--- | :--- | :--- |
| **BUG-01** | `processPendingFeedbackReminders(customAxios = null)` forwarded explicit `null` to `sendTemplateMessage` (bypassing `= axios` default -> `Cannot read properties of null (reading 'post')`), and `delayMs` defaulted to 2 hours (`2 * 60 * 60 * 1000`). | **PASS** — Changed default delay to `THREE_DAYS_MS` (`259,200,000` ms / 3 days), changed arg default to `undefined`, guarded `customAxios \|\| axios` across `whatsappService.js` (`test_phase11_whatsapp_repairs.js` Test 2). | **NOT TESTED** (Awaiting backend deploy) |
| **BUG-02** | `verifyWebhookSignature` skipped verification when `META_WA_APP_SECRET` was missing even in production; secret was unset on Render. | **PASS** (Code & Mock HTTP) — Rejects unsigned and forged `POST /webhook` with `HTTP 401` in `NODE_ENV=production` or `WA_REQUIRE_WEBHOOK_SIGNATURE=true` (`test_phase11_whatsapp_repairs.js` Test 4A & 4B). | **PASS** (`META_WA_APP_SECRET` configured on Render `2026-12-13T13:18 IST`: unsigned & forged webhooks both returned `HTTP 401`; push Phase 11 code next for strict missing-secret fallback) |
| **BUG-03** | Job Card PDFs had no `DOCUMENT`-header template for expired 24h sessions, forcing reply-gating via `mvss_vehicle_photos_available`. | **PASS** (Code & Mock HTTP) — Implemented `mvss_vehicle_photos_doc` (`DOCUMENT` header, 3 body vars, footer `MVSS Automobiles`) + automatic dispatch when approved (`test_phase11_whatsapp_repairs.js` Test 1 & 5), with reply-queue fallback preserved (`test_vehicle_photo_pdf_workflow.js` Test 5). | **BLOCKED** (Requires Meta submission & `APPROVED` status on WABA `1185500474138946`) |
| **BUG-04** | `/logs/:id/retry` only invoked `sendTemplateMessage` (failing `document`/`image` logs), allowed disabled templates cleanly only down in service, and forwarded empty `components: []` on legacy logs lacking saved components. `sendTemplateMessage` only saved `components` on `$setOnInsert`. | **PASS** (Code & Mock HTTP) — Supported `document` & `image` retry via `sendDocumentMessage`/`sendImageMessage`, blocked disabled templates (`400`), rejected missing parameterized components (`400`, `missingComponents: true`), and updated `$set` in `sendTemplateMessage` (`test_phase11_whatsapp_repairs.js` Test 4C). | **NOT TESTED** (Awaiting backend deploy) |
| **BUG-05** | Queued Estimate PDF reply release in `routes/whatsapp.js` used `Date.now()` idempotency key and lacked an atomic `sending` lock. | **PASS** (Code & Mock HTTP) — Added atomic `Estimate.findOneAndUpdate` `pending_session` -> `sending` lock + deterministic `auto_doc_${est._id}_${estBatchKey}` (`test_phase11_whatsapp_repairs.js` Test 4B). | **NOT TESTED** (Awaiting backend deploy) |
| **BUG-06** | `Estimate.updateMany` positional `$` updated only the first `whatsappHistory` sub-entry sharing `messageId`, leaving `DOCUMENT_ESTIMATE_PDF` stuck at `sent`. | **PASS** (Code & Mock HTTP) — Switched to `arrayFilters: [{ 'elem.messageId': messageId }]` with multi-element save fallback (`test_phase11_whatsapp_repairs.js` Test 4B). | **NOT TESTED** (Awaiting backend deploy) |
| **BUG-07** | Advance/final deposit payments on Job Cards fired unawaited promises, passed `'N/A'` when no invoice existed yet, and fell back to `Date.now()`. | **PASS** (Code Inspection) — Awaited isolated `.catch()`, replaced `'N/A'` fallback with `jobCard.jobCardNo`, added deterministic SHA-256 fallback key. | **NOT TESTED** (Awaiting backend deploy) |
| **BUG-08** | `auditReport.templatesAudit.count` remained `0`; startup `syncMetaTemplates` lacked function guard; stale comment cited `WABA 2021254895254703`. | **PASS** — Set `count = metaTemplates.length`, guarded `typeof syncMetaTemplates === 'function'`, updated comment (`test_phase11_whatsapp_repairs.js` Test 1 & `test_vehicle_photo_pdf_workflow.js`). | **NOT TESTED** (Awaiting backend deploy) |
| **BUG-09** | `JobCardDetails.jsx` stopped polling silently after 24 iterations and didn't surface the 8 granular tracking stages; `Estimates.jsx` rendered `sent` without clearly separating Meta acceptance from handset delivery. | **PASS** (Code & Vite Build) — Extended polling to 40 cycles, added `Refresh Status` button, rendered `trackingStatus` badge + `mvss_vehicle_photos_doc` support, relabeled `sent` as `SUBMITTED (AWAITING DELIVERY)`. Frontend bundle rebuilt (`8.02s`). | **NOT TESTED** Live (Requires cPanel/Vercel/frontend upload from `dist.zip` / `frontend`) |
| **BUG-10** | `resolveTemplateSpec` checked `dynamicTemplateMap.size > 0` instead of whether live Meta sync actually ran, and returned `staticSpec?.status \|\| 'APPROVED'` instead of `'CONFIG_FALLBACK'`. | **PASS** — Tracked `hasCompletedLiveMetaSync`; pre-sync static fallback accurately returns `'CONFIG_FALLBACK'` (`test_whatsapp_service.js` passes unmodified; `test_template_approval_and_sync.js` continues returning `'NOT_REGISTERED'` after `syncMetaTemplates`). | **N/A** (Logic verified across unit suites) |
| **5 Unwired Templates** | `mvss_service_remainder`, `mvss_customer_followup`, `mvss_service_support`, `mvss_vehicle_photos`, `mvss_estimate_created` reported `readyForCustomerDispatch: true` despite having no active automated trigger. | **PASS** — Preserved specs, variable counts, and manual/history compatibility without inventing triggers; added explicit `triggerWired: false` / `triggerMode` metadata in `CANONICAL_TEMPLATES` & `automationsAudit` (`test_phase11_whatsapp_repairs.js` Test 1). | **N/A** |

---

## 4. Document-Header Template (`mvss_vehicle_photos_doc`) & Photo Delivery Statuses

- **Canonical Definition Added (`backend/services/whatsappService.js`):**
  - Name: `mvss_vehicle_photos_doc` | Category: `UTILITY` | Language: `en` | Header: `DOCUMENT` | Footer: `MVSS Automobiles` | Buttons: None
  - Body Parameters (`3`): `{{1}}` Customer Name, `{{2}}` Vehicle Number, `{{3}}` Job Card Number
  - Registration Helper & Endpoint: `createVehiclePhotosDocTemplate()` + `POST /api/whatsapp/setup-vehicle-photos-doc-template` (uploads PDF sample binary handle via Meta Resumable Upload API and prevents duplicate submission).
- **Live Meta Submission & Approval Status:** **`BLOCKED`** — Local environment lacks `META_WA_ACCESS_TOKEN`, and backend has not been deployed yet. Once deployed with valid credentials, trigger `POST /api/whatsapp/setup-vehicle-photos-doc-template` (or `sync-missing-templates`) as Admin and await Meta `APPROVED` webhook/poll before expired-24h live dispatch.
- **Granular Tracking Statuses (Step 3C):** Backend & UI track `PDF_GENERATED`, `MEDIA_UPLOADED`, `QUEUED`, `SUBMITTED`, `SENT`, `DELIVERED`, `READ`, and `FAILED` independently — API accept (`wamid`) stops at `SUBMITTED` (`accepted`) and transitions to `DELIVERED` / `READ` / `FAILED` strictly upon Meta webhook confirmation.

---

## 5. Automated Test Results (Executed After Final Code Edits)

| Test Suite / Command | Mode & Scope | Result | Notes |
| :--- | :--- | :---: | :--- |
| `node backend/tests/test_whatsapp_service.js` | Unit (Pure JS / `resolveTemplateSpec`, normalization, config) | **PASS** | Unmodified test file now passes (`BUG-10` resolved at line 75). |
| `node backend/tests/test_template_approval_and_sync.js` | Mocked Axios (`APPROVED`/`PENDING`/`REJECTED` isolation, `registerMissingTemplates`) | **PASS** | `5/5` test blocks passed (including `mvss_vehicle_photos_doc` submission handling). |
| `node backend/tests/test_vehicle_photo_pdf_workflow.js` | In-memory Express + Mocked Meta (`BypassSandbox: true` for `127.0.0.1` loopback bind) | **PASS** | `6/6` test blocks passed (1/2/3/4-photo PDF, preview, active & expired-queue delivery, webhook sync, Indian phone normalization, missing phone & sender guards). |
| `node backend/tests/test_estimate_stage1_delivery_fix.js` | In-memory `WhatsAppLog` + Mocked Axios | **PASS** | `5/5` test blocks passed. |
| `node backend/tests/test_phase11_whatsapp_repairs.js` | In-memory Express + Mocked Meta (`BypassSandbox: true` for loopback bind) | **PASS** | `5/5` test blocks passed (BUG-01–10, HMAC webhook 401/200, Estimate multi-entry & atomic lock, retry handler, `mvss_vehicle_photos_doc` PDF media header + granular statuses, 3 disabled automations). |
| `npm run build --prefix frontend` & `dist.zip` sync | Production Vite client build & archive | **PASS** | Built cleanly in `8.02s`; `dist.zip` updated (`4,012,646` bytes). |
| `npx --prefix frontend eslint frontend/src/pages/JobCardDetails.jsx frontend/src/pages/Estimates.jsx` | Frontend static lint check | **FAIL** (Pre-existing) | `34 errors, 3 warnings` from pre-existing unused legacy imports/variables; **0 errors** in Phase 11 edited lines. |
| `node backend/tests/test_estimate_whatsapp_logging.js` | Live MongoDB write dependency | **FAIL** (Offline Timeout) | Requires live `mongoose.connect` (`whatsapplogs.findOneAndUpdate()` buffered timeout); skipped mutating production Atlas. |
| `node backend/tests/test_photo_sharing_workflow_end_to_end.js` | Legacy mocked URL test (pre-PDF refactor) | **FAIL** at `TEST A` | Legacy mock returns non-image bytes for dummy `storage.mvssautomobiles.com` URL when PDF generator validates image headers. |
| `npm run verify` | Root / backend / frontend scripts | **NOT TESTED** (N/A) | No `verify` script defined in `package.json` or `backend/package.json` or `frontend/package.json`. |

---

## 6. Disabled Automation Protection (`PASS` in Code & Automated Tests)

Verified across `backend/services/whatsappService.js`, `backend/routes/jobcards.js`, `backend/routes/invoices.js`, `backend/routes/whatsapp.js` (`/logs/:id/retry` + `/automations`), and `test_phase11_whatsapp_repairs.js` Test 3:
1. `mvss_inspection_completed` — **DISABLED (`PASS`)**
2. `mvss_invoice_generated` — **DISABLED (`PASS`)**
3. `mvss_work_started` — **DISABLED (`PASS`)**

None were enabled or altered during repairs or testing, and `/logs/:id/retry` also refuses retrying any failed log belonging to these 3 templates.

---

## 7. Webhook Security & Render Configuration (`META_WA_APP_SECRET`)

- **Current Live Status (`https://mvss-erp-backend.onrender.com/api/whatsapp/webhook`):** **`PASS` (`META_WA_APP_SECRET` Active)** — Verified live at `2026-12-13T13:18 IST`: unsigned POST returned `HTTP 401 {"success":false,"error":"Invalid webhook signature"}` and forged `X-Hub-Signature-256: sha256=deadbeef...` returned `HTTP 401 {"success":false,"error":"Invalid webhook signature"}`. Still awaiting `git push origin main` so Render runs the Phase 11 strict fallback code, `mvss_vehicle_photos_doc`, BUG-01, BUG-04–10.
- **Required Owner Action (Step 5 — Never Guess or Commit Secret):**
  1. Open **Meta App Dashboard** -> select App **`MVSS Automobiles` (`1055103783590985`)** -> **App settings -> Basic** -> click **Show** next to **App Secret**.
  2. Open **Render Dashboard** -> select backend service (`mvss-erp-backend`) -> **Environment**.
  3. Add variable **`META_WA_APP_SECRET`** = `<your Meta App Secret>` (keep `META_WA_PHONE_NUMBER_ID=1372086429332074`, `META_WA_BUSINESS_ACCOUNT_ID=1185500474138946`, `WHATSAPP_BUSINESS_PHONE=919177177509`, `NODE_ENV=production`, and all `WA_ENABLE_*` disabled flags unset).
  4. Save & redeploy backend + upload rebuilt [dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip) to cPanel (and Vercel if applicable).
  5. Verify post-deploy: unsigned & forged `X-Hub-Signature-256: sha256=deadbeef` POSTs return **`HTTP 401`** while genuine Meta webhooks return **`HTTP 200 EVENT_RECEIVED`**.

---

## 8. Controlled Live Test Results (Step 7)

| Check | Status | Reason / Evidence |
| :--- | :---: | :--- |
| **Dedicated Test Job Card & PDF Preview (1 & multi-photo)** | **BLOCKED (Live)** / **PASS (Mock)** | Automated suite verified 1, 2, 3, and 4-photo PDFs + preview endpoints. Live test on production awaits backend & frontend deployment. |
| **Meta Media Upload (`uploadMediaToMeta`)** | **BLOCKED (Live)** / **PASS (Mock)** | Awaits deployed Phase 11 backend with production `META_WA_ACCESS_TOKEN`. |
| **Active 24h Window Single-PDF Live Delivery (`+91 8008092742`)** | **BLOCKED / NOT TESTED Live** | Held per safety rules until Phase 11 code is deployed and `META_WA_APP_SECRET` is configured. |
| **Expired 24h Window `mvss_vehicle_photos_doc` Submission, Meta Approval & Live Delivery (`+91 8008092742`)** | **BLOCKED / NOT TESTED Live** | Stopped per Step 7 requirement: *"Confirm the new document template is APPROVED ... If ... the template is not approved, stop the live test and report BLOCKED."* |
| **Recipient-Side Device PDF Open & Webhook Delivery Confirmation** | **NOT TESTED** | No live test message dispatched; awaiting post-deploy verification with `+91 8008092742`. |

---

## 9. Next Actions Required From Owner to Complete Live Step 7

1. **Review & Push Backend/Frontend Changes** (`8` modified files + `test_phase11_whatsapp_repairs.js`, keeping `.env` secrets private) and **Deploy Backend to Render** (`mvss-erp-backend`).
2. **Add `META_WA_APP_SECRET` in Render** (Section 7 above) and restart/redeploy.
3. **Upload Updated [dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip)** to cPanel (`public_html`) so frontend uses the Phase 11 modal & granular tracking UI.
4. **Submit `mvss_vehicle_photos_doc` for Meta Approval:** Once backend is live, Admin calls `POST /api/whatsapp/setup-vehicle-photos-doc-template` (or runs via ERP WhatsApp panel) and wait until `GET /api/whatsapp/photo-template-status?refresh=true` reports `docPhotoTemplate.status === "APPROVED"`.
5. **Notify me once `"deployed"` & approved** so we can immediately run the **live webhook signature test (`401` vs `200`)** and guide the live **1-photo & multi-photo PDF controlled test to `+91 8008092742`**, confirming `DELIVERED` + `READ` webhooks and recipient PDF inspection.

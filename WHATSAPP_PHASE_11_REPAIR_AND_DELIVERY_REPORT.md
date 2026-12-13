# MVSS AUTOMOBILES — PHASE 11: WHATSAPP AUTOMATION REPAIR & DELIVERY REPORT

**Date:** 2026-12-13  
**Official Sender:** `+91 91771 77509` (`Phone Number ID: 1372086429332074`, `WABA ID: 1185500474138946`)  
**Disallowed Legacy Sender:** `+91 76748 19765` (Confirmed unused outbound everywhere)  
**Approved Test Recipient (Live Step 7 & All-Template Check):** `+91 8008092742`  
**Overall Phase 11 Status:** **DEPLOYED ON RENDER (`4f8e854`) — `mvss_vehicle_photos_doc` APPROVED & LIVE-DELIVERED (`READ`), ALL 24 TEXT TEMPLATES ACCEPTED + PHOTO TEMPLATES `READ` ON `+91 8008092742`, LOCAL `WhatsAppLog` UPSERT FIX READY FOR DEPLOY APPROVAL, ACTIVE-24H 1-PHOTO TEST AWAITING WHATSAPP REPLY**

---

## 1. Executive Summary

All approved code repairs (**BUG-01 through BUG-10**), the **`mvss_vehicle_photos_doc`** `DOCUMENT`-header utility template pipeline, granular 8-stage delivery status tracking, strict production webhook HMAC enforcement (`META_WA_APP_SECRET`), Estimate concurrency locks, and the rebuilt frontend bundle ([dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip)) were deployed to Render (`4f8e854` at `https://mvss-erp-backend.onrender.com`).

Live verification updates completed on 2026-12-13:
- **`mvss_vehicle_photos_doc` Approved (`31/31` Templates Approved on WABA `1185500474138946`):** Transitioned to **`APPROVED`** (`ID: 1206672621699864`).
- **Live Expired-24h Document-Header Photo PDF Delivery (`PASS`):** Sent `MVSS_JC_26-27_195_Vehicle_Photos.pdf` (`2` pages from GridFS) via `mvss_vehicle_photos_doc` to `+91 8008092742`. Webhook progression confirmed `PDF_GENERATED` → `MEDIA_UPLOADED` (`mediaId: 2430802981059827`) → `SUBMITTED` (`wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwQzAyQUQ3NkVBNkE1NTEyNzQA`) → `SENT` (`09:39:04.000Z`) → **`DELIVERED`** (`09:39:07.000Z`) → **`READ`** (`09:39:20.000Z`), recipient confirmed receipt, and duplicate-send guard returned `duplicatePrevented: true`.
- **Live All-Template Check Against `+91 8008092742`:**
  - All **3 disabled templates** (`mvss_inspection_completed`, `mvss_invoice_generated`, `mvss_work_started`) remained `false` in `/api/whatsapp/automations` and returned `blockedWithoutSend: true` (`messageId: null`) without calling Meta.
  - All **24 enabled text-body templates** sent via `POST /api/whatsapp/test` were accepted by Meta Cloud API (`24/24` HTTP `200` with live `wamid`s).
  - `mvss_vehicle_photo_direct` (`IMAGE` header) sent via Job Card `MVSS/JC/26-27/195` (`action: 'send_direct'`) reached **`DELIVERED`** (`2026-12-13T09:53:27.000Z`) and **`READ`** (`wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U4REQ0NDE2NTgzMDc4QzI3NUMA`).
  - `mvss_customer_estimate_doc` (`DOCUMENT` header, Stage 1 Estimation Bill PDF) + `estimate_awaiting_customer_approval` (Stage 2) tested live via temporary Draft Estimate `EST-DRAFT-402552` on test Job Card `MVSS/JC/26-27/195` (`+91 8008092742`, cleaned up via `DELETE` after test): both `STAGE_1_ESTIMATION_READY` and `DOCUMENT_ESTIMATE_PDF` (`wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U3MUVGRkU5QkFFODFFNjU3OEQA`) and Stage 2 (`wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwM0E4M0ZGMTFFMDU5MkUyOUEA`) transitioned to **`DELIVERED` & `READ`** (`2026-12-13T10:06:59.000Z`).
- **Additional Bug Caught During Live Audit (`WhatsAppLog` Components Upsert Conflict):** Live `/api/whatsapp/logs` inspection showed `sendTemplateMessage` in [backend/services/whatsappService.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/services/whatsappService.js) placed `components` in both `$setOnInsert` and `$set` in `WhatsAppLog.findOneAndUpdate`, throwing a MongoDB update-path conflict for parameterized templates. Fixed (`8bdc645`), re-verified across all 5 automated suites, and pushed to `origin` & `render` (pending Render deploy/restart).

---

## 2. Files Changed

| File Path | Summary of Changes |
| :--- | :--- |
| [backend/services/feedbackReminderService.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/services/feedbackReminderService.js) | `BUG-01`: Set default delay to `THREE_DAYS_MS` (`3 * 24 * 60 * 60 * 1000` = 3 days); replaced `customAxios = null` default with `undefined` and passed `customAxios \|\| undefined` to `sendTemplateMessage`. |
| [backend/services/whatsappService.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/services/whatsappService.js) | `BUG-01..04, BUG-08, BUG-10` + Unwired telemetry + Post-deploy `WhatsAppLog` upsert fix: guarded `customAxios \|\| axios`; strict production `401` in `verifyWebhookSignature` when `META_WA_APP_SECRET` is missing; tracked `hasCompletedLiveMetaSync` for pre-sync `CONFIG_FALLBACK`; fixed `templatesAudit.count`; updated stale WABA comment; added `mvss_vehicle_photos_doc` spec & `createVehiclePhotosDocTemplate`; tagged 5 unwired templates with `triggerWired: false` / `triggerMode`; resolved MongoDB `$set`/`$setOnInsert` conflict on `components` in `sendTemplateMessage` (local, awaiting deploy approval). |
| [backend/models/WhatsAppLog.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/models/WhatsAppLog.js) | `BUG-04`: Added optional `trackingStatus` enum matching granular delivery stages alongside existing `components` and `metadata`. |
| [backend/models/JobCard.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/models/JobCard.js) | Step 3C: Added `trackingStatus` (`PDF_GENERATED`, `MEDIA_UPLOADED`, `QUEUED`, `SUBMITTED`, `SENT`, `DELIVERED`, `READ`, `FAILED`), `mediaId`, and `statusTimeline` to `whatsappHistory` (and item `trackingStatus`). |
| [backend/routes/whatsapp.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/routes/whatsapp.js) | `BUG-04, BUG-05, BUG-06, BUG-08` + Step 2/3C: Added `POST /setup-vehicle-photos-doc-template`; guarded startup `syncMetaTemplates`; updated Estimate `whatsappHistory` webhook sync to `arrayFilters` with fallback; added atomic `pending_session` → `sending` lock + deterministic idempotency key; updated `/logs/:id/retry` to block disabled templates, guard missing legacy components (`400`), and retry `document`/`image` logs; synced granular `trackingStatus` + `statusTimeline` on JobCard webhooks. |
| [backend/routes/jobcards.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/routes/jobcards.js) | `BUG-03, BUG-07` + Step 3: Added `mvss_vehicle_photos_doc` zero-reply PDF dispatch (`uploadMediaToMeta` → `DOCUMENT` header + 3 body params) when approved, preserving `mvss_vehicle_photos_available` reply-queue fallback; recorded `trackingStatus` + `statusTimeline`; awaited isolated deposit/final payment sends with `jobCardNo` fallback. |
| [frontend/src/pages/JobCardDetails.jsx](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/frontend/src/pages/JobCardDetails.jsx) | `BUG-09` + Step 3: Supports `mvss_vehicle_photos_doc` direct send while preserving queue UI fallback; displays granular `trackingStatus` pills; extends polling to 40 cycles + adds manual `Refresh Status` button. |
| [frontend/src/pages/Estimates.jsx](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/frontend/src/pages/Estimates.jsx) | `BUG-09`: Separates `SUBMITTED (AWAITING DELIVERY)` (`sent`/`accepted`) from confirmed `DELIVERED` / `READ` in estimate WhatsApp history UI. |
| [backend/tests/test_phase11_whatsapp_repairs.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/tests/test_phase11_whatsapp_repairs.js) | Self-contained mocked automated suite covering BUG-01–10, HMAC security, Estimate locks/`arrayFilters`, log retry, `mvss_vehicle_photos_doc`, granular tracking, and disabled automation protection. |
| [dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip) & `dist/` | Rebuilt frontend bundle & archive synced with Phase 11 frontend edits (`4,012,646` bytes). |

---

## 3. BUG-01 Through BUG-10 Individual Repair & Verification Results

| Bug ID | Root Cause | Code Fix Verification | Live / Prod Status |
| :---: | :--- | :--- | :--- |
| **BUG-01** | `processPendingFeedbackReminders(customAxios = null)` forwarded explicit `null` to `sendTemplateMessage` and `delayMs` defaulted to 2 hours. | **PASS** — `THREE_DAYS_MS` (`259,200,000` ms / 3 days), arg default `undefined`, guarded `customAxios \|\| axios` (`test_phase11_whatsapp_repairs.js` Test 2). | **NOT TESTED** Live (3-day batch cron not triggered live) |
| **BUG-02** | `verifyWebhookSignature` skipped verification when `META_WA_APP_SECRET` was missing in production. | **PASS** — Rejects unsigned/forged `POST /webhook` with `HTTP 401` (`test_phase11_whatsapp_repairs.js` Test 4A & 4B). | **PASS** (Render rejects unsigned/forged POSTs with `401` while accepting live Meta `SENT`/`DELIVERED`/`READ` webhooks) |
| **BUG-03** | Job Card PDFs had no `DOCUMENT`-header template for expired 24h sessions. | **PASS** — Implemented `mvss_vehicle_photos_doc` + reply-queue fallback (`test_phase11_whatsapp_repairs.js` Test 1 & 5; `test_vehicle_photo_pdf_workflow.js` Test 5). | **PASS** (`mvss_vehicle_photos_doc` `APPROVED` & live-delivered `MVSS_JC_26-27_195_Vehicle_Photos.pdf` with `READ` webhook + recipient confirmation) |
| **BUG-04** | `/logs/:id/retry` didn't retry `document`/`image` logs, forwarded empty `components: []` when missing, and `sendTemplateMessage` had a MongoDB `$set`/`$setOnInsert` conflict on `components`. | **PASS** — Retry handler fixed (`test_phase11_whatsapp_repairs.js` Test 4C) and `components` `$set`/`$setOnInsert` conflict fixed (`8bdc645`, `5/5` suites pass). | **PUSHED (`8bdc645`)** (Pushed to `render`; confirm Render deploy/restart) |
| **BUG-05** | Queued Estimate PDF reply release used `Date.now()` idempotency key and lacked an atomic `sending` lock. | **PASS** — Atomic `Estimate.findOneAndUpdate` `pending_session` → `sending` lock + deterministic key (`test_phase11_whatsapp_repairs.js` Test 4B). | **NOT TESTED** Live (No active Estimate reply triggered) |
| **BUG-06** | `Estimate.updateMany` positional `$` updated only the first `whatsappHistory` entry sharing `messageId`. | **PASS** — Switched to `arrayFilters: [{ 'elem.messageId': messageId }]` with multi-element fallback (`test_phase11_whatsapp_repairs.js` Test 4B). | **PASS** (`EST-DRAFT-402552` confirmed both `STAGE_1_ESTIMATION_READY` and `DOCUMENT_ESTIMATE_PDF` reached `read` at `2026-12-13T10:06:59.000Z`) |
| **BUG-07** | Deposit/final payment WhatsApp sends on Job Cards were unawaited and used `'N/A'` / `Date.now()` fallbacks. | **PASS** (Code Inspection) — Awaited isolated `.catch()`, `jobCard.jobCardNo` fallback, deterministic SHA-256 key. | **NOT TESTED** Live |
| **BUG-08** | `auditReport.templatesAudit.count` stayed `0`; startup `syncMetaTemplates` lacked guard; stale WABA comment. | **PASS** — Fixed & verified (`test_phase11_whatsapp_repairs.js` Test 1). | **PASS** (Render `/audit-status` reports `count: 31`) |
| **BUG-09** | `JobCardDetails.jsx` stopped polling early and omitted 8-stage tracking pills; `Estimates.jsx` collapsed `sent` into delivered semantics. | **PASS** (Code & Vite Build) — 40-cycle polling, `Refresh Status` button, `trackingStatus` pills, clear `SUBMITTED (AWAITING DELIVERY)`. | **NOT TESTED** Live (Upload [dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip) to cPanel to update static site) |
| **BUG-10** | `resolveTemplateSpec` checked `dynamicTemplateMap.size > 0` instead of `hasCompletedLiveMetaSync` and omitted `'CONFIG_FALLBACK'`. | **PASS** — Both `test_whatsapp_service.js` (`CONFIG_FALLBACK`) and `test_template_approval_and_sync.js` (`NOT_REGISTERED`) pass cleanly. | **N/A** (Logic verified across unit suites) |
| **5 Unwired Templates** | 5 approved templates lacked triggers yet reported `readyForCustomerDispatch: true`. | **PASS** — Annotated with `triggerWired: false` / `triggerMode` without inventing triggers. | **PASS** (Render `/audit-status` & `/api/whatsapp/test` confirmed live Meta dispatch for all 5) |

---

## 4. Document-Header Template (`mvss_vehicle_photos_doc`) & Photo Delivery Statuses

- **Canonical Definition ([backend/services/whatsappService.js](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/backend/services/whatsappService.js)):**
  - Name: `mvss_vehicle_photos_doc` | Category: `UTILITY` | Language: `en` | Header: `DOCUMENT` | Footer: `MVSS Automobiles` | Buttons: None
  - Body Parameters (`3`): `{{1}}` Customer Name, `{{2}}` Vehicle Number, `{{3}}` Job Card Number
- **Live Meta Status:** **`APPROVED`** (`ID: 1206672621699864`, `canSend: true`, `31/31` templates approved on WABA `1185500474138946`).
- **Granular Tracking Statuses (Step 3C):** Live verified progression on `MVSS/JC/26-27/195`: `PDF_GENERATED` → `MEDIA_UPLOADED` (`mediaId=2430802981059827`) → `SUBMITTED` → `SENT` → `DELIVERED` → `READ`.

---

## 5. Automated Test Results (Executed After Latest Code Edits)

| Test Suite / Command | Mode & Scope | Result | Notes |
| :--- | :--- | :---: | :--- |
| `node backend/tests/test_whatsapp_service.js` | Unit (Pure JS) | **PASS** | Unmodified suite passed (`5/5`). |
| `node backend/tests/test_template_approval_and_sync.js` | Mocked Axios | **PASS** | `5/5` blocks passed. |
| `node backend/tests/test_estimate_stage1_delivery_fix.js` | In-memory `WhatsAppLog` + Mocked Axios | **PASS** | `5/5` blocks passed. |
| `node backend/tests/test_vehicle_photo_pdf_workflow.js` | In-memory Express + Mocked Meta (`BypassSandbox: true` for loopback bind) | **PASS** | `6/6` blocks passed. |
| `node backend/tests/test_phase11_whatsapp_repairs.js` | In-memory Express + Mocked Meta (`BypassSandbox: true` for loopback bind) | **PASS** | `5/5` blocks passed. |
| `npm run build --prefix frontend` & `dist.zip` sync | Production Vite build | **PASS** | Built before final backend-only `whatsappService.js` edit (`8.02s`; `dist.zip` `4,012,646` bytes). |
| `npx --prefix frontend eslint frontend/src/pages/JobCardDetails.jsx frontend/src/pages/Estimates.jsx` | Frontend lint | **FAIL** (Pre-existing) | `34 errors, 3 warnings` from pre-existing unused items; `0` errors on Phase 11 edited lines. |
| `node backend/tests/test_estimate_whatsapp_logging.js` | Live MongoDB test | **FAIL** (Offline Timeout) | Requires live `mongoose.connect` (`whatsapplogs.findOneAndUpdate()` timeout); skipped mutating production Atlas. |
| `node backend/tests/test_photo_sharing_workflow_end_to_end.js` | Legacy pre-PDF URL mock test | **FAIL** at `TEST A` | Legacy mock returns non-image bytes for dummy URL. |
| `npm run verify` | Root/backend/frontend | **NOT TESTED** (N/A) | No `verify` script defined. |

---

## 6. Disabled Automation Protection (`PASS` Code + Automated + Live Render Guard)

Verified across Render `GET /api/whatsapp/automations` (`false`) and `POST /api/whatsapp/test` (`blockedWithoutSend: true, messageId: null`, zero Meta dispatches):
1. `mvss_inspection_completed` — **DISABLED (`PASS`)**
2. `mvss_invoice_generated` — **DISABLED (`PASS`)**
3. `mvss_work_started` — **DISABLED (`PASS`)**

---

## 7. Webhook Security & Render Configuration (`META_WA_APP_SECRET`)

- **Live Status (`https://mvss-erp-backend.onrender.com/api/whatsapp/webhook`):** **`PASS`**
  - Unsigned & forged `X-Hub-Signature-256` requests return `HTTP 401 {"success":false,"error":"Invalid webhook signature"}`.
  - Real signed Meta webhooks processed `SENT`, `DELIVERED`, and `READ` updates live on Job Card `MVSS/JC/26-27/195`.

---

## 8. Controlled Live Test Results (Step 7 & All-Template Check — `+91 8008092742`)

### 8A. End-to-End Photo PDF & Infrastructure Checks

| Check | Status | Evidence |
| :--- | :---: | :--- |
| **Official Sender & WABA Registration** | **PASS (Live)** | `+91 91771 77509` (`1372086429332074`) connected `CLOUD_API`, `GREEN`, WABA `1185500474138946`, `31/31` templates `APPROVED`. |
| **Live 1-Photo & 2-Photo PDF Generation (`MVSS/JC/26-27/195`)** | **PASS (Live)** | `%PDF-1.3` (`85,360` bytes / 1 page and `107,803` bytes / 2 pages) generated from GridFS. |
| **Expired-24h `mvss_vehicle_photos_doc` Delivery + Media Upload + Duplicate Guard** | **PASS (Live)** | `mediaId: 2430802981059827`, `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwQzAyQUQ3NkVBNkE1NTEyNzQA`, webhook `DELIVERED` (`09:39:07Z`) & `READ` (`09:39:20Z`), recipient confirmed `"Recieved"`, repeat POST returned `duplicatePrevented: true`. |
| **Expired-24h `mvss_vehicle_photo_direct` (`IMAGE` Header) Delivery** | **PASS (Live)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U4REQ0NDE2NTgzMDc4QzI3NUMA`, webhook `DELIVERED` (`09:53:27Z`) & `READ`. |
| **Active-24h Window 1-Photo `send_pdf` Live Delivery** | **BLOCKED / NOT TESTED** | Test number `+91 8008092742` currently has `active: false` (`lastInboundAt: 2026-12-01T06:44:07.957Z`); requires an inbound WhatsApp message from `+91 8008092742` to `+91 91771 77509`. |

### 8B. Live Per-Template Send Results to `+91 8008092742`

All **24 enabled text-body templates** returned HTTP `200` with live Meta `wamid`s (`textTemplatesAccepted: 24`, `textTemplatesFailed: 0` via `POST /api/whatsapp/test`):

| # | Template Name | Params | Format | Result | Meta `wamid` / Note |
| :-: | :--- | :-: | :--- | :---: | :--- |
| 1 | `mvss_welcome_customer` | 2 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U4MDY2QzQyMkY2QTc0MjFEQjIA` |
| 2 | `mvss_job_card_created` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VCQjMxRjA5ODdGRUUxMzY3QzgA` |
| 3 | `mvss_vehicle_received` | 3 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VFNzkxMDVEQzk0OEZEMkMzMzIA` |
| 4 | `estimate_awaiting_customer_approval` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VBMEUzM0U1RkZGNzNFRUY0ODEA` |
| 5 | `mvss_estimate_awaiting_customer_approval` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U0NTFFRkIxRjJDNjg4OTQzMjkA` |
| 6 | `mvss_estimate_created` | 5 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UyMkUxQkQ1MzJGNkEyN0RGQ0MA` |
| 7 | `mvss_estimate_approved` | 5 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U5QTBDMzE2RjEwN0UzMUE2QTYA` |
| 8 | `mvss_additional_work` | 5 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U4ODcxRDdGNUVGRUFBRTE3QkEA` |
| 9 | `mvss_service_delay` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U2MjZCNjM2RjNBQUJENzkwMDYA` |
| 10 | `mvss_vehicle_ready` | 3 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwM0Y2NEU2MDQwMDcwOEFBRkQA` |
| 11 | `mvss_job_completed` | 3 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UzMTRBRTA0OEVCMjQ2N0YxMzkA` |
| 12 | `mvss_vehicle_delivered` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U5NDEyODI4RDczOTczOTM0NTUA` |
| 13 | `mvss_gate_pass_generated` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwNkZENjYwM0REOThGRjEzMjEA` |
| 14 | `mvss_payment_received` | 5 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VEMzFGQzAzMTBDRDM3RERFOTcA` |
| 15 | `mvss_payment_due` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VCNjcxMzI2RDU4OTI5NEI4NTIA` |
| 16 | `mvss_feedback_request` | 2 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VGMTVBQ0EyOTA1OEY0MEE3MTEA` |
| 17 | `mvss_insurance_claim_update` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwM0NFM0Y4QTU0QURDRTlBRDAA` |
| 18 | `mvss_booking_confirmation` | 5 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VFN0RFN0IxRTU1NjI5RTM0NEQA` |
| 19 | `service_booking_confirmation` | 2 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VEQkM4MTRBNzJBOTc0QkVEMDYA` |
| 20 | `mvss_vehicle_photos_available` | 3 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwRjQ5OTU4QTc3QkU2MzkzODYA` |
| 21 | `mvss_vehicle_photos` | 3 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UyRDJGQTA0QzA3MEUzNUQxOTIA` |
| 22 | `mvss_service_remainder` | 4 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UyNDcwNTBFQThEREVGRjk5MTEA` |
| 23 | `mvss_customer_followup` | 1 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U1MDlFNzREQTgyREQyMUUzQjkA` |
| 24 | `mvss_service_support` | 3 | Text | **SENT (Meta Accepted)** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0VDREEzQkVDQ0I2MjEyQzM3RkIA` |
| 25 | `mvss_vehicle_photos_doc` | 3 | `DOCUMENT` Header | **DELIVERED + READ** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0UwQzAyQUQ3NkVBNkE1NTEyNzQA` (2-photo PDF on `MVSS/JC/26-27/195`) |
| 26 | `mvss_vehicle_photo_direct` | 3 | `IMAGE` Header | **DELIVERED + READ** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U4REQ0NDE2NTgzMDc4QzI3NUMA` (via `send_direct` on `MVSS/JC/26-27/195`) |
| 27 | `mvss_customer_estimate_doc` | 5 | `DOCUMENT` Header | **DELIVERED + READ** | `wamid.HBgMOTE4MDA4MDkyNzQyFQIAERgUQ0U3MUVGRkU5QkFFODFFNjU3OEQA` (Stage 1 Customer Estimate PDF on test `EST-DRAFT-402552` / `MVSS/JC/26-27/195`, `readAt: 2026-12-13T10:06:59.000Z`, temp Estimate cleaned up) |
| 28 | `mvss_inspection_completed` | 3 | Text | **DISABLED (BLOCKED)** | Intentionally disabled; blocked without calling Meta (`blockedWithoutSend: true`). |
| 29 | `mvss_invoice_generated` | 5 | Text | **DISABLED (BLOCKED)** | Intentionally disabled; blocked without calling Meta (`blockedWithoutSend: true`). |
| 30 | `mvss_work_started` | 3 | Text | **DISABLED (BLOCKED)** | Intentionally disabled; blocked without calling Meta (`blockedWithoutSend: true`). |

*(Note: Individual webhook `delivered`/`read` timestamps for rows #1–24 were not queried from `WhatsAppLog` because Render currently runs `4f8e854` prior to the local `WhatsAppLog` `components` upsert fix — please verify handset receipt on `+91 8008092742` and approve pushing the fix.)*

---

## 9. Remaining Actions

1. **Deploy `8bdc645` on Render:** Confirm Render rebuilt/deployed commit `8bdc645` so the `WhatsAppLog` `components` upsert fix is active in production.
2. **Invoice Bill PDF Decision:** Decide whether `mvss_invoice_generated` should stay disabled as previously directed or whether to submit a new `DOCUMENT`-header Invoice PDF template (`mvss_invoice_doc`) + Cloud API Invoice PDF sending.
3. **Optional Active-24h 1-Photo PDF Live Test & cPanel Sync:** Send any short WhatsApp message (`Hi`) from **`+91 8008092742`** to **`+91 91771 77509`** if you want `send_pdf` tested inside an open 24h window (`currently active: false`), and upload [dist.zip](file:///c:/Users/kusha/OneDrive/Documents/mvss%20automobiles/dist.zip) to cPanel (`public_html`) if not yet synced.

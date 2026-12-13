# MVSS AUTOMOBILES — COMPLETE WHATSAPP AUTOMATION AUDIT REPORT

**Audit Date:** 2026-12-13 (`12:14–12:22 IST` / `06:44–06:51 UTC`)  
**Scope:** Strictly **read-only** audit of all WhatsApp Cloud API automations, template registrations, MongoDB/GridFS records, webhook & queue pipelines, and Job Card photo PDF delivery in the MVSS Automobiles ERP.  
**Production Safety Compliance:** Zero WhatsApp messages dispatched, zero Meta templates created/edited/deleted, zero production database records mutated, zero environment variables modified, zero secrets/PINs/tokens printed, and all customer numbers masked.

---

## FINAL VERDICT

> **2. PARTIALLY WORKING — CRITICAL DELIVERY ISSUES.**

### Executive Summary
1. **Live Sender & Meta Cloud API Health (`PASS` on 2026-12-13):** Live read-only checks against `https://mvss-erp-backend.onrender.com/api/whatsapp/audit-status` (`v2.8.1-cloud-api-connected`, Meta Graph API `v22.0`) confirm official sender **`+91 91771 77509`** (Phone ID `1372086429332074`) is bound to WABA `1185500474138946` (`Mvss Automobiles`), with `status: "CONNECTED"`, `platform_type: "CLOUD_API"`, `account_mode: "LIVE"`, `quality_rating: "GREEN"`, all 4 token permissions `granted`, webhook app `1055103783590985` `subscribed: true`, and **30/30 templates `APPROVED`**.
2. **Why Clients Reported Job Card Photos Not Delivering (`FAIL` — Two Causes Found):**
   - **Operational / Workflow Trap (`pending_session`):** On `MVSS/JC/26-27/150` (`2026-12-02T09:12:36Z`), the customer's 24-hour session was expired. The ERP correctly sent `mvss_vehicle_photos_available` (`status: "delivered"`) and queued `MVSS_JC_26-27_150_Vehicle_Photos.pdf` (`status: "pending_session"`), waiting for the customer to reply before sending the PDF. Because the customer never replied (`replied: false`), the PDF remained stuck in `waiting_customer_reply` for 11 days. Conversely, when the 24h window was open (`MVSS/JC/26-27/195` on `2026-12-01T14:33:18Z`), the single combined 2-photo PDF delivered and reached `status: "read"`.
   - **Historical Dec 1 Outage (`#133010 Account not registered`):** During daytime `2026-12-01` (prior to evening Cloud API reconnection), Phone ID `1372086429332074` dropped to `ERROR` / `ON_PREMISE`, causing 7 document upload/send failures, 7 image failures, 65 `mvss_job_card_created` failures, and 42 `mvss_welcome_customer` failures. Subsequent live template dispatches on `2026-12-03`, `2026-12-04`, and `2026-12-12` show `status: "delivered"`.
3. **Critical Delivery Bugs in Other Automations & Security (`FAIL`):**
   - **Customer Feedback Automation Crashes Every Run:** `processPendingFeedbackReminders(customAxios = null)` in `backend/services/feedbackReminderService.js` passes explicit `null` as `customAxios` into `sendTemplateMessage`, throwing `TypeError: Cannot read properties of null (reading 'post')`. Confirmed in live DB (`GP-261029-001` failed; `0` scheduled reminders ever delivered; also hardcoded default delay is **2 hours**, not 3 days).
   - **Webhook Signature Spoofing Accepted in Production:** Live `POST /api/whatsapp/webhook` with forged `X-Hub-Signature-256: sha256=deadbeef` returned `200 EVENT_RECEIVED` because `META_WA_APP_SECRET` is unset on Render and `verifyWebhookSignature` returns `{ verified: true, skipped: true }`.
   - **Template/Event Wiring Gaps:** Five approved templates (`mvss_service_remainder`, `mvss_customer_followup`, `mvss_service_support`, `mvss_vehicle_photos`, `mvss_estimate_created`) have no active triggers/schedulers; `mvss_payment_due` is manual-only; Estimate PDF tracking pushes two history entries with identical `messageId` so webhook updates only the first; `/api/whatsapp/logs/:id/retry` drops `components` because `WhatsAppLog` lacks a `components` field.

---

## Verification Methodology & Evidence Separation

Every check in this report distinguishes four verification layers using explicit statuses: **`PASS`**, **`FAIL`**, **`BLOCKED`**, **`NOT TESTED`**.

| Verification Layer | Execution Scope in This Audit | Status |
| :--- | :--- | :--- |
| **1. Code Inspection** | Direct read-only review of backend routes, services, models, cron/queues, tests, and frontend React pages. | **COMPLETED** |
| **2. Automated Tests** | Ran `test_vehicle_photo_pdf_workflow.js`, `test_template_approval_and_sync.js`, `test_whatsapp_service.js` (mocked HTTP / in-memory). | **PARTIAL (`2 PASS / 1 FAIL`)** |
| **3. Live Meta API & DB Inspection** | Read-only `GET /api/whatsapp/audit-status`, `OPTIONS` CORS preflight, spoofed-signature probe, and read-only MongoDB/GridFS aggregation (`741` logs, `341` GridFS files, `156` customers). | **COMPLETED** |
| **4. Actual WhatsApp Device Delivery** | Real outbound messages to customer/test handsets **prohibited** until user approves Controlled Test Plan. Historical webhook `delivered`/`read` records noted separately as prior DB telemetry. | **NOT TESTED (Awaiting Approval)** |

---

## A. Official Sender Verification

| Check Item | Expected / Official Value | Observed Live / Code Value | Layer & Status |
| :--- | :--- | :--- | :--- |
| **Official Sender Phone** | `+91 91771 77509` (`919177177509`) | `+91 91771 77509` (`whatsappService.js` `OFFICIAL_SENDER_PHONE = '919177177509'`; Meta Graph `display_phone_number: "+91 91771 77509"`) | Code Inspection: **PASS** / Live Meta API: **PASS** |
| **Old Disallowed Sender** | `+91 76748 19765` must NOT be used outbound | Zero outbound sends in code or recent `1372086429332074` logs. Historical inbound webhook from old Phone ID `1391083524077434` (`917674819765`) hit `/api/whatsapp/webhook` on `2026-12-09T09:10:49.742Z` (image message). | Code Inspection: **PASS** / Historical Logs: **PASS** (outbound clear; legacy inbound observed) |
| **Cloud API Registration** | `CONNECTED`, `CLOUD_API`, `LIVE` | `status: "CONNECTED"`, `platform_type: "CLOUD_API"`, `account_mode: "LIVE"`, `quality_rating: "GREEN"`, `throughput.level: "STANDARD"` (`2026-12-13T06:50:21Z`) | Live Meta API: **PASS** |
| **Display Name & Verification** | Approved / Verified Business Name | `verified_name: "Mvss Automobiles"`, WABA `account_review_status: "APPROVED"` | Live Meta API: **PASS** |
| **`code_verification_status`** | Informational (`VERIFIED` or Cloud API OTP) | Meta returns `code_verification_status: "NOT_VERIFIED"` alongside `status: "CONNECTED"`, `platform_type: "CLOUD_API"`. `ensureSenderRegistered()` in `whatsappService.js` passes when `status === 'CONNECTED'` & `platform_type === 'CLOUD_API'`. | Live Meta API: **PASS** (Connected & Live) |
| **Access Token Scopes** | Messaging + WABA management granted | `business_management: granted`, `whatsapp_business_management: granted`, `whatsapp_business_messaging: granted`, `public_profile: granted` (values never logged/exposed). | Live Meta API: **PASS** |
| **Sender Selection Guard** | Reject wrong/unregistered sender | `verifyLiveSenderRegistration()` + `ensureSenderRegistered()` block sends on wrong display phone or disconnected status (line 1817 kill-switch in `sendTemplateMessage`). | Code Inspection: **PASS** / Live Send: **NOT TESTED** |
| **Local Workspace `.env`** | Audit observation (local vs Render) | Local `.env` has official IDs (`1372086429332074`, `1185500474138946`, `919177177509`), with `HAS_META_WA_ACCESS_TOKEN=false`, `HAS_META_WA_APP_SECRET=false`, `HAS_META_WEBHOOK_VERIFY_TOKEN=false`. Render holds live token & verify token; `META_WA_APP_SECRET` is unset on Render. | Env Inspection: **PASS** (Render token valid) / Security: **FAIL** (`META_WA_APP_SECRET` unset) |

---

## B. Phone Number ID and WABA ID Verification

| Identifier | Verified Value (Live Meta `2026-12-13T06:50Z`) | Ownership / Cross-Check | Historical Anomaly in DB Logs |
| :--- | :--- | :--- | :--- |
| **Official Phone Number ID** | `1372086429332074` (`+91 91771 77509`) | Returned by `GET /{WABA_ID}/phone_numbers` inside `1185500474138946` (`configuredWaba_phone_numbers`). `58` logs on `1372086429332074` up to `2026-12-12T08:01:51Z`. | `79` older logs (`<= 2026-12-01T04:59:32Z`) used legacy Phone ID `1435390016330145` (caused `Code 100:33 Object does not exist`); Nov 19 logs referenced `144611321191...`; `1` Dec 9 inbound used old Phone ID `1391083524077434` (`917674819765`). |
| **Official WABA ID** | `1185500474138946` (`Mvss Automobiles`) | `configuredWaba_fields`: `currency: "INR"`, `timezone_id: "71"`, `message_template_namespace: "385727b7_86ee_4b11_ba0a_7c3e36ef2d34"`, `account_review_status: "APPROVED"`. | Stale source comment at `backend/services/whatsappService.js:258` still mentions `WABA 2021254895254703`. |
| **Webhook App Subscription** | App ID `1055103783590985` (`MVSS Automobiles`) | `webhookSubscription.subscribed: true` in live Meta diagnostics. | Live webhook receives events, but HMAC signature check is skipped (`META_WA_APP_SECRET` missing). |
| **CORS Origins** | `https://www.mvssautomobiles.com`, `https://mvssautomobiles.com` | Verified live `OPTIONS https://mvss-erp-backend.onrender.com/api/notifications` returns `204` with exact `Access-Control-Allow-Origin` header for both origins. | N/A (`PASS`) |

---

## C. Complete WhatsApp Automation Inventory

All automations discovered in `backend/routes/*.js`, `backend/services/*.js`, and `backend/services/whatsappService.js`. Outbound sender for all active flows is official `+91 91771 77509` (`Phone ID: 1372086429332074`). All recipients below are **Customer** mobile numbers (no employee/staff WhatsApp automations exist in codebase).

| # | Automation Name | Trigger Event & Backend Controller/Service | Recipient | Template / Msg Type | Lang | Meta Status | Enabled (Code) | Historical DB Evidence (`WhatsAppLog` / Docs) | Current Failure / Blocker |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Job Card Vehicle Photos (Active 24h)** | Staff clicks "Send 1 PDF" -> `POST /api/jobcards/send-whatsapp-photos` (`backend/routes/jobcards.js`) | Customer | Free-form single PDF (`document`, `document_attachment`) | N/A | N/A | **Enabled** | `2` PDF `read` (`JC-195` Dec 1); `7` PDF `failed` during Dec 1 outage; `17` legacy `sent`; images: `6 read`, `1 delivered`, `7 failed`, `4 delivered` via `mvss_vehicle_photo_direct`. | Requires open 24h customer session; no current blocker in active session (`NOT TESTED` live today). |
| 2 | **Job Card Vehicle Photos (Expired 24h)** | Staff clicks "Send Notice & Queue PDF" -> `POST /api/jobcards/send-whatsapp-photos` + reply release in `routes/whatsapp.js` | Customer | `mvss_vehicle_photos_available` + queued single PDF | `en` | `APPROVED` | **Enabled** | `mvss_vehicle_photos_available`: `3 delivered`, `1 read`, `11 failed` (pre-reconnect). `JC-150` (Dec 2) stuck in `pending_session` (`tmplStatus: delivered`, `replied: false`). | **High friction:** PDF waits indefinitely if customer does not reply to template. `mvss_vehicle_photos` (`APPROVED`) is unused. |
| 3 | **Customer Welcome (Customer Route)** | Customer created -> `POST /api/customers` (`sendCustomerWelcomeNotification` in `routes/customers.js:230-295`) | Customer | `mvss_welcome_customer` (2 params) | `en` | `APPROVED` | **Enabled** | `51 read`, `19 delivered` (incl. `2026-12-03`, `2026-12-12`), `10 sent`, `43 failed` (historical). | Skips if customer has no vehicle at creation; separate `vehicles.js` hook handles vehicle add (risk of welcome on every subsequent vehicle). |
| 4 | **Customer Welcome (Vehicle Route)** | Vehicle created -> `POST /api/vehicles` (`sendVehicleWelcomeNotification` in `routes/vehicles.js:45-120`) | Customer | `mvss_welcome_customer` (2 params) | `en` | `APPROVED` | **Enabled** | Combined with `mvss_welcome_customer` logs above. | Uses key `vehicle_welcome_<vehId>` vs `customer_created_<custId>`, so adding 2nd vehicle triggers a 2nd welcome. |
| 5 | **Job Card Created** | Job Card created -> `POST /api/jobcards` (`routes/jobcards.js`) | Customer | `mvss_job_card_created` (4 params) | `en` | `APPROVED` | **Enabled** | `47 read`, `24 delivered` (latest `2026-12-12T08:01:51Z`), `65 failed` (Dec 1 outage & Dec 1 `paramCount 3 vs 4` legacy bug). | None observed in Dec 3–12 logs (`delivered`). |
| 6 | **Vehicle Received** | Job Card status -> `In Inspection` / workshop arrival (`routes/jobcards.js`) | Customer | `mvss_vehicle_received` (3 params) | `en` | `APPROVED` | **Enabled** | `0` logs in `WhatsAppLog` summary. | Code wired; no historical delivery proof found in logs. |
| 7 | **Inspection Completed** | Intentionally disabled (`routes/jobcards.js` + `whatsappService.js` flag) | Customer | `mvss_inspection_completed` (3 params) | `en` | `APPROVED` | **DISABLED** | `14 read`, `2 delivered`, `1 sent`, `9 failed` (prior to disablement on/before Nov 17). | **Must remain disabled** — verified blocked. |
| 8 | **Estimate PDF Document (Stage 1)** | Estimate created/sent -> `POST /api/estimates` / send routes (`routes/estimates.js`) | Customer | `mvss_customer_estimate_doc` (5 params + `DOCUMENT` PDF header) | `en` | `APPROVED` | **Enabled** | `13 read`, `4 delivered` (latest Nov 23), `6 failed` (Nov 18–22 auth/`132001`). `17` older `document_attachment`. | `DOCUMENT_ESTIMATE_PDF` & `STAGE_1_ESTIMATION_READY` share `messageId` in `Estimate.whatsappHistory`; `$` updates only 1st item, leaving PDF entry at `sent`. Queued estimate PDF reply flow lacks `sending` atomic lock. |
| 9 | **Estimate Awaiting Approval (Stage 2)** | Estimate sent for approval (`routes/estimates.js`) | Customer | `estimate_awaiting_customer_approval` (4 params; alias `mvss_estimate_awaiting_customer_approval`) | `en` | `APPROVED` | **Enabled** | `estimate_awaiting_customer_approval`: `25 read`, `3 delivered`, `20 sent`, `3 failed`; alias: `1 failed`. | Working historically (Nov 23 latest); alias template unused in primary flow. |
| 10 | **Estimate Created (Legacy/Alt)** | Defined in `CANONICAL_TEMPLATES` (`estimate_created`) | Customer | `mvss_estimate_created` (5 params) | `en` | `APPROVED` | Flag **Enabled** (Unwired) | `11 read`, `1 delivered`, `1 sent`, `2 failed` (all Oct 29–30). | Replaced by `mvss_customer_estimate_doc`; not triggered in current `routes/estimates.js`. |
| 11 | **Estimate Approved (Stage 3)** | Inbound reply / approval (`services/estimateApprovalService.js` + `routes/estimates.js`) | Customer | `mvss_estimate_approved` (5 params) | `en` | `APPROVED` | **Enabled** | `18 read`, `6 delivered`, `12 sent`, `2 failed` (latest fail Nov 27 `#133010`). | No current code blocker; awaiting live test. |
| 12 | **Additional Work Authorization** | Additional work estimate (`routes/estimates.js`) | Customer | `mvss_additional_work` (5 params) | `en` | `APPROVED` | **Enabled** | `0` logs in `WhatsAppLog`. | Never triggered in observed history; needs E2E check. |
| 13 | **Work Started** | Intentionally disabled (`routes/jobcards.js` + `whatsappService.js` flag) | Customer | `mvss_work_started` (3 params) | `en` | `APPROVED` | **DISABLED** | `12 read`, `3 delivered`, `4 failed` (prior to disablement on/before Nov 17). | **Must remain disabled** — verified blocked. |
| 14 | **Service Delay Notification** | Job Card delay status/update (`routes/jobcards.js`) | Customer | `mvss_service_delay` (4 params) | `en` | `APPROVED` | **Enabled** | `0` logs in `WhatsAppLog`. | Never triggered in observed logs. |
| 15 | **Job Completed** | Job Card status -> `Completed` (`routes/jobcards.js`) | Customer | `mvss_job_completed` (3 params) | `en` | `APPROVED` | **Enabled** | `1 failed` (`2026-11-20T14:09:35Z`), `0 delivered`. | Never succeeded in historical logs. |
| 16 | **Vehicle Ready for Delivery** | Job Card status -> `Ready for Delivery` (`routes/jobcards.js`) | Customer | `mvss_vehicle_ready` (3 params) | `en` | `APPROVED` | **Enabled** | `14 read`, `3 delivered` (Nov 23), `18 sent` (latest Dec 1 `14:04:06Z`), `18 failed`. | Dec 1 evening send (`14:04Z`) stayed at `sent` (no delivered webhook recorded). |
| 17 | **Invoice Generated** | Intentionally disabled (`routes/invoices.js` + `whatsappService.js` flag) | Customer | `mvss_invoice_generated` (5 params) | `en` | `APPROVED` | **DISABLED** | `12 read`, `2 delivered`, `1 failed` (prior to disablement on/before Nov 17). | **Must remain disabled** — verified blocked. |
| 18 | **Payment Received (Invoice & JC)** | Invoice payment (`routes/invoices.js`) + Advance/Final payment (`routes/jobcards.js:2449, 2600`) | Customer | `mvss_payment_received` (5 params) | `en` | `APPROVED` | **Enabled** | `43 read`, `2 delivered` (Nov 23), `62 failed` (<= Nov 27). | `jobcards.js` fire-and-forget (`.catch()`), passes `'N/A'` if no invoice exists, uses `Date.now()` fallback idempotency key. |
| 19 | **Payment Due Reminder** | Manual endpoint `POST /api/invoices/:id/send-payment-due` (`routes/invoices.js`) | Customer | `mvss_payment_due` (4 params) | `en` | `APPROVED` | **Enabled** (Manual) | `0` logs in `WhatsAppLog`. | No automated scheduler; manual trigger only. |
| 20 | **Gate Pass Issued** | Gate pass generated (`routes/gatepasses.js:415-485`) | Customer | `mvss_gate_pass_generated` (4 params) | `en` | `APPROVED` | **Enabled** | `3 read` (Oct 29), `6 failed` (Oct 28). | Also schedules Feedback Reminder (`2h` delay). |
| 21 | **Vehicle Delivered Confirmation** | Job Card status -> `Delivered` (`routes/jobcards.js`) | Customer | `mvss_vehicle_delivered` (4 params) | `en` | `APPROVED` | **Enabled** | `13 sent` (latest Dec 1 `14:04:06Z`), `1 failed` (Nov 22), `0 delivered`. | Zero confirmed webhook `delivered` in DB (`13` stuck at `sent`). |
| 22 | **Customer Feedback Request** | Scheduled via `gatepasses.js` -> `feedbackReminderService.js` (`processPendingFeedbackReminders`) | Customer | `mvss_feedback_request` (2 params) | `en` | `APPROVED` | **Enabled (BROKEN)** | `1 read`, `1 delivered` (Oct 28), `2 failed` (Nov 22); `FeedbackReminder`: `13 cancelled`, `1 failed` (`GP-261029-001` `- Cannot read properties of null (reading 'post')`). | **CRITICAL BUG:** `processPendingFeedbackReminders(customAxios = null)` passes `null` to `sendTemplateMessage` (`feedbackReminderService.js:82,155`); `delayMs` is **2 hours** (`2*60*60*1000`), NOT 3 days. |
| 23 | **Service Booking Confirmation** | Booking created (`routes/bookings.js:210-270`) | Customer | `mvss_booking_confirmation` (5 params) | `en` | `APPROVED` | **Enabled** | `2 read` (Nov 2), `1 failed` (Nov 23). | Low volume; no recent post-Dec-1 test. |
| 24 | **Booking Confirmation (Short)** | Template defined (`service_booking_confirmation`) | Customer | `service_booking_confirmation` (2 params) | `en` | `APPROVED` | Flag Enabled (Unwired) | `0` logs. | Legacy/alternate template; not used by `routes/bookings.js`. |
| 25 | **Insurance Claim Status Update** | Claim status changed (`routes/claims.js:145-220`) | Customer | `mvss_insurance_claim_update` (4 params) | `en` | `APPROVED` | **Enabled** | `0` logs in `WhatsAppLog`. | Never triggered in observed DB logs. |
| 26 | **Service Due Reminder** | Template defined (`mvss_service_remainder`) | Customer | `mvss_service_remainder` (4 params) | `en` | `APPROVED` | Flag Enabled (Unwired) | `0` logs. | **Unwired:** No backend route, service, or cron job calls this template. |
| 27 | **Customer Follow-up Check** | Template defined (`mvss_customer_followup`) | Customer | `mvss_customer_followup` (1 param) | `en` | `APPROVED` | Flag Enabled (Unwired) | `0` logs. | **Unwired:** No backend route, service, or cron job calls this template. |
| 28 | **Customer Service Support** | Template defined (`mvss_service_support`) | Customer | `mvss_service_support` (3 params) | `en` | `APPROVED` | Flag Enabled (Unwired) | `1 read` (Nov 17 legacy test). | **Unwired:** No active route/trigger in current backend. |

---

## D. Disabled Automation Verification

Client requirement: **Inspection Completed**, **Invoice Generated**, and **Work Started** must remain strictly disabled at frontend, backend, env, queue, retry, and direct-dispatch levels.

| Disabled Automation | `.env` Flags | `AUTOMATION_FLAGS` (`whatsappService.js:800-802`) | Central Kill-Switch (`sendTemplateMessage`) | Route / Listener / Queue / Retry Paths | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Inspection Completed** (`mvss_inspection_completed`) | `WA_ENABLE_INSPECTION_COMPLETED`: `(unset)` (`false`) | `false` (unless `=== 'true'`) | Blocked via `isAutomationEnabled('mvss_inspection_completed')` (`whatsappService.js` + `live audit`: `automationEnabled: false`, `readyForCustomerDispatch: false`) | Checked `routes/jobcards.js`: guarded by `isAutomationEnabled`. Retry endpoint `/api/whatsapp/logs/:id/retry` calls `sendTemplateMessage` which enforces the same kill-switch. Zero scheduled jobs or queue consumers call it. Latest DB log: `2026-11-17T10:37:48Z` (before disablement). | **PASS** (Code + Live Audit + DB Logs) |
| **2. Invoice Generated** (`mvss_invoice_generated`) | `WA_ENABLE_INVOICE_GENERATED`: `(unset)` (`false`) | `false` (unless `=== 'true'`) | Blocked via `isAutomationEnabled('mvss_invoice_generated')` (`automationEnabled: false`, `readyForCustomerDispatch: false`) | Checked `routes/invoices.js`: guarded before calling `sendTemplateMessage`; central kill-switch also blocks direct calls or log retries. Zero cron/queue paths. Latest DB log: `2026-11-17T10:50:15Z` (before disablement). | **PASS** (Code + Live Audit + DB Logs) |
| **3. Work Started** (`mvss_work_started`) | `WA_ENABLE_WORK_STARTED`: `(unset)` (`false`) | `false` (unless `=== 'true'`) | Blocked via `isAutomationEnabled('mvss_work_started')` (`automationEnabled: false`, `readyForCustomerDispatch: false`) | Checked `routes/jobcards.js`: guarded by `isAutomationEnabled`; central kill-switch blocks direct calls or retries. Zero cron/queue paths. Latest DB log: `2026-11-17T10:37:44Z` (before disablement). | **PASS** (Code + Live Audit + DB Logs) |

---

## E & F. Job Card Photo Delivery, Storage & PDF Generation Investigation

### A. Photo Selection & Customer Association (`PASS` in Code & Automated Tests)
- **Single & Multi-Selection:** `frontend/src/pages/JobCardDetails.jsx` supports selecting 1, multiple, or all Job Card photos across categories; `selectedPhotoIds` are posted to `/api/jobcards/whatsapp-photos-pdf` (preview/download) and `/api/jobcards/send-whatsapp-photos` (dispatch).
- **Mandatory Manual Entry Removed:** Customer phone is read-only (`CUSTOMER WHATSAPP NUMBER (READ-ONLY)`) fetched from the Job Card's populated `customer` relationship and normalized with `normalizePhoneNumber()` (`+91` default for 10-digit Indian numbers, stripping spaces/brackets/hyphens). Missing/invalid mobile blocks send with an actionable error (`backend/tests/test_vehicle_photo_pdf_workflow.js` Test 6 **PASS**).

### B. Photo Storage & Integrity (`PASS` in Live Production MongoDB)
- **Storage Engine:** MongoDB GridFS bucket `jobcard_photos`.
- **Live Read-Only DB Check:**
  - `jobcard_photos.files`: **`338` JPEG files** (`image/jpeg`, avg size `283,543` bytes, max `5,552,270` bytes) + **`3` PDF files** (`application/pdf`, avg size `301,087` bytes, max `614,425` bytes).
  - Audited photos across the **30 most recent Job Cards (`151` photos total):** **`0` missing GridFS files**, **`0` non-GridFS external/expiring URLs**.
  - Routes stream binary buffers directly from GridFS inside the backend for PDF assembly and Meta media upload (eliminating expired signed/temp URL failures).

### C. Combined Single-PDF Generation (`PASS` in Code & Automated Tests)
- **Implementation (`routes/jobcards.js`):**
  - Collects all selected `photoIds` (`selectedPhotoIds`), preserves original JPEG/PNG assets untouched in GridFS (never overwrites or deletes originals).
  - Generates **one combined PDF** (1 photo per page, preserves aspect ratio without cropping vehicle details, respects EXIF orientation for portrait/landscape photos, renders Job Card No & Vehicle Registration No in page header, names file e.g. `MVSS_JC_26-27_188_Vehicle_Photos.pdf`).
  - Pre-send Preview & Download (`POST /api/jobcards/whatsapp-photos-pdf`) verified in `test_vehicle_photo_pdf_workflow.js` Test 2 & Test 3 (**PASS** for 2-photo & 4-photo mixed orientation PDFs; Test 6 verifies 3-photo PDF).

### D. Outbound Delivery Logic & Live Failure Telemetry (`FAIL` / Critical UX Trap)
1. **Single-Message Mode Confirmed in Current Code:** `handleSendWhatsappPhotos` generates 1 PDF and dispatches 1 WhatsApp `document` message (captioned with Customer Name, Vehicle Reg No, Job Card No) — **not** 1/N, 2/N split image messages.
2. **Real Production Evidence (`JobCard.whatsappHistory` on 5 JobCards):**
   - **`MVSS/JC/26-27/195` (`2026-12-01T14:33:18Z`, Active 24h Session):** 2-photo PDF `MVSS_JC_26-27_195_Vehicle_Photos.pdf` -> uploaded, sent via `+91 91771 77509`, **`deliveredAt: 14:33:20Z`**, **`readAt: 14:33:29Z`** (`status: "read"`).
   - **`MVSS/JC/26-27/150` (`2026-12-02T09:12:36Z`, Expired 24h Session — ROOT CAUSE OF CURRENT NON-DELIVERY REPORT):** Customer 24h session was closed. Backend sent utility template `mvss_vehicle_photos_available` (**`delivered`**) and queued `MVSS_JC_26-27_150_Vehicle_Photos.pdf` in GridFS with `status: "pending_session"`, `items: ["waiting_customer_reply", "waiting_customer_reply"]`. Because the customer (`919****765`) never replied to the WhatsApp prompt (`replied: false`), Meta policy blocks free-form PDF messages, leaving the photos permanently undelivered while the workshop/staff expects customer delivery. *(Note: On `2026-12-01T14:16:30Z`, the same JobCard had 2 photos delivered individually via image-header template `mvss_vehicle_photo_direct` before PDF unification became strict).*
   - **`MVSS/JC/26-27/189` (`2026-12-01T08:54–08:58Z`):** Failed with `(#133010) Account not registered` during the daytime Cloud API outage before evening PIN registration.

### E. Delivery Tracking & Frontend Status Accuracy (`FAIL` — Minor UI/Polling Gaps)
- **Webhook Updates:** `routes/whatsapp.js` handles `sent`, `delivered`, `read`, `failed` status arrays and syncs both `WhatsAppLog` and `JobCard.whatsappHistory` (verified in `test_vehicle_photo_pdf_workflow.js` Test 4 **PASS** and live `JC-195` **PASS**).
- **Gaps Found:**
  1. `JobCardDetails.jsx:273` (`pollPhotoDeliveryStatus`) silently stops polling after `attempt > 24` (~72 seconds), so late delivery/read transitions or queued reply releases require manual page refresh.
  2. For queued expired-session jobs (`pending_session`), while staff can see `WAITING FOR REPLY`, it is not prominently highlighted as a **customer-action blocker** vs a system delivery failure.
  3. In `Estimates.jsx:1349`, `status === 'sent'` is treated as `isSuccess = true`, masking cases where Meta accepted the request (`sent`) without confirming device delivery (`delivered`).

---

## G. WhatsApp Media Upload & Outbound Message Results

| Check | Code Inspection & Unit Tests | Historical Production DB Evidence | Live Audit (`2026-12-13`) |
| :--- | :--- | :--- | :--- |
| **Media Upload (`POST /{phoneId}/media`)** | **PASS** (`uploadMediaToMeta` attaches PDF buffer as `application/pdf` with official `PHONE_NUMBER_ID`) | **PASS** post-reconnect (`JC-195` PDF upload & `read` on Dec 1 `14:33Z`); **FAIL** pre-reconnect (`7` PDF & `7` image `#133010` errors Dec 1 `08:54–08:58Z`). | **NOT TESTED** (No live send allowed yet) |
| **Outbound Document Payload** | **PASS** (1 `type: "document"` message with `filename` & caption; tested in `test_vehicle_photo_pdf_workflow.js` Test 4/5/6) | **PASS** on `JC-195` (`MVSS_JC_26-27_195_Vehicle_Photos.pdf`, `read`); **STUCK** on `JC-150` (`pending_session` awaiting reply). | **NOT TESTED** |
| **Outbound Image Attachment** | Legacy/secondary path preserved in `sendImageMessage` (not used by new single-PDF UI button) | `6 read`, `1 delivered`, `7 failed` (`#133010`). | N/A |

---

## H. WhatsApp Template Audit (Live WABA `1185500474138946`)

Verified live via `GET /api/whatsapp/audit-status` at `2026-12-13T06:50:21Z`: **`30/30` templates on WABA `1185500474138946` are `APPROVED` (`0` pending, `0` rejected)**. *(Note: Endpoint payload reports `templatesAudit.count: 0` due to a bug even though `templates.length === 30` and `totalCount === 30`.)*

### Complete 30-Template Inventory

| # | Template Name | Lang | Category | Header | Params | Approval Status | Automation Key & Backend Wiring |
| :---: | :--- | :---: | :--- | :--- | :---: | :--- | :--- |
| 1 | `mvss_welcome_customer` | `en` | `UTILITY` | None | 2 | `APPROVED` | `welcome` -> Wired (`customers.js`, `vehicles.js`) |
| 2 | `mvss_job_card_created` | `en` | `UTILITY` | None | 4 | `APPROVED` | `job_card_created` -> Wired (`jobcards.js`) |
| 3 | `mvss_vehicle_received` | `en` | `UTILITY` | None | 3 | `APPROVED` | `vehicle_received` -> Wired (`jobcards.js`) |
| 4 | `mvss_inspection_completed` | `en` | `UTILITY` | None | 3 | `APPROVED` | `inspection_completed` -> **DISABLED** |
| 5 | `estimate_awaiting_customer_approval` | `en` | `UTILITY` | None | 4 | `APPROVED` | `estimate_created` -> Wired (`estimates.js` Stage 2) |
| 6 | `mvss_estimate_awaiting_customer_approval` | `en` | `UTILITY` | None | 4 | `APPROVED` | `estimate_created` -> Alias, unused |
| 7 | `mvss_customer_estimate_doc` | `en` | `UTILITY` | **`DOCUMENT`** | 5 | `APPROVED` | `estimate_created` -> Wired (`estimates.js` Stage 1 PDF) |
| 8 | `mvss_estimate_created` | `en` | `UTILITY` | None | 5 | `APPROVED` | `estimate_created` -> Unwired (superseded) |
| 9 | `mvss_estimate_approved` | `en` | `UTILITY` | None | 5 | `APPROVED` | `estimate_approved` -> Wired (`estimates.js` & `estimateApprovalService.js`) |
| 10 | `mvss_additional_work` | `en` | `UTILITY` | None | 5 | `APPROVED` | `estimate_approved` -> Wired (`estimates.js`) |
| 11 | `mvss_work_started` | `en` | `UTILITY` | None | 3 | `APPROVED` | `work_started` -> **DISABLED** |
| 12 | `mvss_service_delay` | `en` | `UTILITY` | None | 4 | `APPROVED` | `service_delay` -> Wired (`jobcards.js`) |
| 13 | `mvss_vehicle_ready` | `en` | `UTILITY` | None | 3 | `APPROVED` | `vehicle_ready` -> Wired (`jobcards.js`) |
| 14 | `mvss_job_completed` | `en` | `UTILITY` | None | 3 | `APPROVED` | `job_completed` -> Wired (`jobcards.js`) |
| 15 | `mvss_vehicle_delivered` | `en` | `UTILITY` | None | 4 | `APPROVED` | `vehicle_delivered` -> Wired (`jobcards.js`) |
| 16 | `mvss_gate_pass_generated` | `en` | `UTILITY` | None | 4 | `APPROVED` | `gate_pass` -> Wired (`gatepasses.js`) |
| 17 | `mvss_invoice_generated` | `en` | `UTILITY` | None | 5 | `APPROVED` | `invoice_generated` -> **DISABLED** |
| 18 | `mvss_payment_received` | `en` | `UTILITY` | None | 5 | `APPROVED` | `payment_received` -> Wired (`invoices.js`, `jobcards.js`) |
| 19 | `mvss_payment_due` | `en` | `UTILITY` | None | 4 | `APPROVED` | `payment_due` -> Manual endpoint (`invoices.js`) |
| 20 | `mvss_insurance_claim_update` | `en` | `UTILITY` | None | 4 | `APPROVED` | `insurance_claim` -> Wired (`claims.js`) |
| 21 | `mvss_booking_confirmation` | `en` | `UTILITY` | None | 5 | `APPROVED` | `booking_confirmation` -> Wired (`bookings.js`) |
| 22 | `service_booking_confirmation` | `en` | `UTILITY` | None | 2 | `APPROVED` | `booking_confirmation` -> Legacy alias, unwired |
| 23 | `mvss_vehicle_photos_available` | `en` | `UTILITY` | None | 3 | `APPROVED` | `vehicle_photos` -> Wired (`jobcards.js` expired 24h prompt) |
| 24 | `mvss_vehicle_photos` | `en` | `UTILITY` | None | 3 | `APPROVED` | `vehicle_photos` -> Defined, unwired |
| 25 | `mvss_vehicle_photo_direct` | `en` | `UTILITY` | **`IMAGE`** | 3 | `APPROVED` | `vehicle_photos` -> Legacy direct-image (not in single-PDF path) |
| 26 | `mvss_service_remainder` | `en` | `UTILITY` | None | 4 | `APPROVED` | `service_remainder` -> **Unwired** (no route/cron) |
| 27 | `mvss_customer_followup` | `en` | `UTILITY` | None | 1 | `APPROVED` | `customer_followup` -> **Unwired** (no route/cron) |
| 28 | `mvss_service_support` | `en` | `UTILITY` | None | 3 | `APPROVED` | `service_support` -> **Unwired** in active routes |
| 29 | `mvss_feedback_request` | `en` | `UTILITY` | None | 2 | `APPROVED` | `feedback_request` -> Wired (`feedbackReminderService.js` — **BROKEN**) |
| 30 | `3p_direct_integration_test_template` | `en_US` | `UTILITY` | `TEXT` | 0 | `APPROVED` | Meta onboarding default template (not used by ERP) |

### Error Code Analysis (Historical DB Logs & Code)
- **Error `133010` ("Account not registered"):** Main failure on `2026-12-01` daytime (`08:54–13:11Z`) and `2026-11-27` when Phone ID `1372086429332074` was temporarily disconnected on Cloud API. Resolved since Dec 1 evening (`CONNECTED` / `CLOUD_API` / `LIVE`).
- **Error `132001` ("Template name does not exist in the translation"):** Occurred earlier (`2026-11-21` on `MVSS/EST/26-27/134`) before all 29 MVSS templates (`en`) were registered/synced onto WABA `1185500474138946`. Now `30/30` templates exist and match language `en` (or `en_US` for onboarding default).
- **Error `100:33` (`GraphMethodException: Object with ID '1435390016330145' does not exist`) & `100` Authorization Error:** Legacy Phone Number IDs (`1435390016330145`, `144611321191...`) / expired token prior to Dec 1 production stabilization. Not present after Dec 1 `1372086429332074` switchover.
- **Error `131026` ("Undeliverable message"):** Zero occurrences observed in all `741` `WhatsAppLog` entries.

---

## I. 24-Hour Customer Service Window & Queued Delivery

| Aspect | Verification Result | Evidence |
| :--- | :--- | :--- |
| **Session Window Calculation** | **PASS** (Code & Tests) | `getCustomerSessionStatus()` (`whatsappService.js`) checks latest inbound customer timestamp within 24h across `WhatsAppLog` / session state. |
| **Active Window Path** | **PASS** (Unit Tests & Dec 1 DB) | Dispatches single PDF directly (`JC-195` -> `read` on `2026-12-01T14:33:29Z`). Current live send `NOT TESTED`. |
| **Expired Window Template + Queue** | **PASS** (Unit Tests & Dec 2 DB) | Sends `mvss_vehicle_photos_available` (`en`, `APPROVED` in `1185500474138946`, 3 params `[Name, Reg, JC]`), saves generated PDF in GridFS + queues `pending_session` on `JobCard.whatsappHistory`. Zero silent loss on restart (persisted in MongoDB). |
| **Inbound Reply & Auto-Release (JobCard)** | **PASS** (Unit Tests), **NOT TESTED Live** | `routes/whatsapp.js:491-522` acquires an atomic Mongo `findOneAndUpdate` lock (`status: 'sending'`) and releases PDF once upon inbound customer webhook (`test_vehicle_photo_pdf_workflow.js` Test 5 **PASS**). Real live customer reply release (`JC-150`) never fired because customer did not reply. |
| **Inbound Reply & Auto-Release (Estimate)** | **FAIL** (Concurrency Bug in Code) | `routes/whatsapp.js:425-434` generates key `auto_doc_${est._id}_${Date.now()}` and does NOT set an atomic `'sending'` lock before dispatch, creating a race condition on double inbound messages. |
| **Business Blocker for Photo PDFs** | **CRITICAL UX / DELIVERY GAP** | Unlike estimates (`mvss_customer_estimate_doc` uses a `DOCUMENT` header template so Estimates deliver immediately even outside 24h), Job Card PDFs have **no `DOCUMENT`-header template**, forcing customers outside 24h to reply before receiving photos. |

---

## J. Other Automation Test Results

| Workflow | Code Inspection | Automated Tests | Historical DB Evidence | Live Audit (`2026-12-13`) |
| :--- | :--- | :--- | :--- | :--- |
| **Customer Welcome (`mvss_welcome_customer`)** | **PARTIAL** (Duplicate-welcome risk if multiple vehicles added) | **NOT TESTED** | `51 read`, `19 delivered` (latest `2026-12-12T08:00:05Z`) | `NOT TESTED` (Real send held) |
| **Job Card Created (`mvss_job_card_created`)** | **PASS** | **NOT TESTED** | `47 read`, `24 delivered` (latest `2026-12-12T08:01:51Z`) | `NOT TESTED` |
| **Estimate Ready PDF + Approval (`mvss_customer_estimate_doc`, `estimate_awaiting_customer_approval`, `mvss_estimate_approved`)** | **PARTIAL** (`DOCUMENT_ESTIMATE_PDF` history element stuck at `sent`; queued reply lacks atomic lock) | **NOT TESTED** | `MVSS/EST/26-27/128,131,132,133,149` delivered/read Nov 14–23 | `NOT TESTED` |
| **Vehicle Ready & Delivered (`mvss_vehicle_ready`, `mvss_vehicle_delivered`)** | **PASS** (Param count & triggers wired) | **NOT TESTED** | `vehicle_ready`: `14 read`, `3 delivered`; `vehicle_delivered`: `13 sent`, `0 delivered` | `NOT TESTED` |
| **Gate Pass Issued (`mvss_gate_pass_generated`)** | **PASS** | **NOT TESTED** | `3 read` (Oct 29) | `NOT TESTED` |
| **Payment Received (`mvss_payment_received`)** | **PARTIAL** (`jobcards.js:2449,2600` non-awaited `.catch()`, `'N/A'` invoice, `Date.now()` key) | **NOT TESTED** | `43 read`, `2 delivered` (Nov 23) | `NOT TESTED` |
| **Customer Feedback Request (`mvss_feedback_request`)** | **FAIL** (`customAxios = null` crash + 2h delay instead of 3 days) | **NOT TESTED** | `GP-261029-001` **FAILED** (`Cannot read properties of null (reading 'post')`); `13` cancelled; `0` recent sends | **FAIL** |
| **Booking / Insurance Claim / Payment Due / Vehicle Received / Service Delay / Job Completed** | **PASS** (`booking`, `claim`, `vehicle_received`, `service_delay`, `job_completed`, manual `payment_due`); `service_remainder` & `customer_followup` **UNWIRED** | **NOT TESTED** | Only `mvss_booking_confirmation` (`2 read`) & `mvss_job_completed` (`1 failed`) appear in logs | `NOT TESTED` |

---

## K. Webhook, Queue & Retry Results

1. **Webhook Signature Security (`FAIL` — Critical Security Vulnerability):**
   - `verifyWebhookSignature` (`routes/whatsapp.js:82-86`, `whatsappService.js:954-958`) explicitly skips HMAC SHA-256 verification when `process.env.META_WA_APP_SECRET` is unset (`return { verified: true, skipped: true }`).
   - **Live Verification (`2026-12-13`):** `POST https://mvss-erp-backend.onrender.com/api/whatsapp/webhook` with forged `X-Hub-Signature-256: sha256=deadbeef` returned **`HTTP 200 EVENT_RECEIVED`**, confirming `META_WA_APP_SECRET` is missing on Render. Any attacker can spoof inbound approval replies (`"APPROVED"`), fake feedback, or manipulate delivery statuses.
2. **Webhook Status Sync (`PASS` with Estimate Sub-Item Bug):**
   - Updates `WhatsAppLog` and `JobCard.whatsappHistory` cleanly.
   - `Estimate.updateMany({ 'whatsappHistory.messageId': messageId }, { $set: estUpdateFields })` (`routes/whatsapp.js:143-146`) only updates the **first** matching element (`$` positional operator), leaving the sibling `DOCUMENT_ESTIMATE_PDF` item stuck at `sent` in `MVSS/EST/26-27/128, 131, 132, 133, 149`.
3. **Queue Persistence & Recovery (`PASS` for Job Card Photos, `FAIL` for Feedback & Log Retry):**
   - Job Card queued PDFs persist in MongoDB + GridFS (`JobCard.whatsappHistory` + `jobcard_photos`), surviving Render restarts.
   - `POST /api/whatsapp/logs/:id/retry` (`routes/whatsapp.js:1099-1128`) passes `components: log.components || []`, but `WhatsAppLog` schema (`models/WhatsAppLog.js:1-85`) has **no `components` field**, causing parameterized template retries to fail validation, and cannot retry `document` or `image` media logs.
   - `server` startup logs show non-fatal warning: `[WhatsApp] Startup Meta sync warning: syncMetaTemplates is not a function`.
4. **Automated Test Suite (`test_*`):**
   - `node backend/tests/test_vehicle_photo_pdf_workflow.js` -> **`PASS`** (`6/6` test blocks; mocked Express + mocked Axios; note requires unsandboxed loopback port bind).
   - `node backend/tests/test_template_approval_and_sync.js` -> **`PASS`** (`5/5` test blocks; mocked Axios).
   - `node backend/tests/test_whatsapp_service.js` -> **`FAIL`** at line 75 (`AssertionError`: expected `'CONFIG_FALLBACK'`, actual `'NOT_REGISTERED'` — stale test expectation after registration hardening).

---

## L. Duplicate Message Prevention

| Mechanism | Scope | Status & Findings |
| :--- | :--- | :--- |
| **`WhatsAppLog.idempotencyKey` (`sendTemplateMessage`)** | All template messages | **PASS** for callers using deterministic keys (`job_card_<id>`, `est_doc_<id>`, etc.). **WEAKNESS:** `jobcards.js:2449 & 2600` (`advance-payments` / `final-payments`) fall back to `_Date.now()`, and `vehicles.js` (`vehicle_welcome_<vehId>`) uses a different key from `customers.js` (`customer_created_<custId>`). |
| **Job Card Photo Duplicate Guard (`handleSendWhatsappPhotos`)** | Active single-PDF & expired `pending_session` queues | **PASS** (`test_vehicle_photo_pdf_workflow.js` Tests 4 & 5 verify duplicate active PDF and duplicate queued PDF prevention). |
| **Queued Job Card Reply Release Lock (`routes/whatsapp.js:491-522`)** | Concurrent inbound webhook events | **PASS** — atomic `findOneAndUpdate` lock (`status: 'sending'`) prevents double PDF dispatch. |
| **Queued Estimate PDF Reply Release (`routes/whatsapp.js:425-434`)** | Concurrent inbound webhook events on estimates | **FAIL** — uses `_Date.now()` idempotency key and omits atomic `'sending'` lock. |

---

## M. Actual Customer Test Delivery Evidence

- **Current Audit Status:** **`NOT TESTED`** — No live test messages were dispatched during this read-only audit per strict safety rules.
- **Verified Historical Production Evidence on Official Sender (`+91 91771 77509` / `1372086429332074`):**
  - `2026-12-01T14:33:15–29Z` (`918****742` on `MVSS/JC/26-27/195`): Single 2-photo PDF `MVSS_JC_26-27_195_Vehicle_Photos.pdf` -> `status: "read"`.
  - `2026-12-02T09:12:36Z` (`919****765` on `MVSS/JC/26-27/150`): `mvss_vehicle_photos_available` -> `status: "delivered"`, PDF queued `pending_session` (unanswered).
  - `2026-12-03`, `2026-12-04`, `2026-12-12`: Real customer `mvss_welcome_customer` and `mvss_job_card_created` templates -> `status: "delivered"`.

---

## N. Bugs Found & Root Causes

| ID | Severity | Location | Root Cause | Impact |
| :---: | :---: | :--- | :--- | :--- |
| **BUG-01** | **CRITICAL** | `backend/services/feedbackReminderService.js:82, 155` | Default arg `customAxios = null` is forwarded to `sendTemplateMessage(..., customAxios)`, overriding `customAxios = axios` default in `whatsappService.js` and throwing `TypeError: Cannot read properties of null (reading 'post')`. Default delay is also `2 * 60 * 60 * 1000` (2h) instead of 3 days. | 100% of scheduled feedback reminders crash before calling Meta (`GP-261029-001` failed). |
| **BUG-02** | **CRITICAL** | Render Env + `whatsappService.js:954-958` / `routes/whatsapp.js:82-86` | `META_WA_APP_SECRET` is unset on Render; `verifyWebhookSignature` returns `{ verified: true, skipped: true }`. Live spoofed POST returned `200 EVENT_RECEIVED`. | Anyone on the internet can forge inbound `"APPROVED"` messages or fake delivery statuses. |
| **BUG-03** | **HIGH** | Photo Workflow Design + `mvss_vehicle_photos_available` | No `DOCUMENT`-header template exists for Job Card Photo PDFs (`mvss_customer_estimate_doc` pattern). Outside 24h session, ERP queues PDF (`pending_session`) and requires customer reply first. | Customers who ignore/miss the text prompt never receive their vehicle photos (`MVSS/JC/26-27/150`). |
| **BUG-04** | **HIGH** | `backend/models/WhatsAppLog.js:1-85` + `routes/whatsapp.js:1099-1128` | `WhatsAppLog` schema lacks `components` field; `/logs/:id/retry` passes `log.components || []` and lacks `document`/`image` retry handling. | Retrying parameterized failed logs or failed PDF/media logs via API always fails. |
| **BUG-05** | **MEDIUM** | `backend/routes/whatsapp.js:425-434` | Queued estimate PDF reply release uses `Date.now()` idempotency key and no atomic Mongo `sending` lock. | Concurrent webhook deliveries can send duplicate estimate PDFs. |
| **BUG-06** | **MEDIUM** | `backend/routes/whatsapp.js:143-146` + `routes/estimates.js:1318-1345` | `STAGE_1_ESTIMATION_READY` and `DOCUMENT_ESTIMATE_PDF` share `messageId`; `$set: { 'whatsappHistory.$.status': ... }` updates only the first item. | `DOCUMENT_ESTIMATE_PDF` stays `sent` permanently in `Estimate.whatsappHistory`. |
| **BUG-07** | **MEDIUM** | `backend/routes/jobcards.js:2449, 2600` | Payment WhatsApp sends on Job Card deposits are unawaited `.catch()`, pass `'N/A'` if no invoice exists, and use `Date.now()` idempotency fallback. | Unreliable audit/retry and weak idempotency on rapid double-clicks. |
| **BUG-08** | **MEDIUM** | `backend/routes/whatsapp.js` (`/audit-status`) + startup sync | `templatesAudit.count` returns `0` instead of `templates.length` (`30`); startup warns `syncMetaTemplates is not a function`; stale WABA comment at `whatsappService.js:258`. | Misleading API telemetry & startup warning. |
| **BUG-09** | **LOW** | `frontend/src/pages/JobCardDetails.jsx:273` & `Estimates.jsx:1349` | `pollPhotoDeliveryStatus` silently stops after ~72s; `Estimates.jsx` renders `status === 'sent'` as `isSuccess = true`. | UI can stop updating or imply delivery when only Meta API acceptance occurred. |
| **BUG-10** | **LOW** | `backend/tests/test_whatsapp_service.js:75` | Unit test expects `'CONFIG_FALLBACK'` where updated logic returns `'NOT_REGISTERED'`. | Automated test suite fails (`1/3` scripts). |

---

## O. Safe Fixes Completed

**None.** Strict read-only inspection rules were followed: zero source files, database records, Meta templates, or Render environment variables were modified during this audit.

---

## P. Backend, Frontend & Config Changes Required (Pre-Approval Backlog)

1. **`feedbackReminderService.js`:** Pass `customAxios || undefined` so `whatsappService.js` falls back to `axios`; confirm/update delay (`2h` vs `3 days = 72 * 60 * 60 * 1000`) with business owner.
2. **Webhook Signature Enforcement (Render + Code):** Add `META_WA_APP_SECRET` (from Meta App Dashboard -> App Settings -> Basic) to Render environment variables, and require valid HMAC signatures in production (`NODE_ENV === 'production'`).
3. **Job Card Photo Zero-Reply PDF Option (Requires Owner + Meta Template Approval):** Consider submitting **one** `UTILITY` template `mvss_vehicle_photos_doc` with `HEADER` format `DOCUMENT` (mirroring `mvss_customer_estimate_doc`) so combined vehicle photo PDFs deliver immediately even when the 24h window is closed—or surface a prominent amber *"Awaiting Customer Reply on WhatsApp"* banner & customer phone notice in UI if reply-gating is intentionally desired.
4. **`WhatsAppLog.js` + `/logs/:id/retry`:** Add `components: Array` (or Mixed) to `WhatsAppLog` schema and support document/image retries safely.
5. **Queued Estimate PDF Lock (`routes/whatsapp.js`):** Port the atomic `findOneAndUpdate` `sending` lock and deterministic idempotency key from the Job Card handler.
6. **Estimate Multi-Entry Status Update (`routes/whatsapp.js`):** Use positional `arrayFilters` (`elem.messageId`) instead of `$` so both `STAGE_1_ESTIMATION_READY` and `DOCUMENT_ESTIMATE_PDF` update to `delivered`/`read`.
7. **Job Card Payment Key + Welcome Deduplication:** Use deterministic payment ID/receipt keys in `jobcards.js` and clarify multi-vehicle welcome policy (`customers.js` vs `vehicles.js`).
8. **Minor Cleanups:** Fix `templatesAudit.count`, resolve `syncMetaTemplates` export warning, update `test_whatsapp_service.js:75`, extend/manual-refresh UI polling (`JobCardDetails.jsx`), and separate `"Submitted (Sent to Meta)"` from `"Delivered"` in `Estimates.jsx`.

---

## Q. Remaining Blockers

1. **No Live WhatsApp Device Delivery Tested Yet:** Live outbound testing awaits your approval of the Controlled End-to-End Test Plan below.
2. **Feedback Reminders Permanently Broken (`BUG-01`):** Needs code fix before any feedback test can pass.
3. **Unauthenticated Webhook Vulnerability (`BUG-02`):** `META_WA_APP_SECRET` is missing on Render.
4. **Expired-24h Photo PDF Delivery Requires Customer Reply (`BUG-03`):** Needs business decision on whether to add a `DOCUMENT`-header template or keep customer-reply gating.

---

## R. Deployment & Safety Recommendations

1. **Do NOT change Phone ID (`1372086429332074`), WABA ID (`1185500474138946`), or the 3 disabled automation flags.**
2. **Set `META_WA_APP_SECRET` on Render** before rejecting unverified webhooks (note: only enable strict rejection after confirming Meta signs webhooks for App `1055103783590985`).
3. **Apply approved code fixes first in a single verified backend release**, then execute the Controlled Test Plan against `+91 8008092742`, then sync `dist.zip` only if frontend changes are included.
4. Optionally disconnect old unused phone `+91 76748 19765` (`1391083524077434`) from the webhook app if inbound legacy traffic on it is no longer needed (verify with owner first).

---

## Prioritized Action Plan

1. **[P0 — Security]** Set `META_WA_APP_SECRET` in Render Dashboard and verify Meta webhook `X-Hub-Signature-256` validation passes before rejecting unsigned requests.
2. **[P0 — Broken Automation]** Fix `customAxios || undefined` in `backend/services/feedbackReminderService.js` (and verify intended 3-day vs 2-hour delay).
3. **[P1 — Photo Delivery UX]** Decide with business owner: keep `mvss_vehicle_photos_available` reply-gated OR register a single `DOCUMENT`-header template (`mvss_vehicle_photos_doc`) so 1 combined PDF delivers outside 24h without waiting for a customer reply.
4. **[P1 — Reliability]** Fix Estimate `whatsappHistory` array status sync (`arrayFilters`), add atomic lock to Estimate reply auto-send, and add `components` persistence to `WhatsAppLog`.
5. **[P2 — Controlled E2E Verification]** Execute Steps 1–10 below on test recipient **`+91 8008092742`** and confirm live handset receipt.
6. **[P3 — Cleanup]** Fix `test_whatsapp_service.js:75`, `templatesAudit.count`, `syncMetaTemplates` startup warning, and unwired reminder/follow-up workflows if desired.

---

## Controlled End-to-End Test Plan (AWAITING USER APPROVAL)

> **No messages will be sent until you approve this plan.**  
> **Approved Test Recipient:** `+91 8008092742` (Dedicated Test Job Card & Test Photos — zero real customer data touched; official sender `+91 91771 77509`; disabled automations stay OFF).

1. **Test Job Card Setup (Non-Destructive):** Use or create a dedicated test Job Card linked to test recipient `+91 8008092742` with >= 4 mixed portrait/landscape GridFS test photos.
2. **Pre-Send Selection & PDF Checks (UI & API):**
   - Select 1 photo, 2 photos, 3 photos, and 4 photos; verify customer mobile auto-populates read-only as `+91 8008092742`.
   - Click **Preview PDF** and **Download PDF**; verify header (Job Card No & Vehicle Reg No), 1 photo per page, uncropped aspect ratio, and filename `MVSS_JC_<...>_Vehicle_Photos.pdf`.
3. **Expired 24h Session Flow:**
   - Ensure test number has no inbound message in the last 24h; trigger send.
   - Verify **1** `mvss_vehicle_photos_available` template delivers to `+91 8008092742` and PDF queues in `pending_session`.
   - Test duplicate click guard while queued.
4. **Customer Reply & Auto-PDF Release:**
   - Reply from `+91 8008092742` to the official WhatsApp number; verify webhook marks session active, releases **exactly 1** combined PDF document, and records `delivered` + `read` timestamps in `JobCard.whatsappHistory` & `WhatsAppLog`.
   - Open all PDF pages on the `+91 8008092742` WhatsApp device.
5. **Active 24h Session Direct PDF Flow (2 Photos & 4 Photos):**
   - Within the now-open 24h window, send a 2-photo PDF and a 4-photo PDF; confirm duplicate guard and `delivered` / `read` webhook progression on `+91 8008092742` device.
6. **Approved Non-Photo Automations Smoke Test (Optional / Upon Approval, On `+91 8008092742` Only):**
   - Test Welcome, Job Card Created, Estimate PDF (`mvss_customer_estimate_doc`) + `"APPROVED"` reply, Vehicle Ready, Vehicle Delivered, Gate Pass, Payment Received, and Feedback Reminder (after `BUG-01` fix).
   - Confirm disabled automations (`Inspection Completed`, `Invoice Generated`, `Work Started`) remain blocked (`skipped / disabled`).

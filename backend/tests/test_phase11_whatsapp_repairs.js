const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const express = require('express');
const axios = require('axios');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'autoworkshop_secret_key_123';
process.env.META_WA_ACCESS_TOKEN = 'mock_phase11_token';
process.env.META_WA_PHONE_NUMBER_ID = '1372086429332074';
process.env.META_WA_BUSINESS_ACCOUNT_ID = '1185500474138946';
process.env.WHATSAPP_BUSINESS_PHONE = '919177177509';

console.log('================================================================');
console.log('MVSS ERP - Phase 11 Repair, Security, Doc-Header PDF & Bug Suite');
console.log('================================================================\n');

async function runTests() {
  // Require real modules first and verify BUG-01..BUG-10 behaviors
  const waService = require('../services/whatsappService');
  const feedbackService = require('../services/feedbackReminderService');
  const WhatsAppLog = require('../models/WhatsAppLog');
  const FeedbackReminder = require('../models/FeedbackReminder');
  const GatePass = require('../models/GatePass');
  const JobCard = require('../models/JobCard');
  const Estimate = require('../models/Estimate');
  const User = require('../models/User');
  const AuditLog = require('../models/AuditLog');
  const Notification = require('../models/Notification');
  const fs = require('fs');

  // Preserve originals
  const origAxiosPost = axios.post;
  const origAxiosGet = axios.get;
  const origFetch = global.fetch;

  let dispatchedPayloads = [];
  let uploadCalls = [];

  global.fetch = async (url, opts) => {
    if (String(url).includes('graph.facebook.com') && String(url).includes('/media')) {
      uploadCalls.push({ url, opts });
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: `media.P11_FETCH_${uploadCalls.length}` })
      };
    }
    return origFetch.call(global, url, opts);
  };

  axios.get = async (url, config) => {
    if (!String(url).includes('graph.facebook.com')) {
      return origAxiosGet.call(axios, url, config);
    }
    if (String(url).includes('/me/permissions')) {
      return {
        status: 200,
        data: {
          data: [
            { permission: 'whatsapp_business_messaging', status: 'granted' },
            { permission: 'whatsapp_business_management', status: 'granted' }
          ]
        }
      };
    }
    if (String(url).includes('/1372086429332074') && !String(url).includes('/phone_numbers')) {
      return {
        status: 200,
        data: {
          id: '1372086429332074',
          display_phone_number: '+91 91771 77509',
          verified_name: 'Mvss Automobiles',
          status: 'CONNECTED',
          platform_type: 'CLOUD_API',
          quality_rating: 'GREEN',
          code_verification_status: 'NOT_VERIFIED'
        }
      };
    }
    if (String(url).includes('/phone_numbers')) {
      return {
        status: 200,
        data: {
          data: [{
            id: '1372086429332074',
            display_phone_number: '+91 91771 77509',
            verified_name: 'Mvss Automobiles',
            status: 'CONNECTED',
            platform_type: 'CLOUD_API',
            quality_rating: 'GREEN'
          }]
        }
      };
    }
    if (String(url).includes('/subscribed_apps')) {
      return { status: 200, data: { data: [{ whatsapp_business_api_data: { id: '1055103783590985', name: 'MVSS Automobiles' } }] } };
    }
    if (String(url).includes('/message_templates') && (String(url).includes('name=mvss_vehicle_photos_doc') || String(url).includes('name=mvss_invoice_doc'))) {
      return { status: 200, data: { data: [] } };
    }
    if (String(url).includes('/message_templates')) {
      return {
        status: 200,
        data: {
          data: [
            {
              name: 'mvss_vehicle_photos_doc',
              status: 'APPROVED',
              category: 'UTILITY',
              language: 'en',
              components: waService.CANONICAL_TEMPLATES.mvss_vehicle_photos_doc.components
            },
            {
              name: 'mvss_invoice_doc',
              status: 'APPROVED',
              category: 'UTILITY',
              language: 'en',
              components: waService.CANONICAL_TEMPLATES.mvss_invoice_doc.components
            },
            {
              name: 'mvss_vehicle_photos_available',
              status: 'APPROVED',
              category: 'UTILITY',
              language: 'en',
              components: waService.CANONICAL_TEMPLATES.mvss_vehicle_photos_available.components
            },
            {
              name: 'mvss_feedback_request',
              status: 'APPROVED',
              category: 'UTILITY',
              language: 'en',
              components: waService.CANONICAL_TEMPLATES.mvss_feedback_request.components
            },
            {
              name: 'mvss_job_card_created',
              status: 'APPROVED',
              category: 'UTILITY',
              language: 'en',
              components: waService.CANONICAL_TEMPLATES.mvss_job_card_created.components
            },
            {
              name: 'mvss_customer_estimate_doc',
              status: 'APPROVED',
              category: 'UTILITY',
              language: 'en',
              components: waService.CANONICAL_TEMPLATES.mvss_customer_estimate_doc.components
            }
          ]
        }
      };
    }
    return {
      status: 200,
      data: { id: '1185500474138946', name: 'Mvss Automobiles' }
    };
  };

  axios.post = async (url, data, config) => {
    if (String(url).includes('/uploads')) {
      return { status: 200, data: { id: 'upload_sess_1' } };
    }
    if (String(url).includes('/upload_sess_1')) {
      return { status: 200, data: { h: 'header_handle_pdf_sample' } };
    }
    if (String(url).includes('/message_templates')) {
      return { status: 200, data: { id: 'tmpl_new_doc_1', status: 'PENDING', category: 'UTILITY' } };
    }
    if (String(url).includes('/media')) {
      uploadCalls.push({ url, data });
      return { status: 200, data: { id: `media.P11_${uploadCalls.length}` } };
    }
    if (String(url).includes('/messages')) {
      dispatchedPayloads.push({ url, payload: data });
      return {
        status: 200,
        data: {
          messaging_product: 'whatsapp',
          messages: [{ id: `wamid.P11_${dispatchedPayloads.length}` }]
        }
      };
    }
    return origAxiosPost.call(axios, url, data, config);
  };

  // In-memory store stubs (NEVER touches real DB)
  const Invoice = require('../models/Invoice');
  Invoice.updateMany = async () => ({ modifiedCount: 0 });
  Invoice.find = async () => [];
  const logsById = new Map();
  const logsByKey = new Map();
  let logSeq = 1;
  WhatsAppLog.findOne = (q) => {
    let found = null;
    if (q?.idempotencyKey) found = logsByKey.get(q.idempotencyKey) || null;
    else if (q?.messageId) {
      for (const l of logsById.values()) if (l.messageId === q.messageId) { found = l; break; }
    } else if (q?.direction === 'inbound') {
      for (const l of [...logsById.values()].reverse()) {
        if (l.direction === 'inbound') { found = l; break; }
      }
    }
    const chain = {
      sort: () => chain,
      lean: async () => found,
      then: (res, rej) => Promise.resolve(found).then(res, rej)
    };
    return chain;
  };
  WhatsAppLog.findById = async (id) => logsById.get(String(id)) || null;
  WhatsAppLog.findOneAndUpdate = async (q, update, opts) => {
    let target = null;
    if (q?.idempotencyKey) target = logsByKey.get(q.idempotencyKey) || null;
    else if (q?.messageId) {
      for (const l of logsById.values()) if (l.messageId === q.messageId) { target = l; break; }
    }
    if (!target && opts?.upsert) {
      const id = `log_${logSeq++}`;
      target = {
        _id: id,
        attempts: 0,
        components: [],
        metadata: {},
        ...(update.$setOnInsert || {}),
        save: async function () {
          logsById.set(this._id, this);
          if (this.idempotencyKey) logsByKey.set(this.idempotencyKey, this);
          return this;
        }
      };
      logsById.set(id, target);
      if (target.idempotencyKey) logsByKey.set(target.idempotencyKey, target);
    }
    if (target && update?.$set) Object.assign(target, update.$set);
    if (target && update?.$inc?.attempts) target.attempts = (target.attempts || 0) + update.$inc.attempts;
    return target;
  };

  // Stub User/AuditLog/Notification for Express route tests
  User.findOne = () => ({ select: () => ({ lean: async () => ({ _id: 'u_admin', name: 'Admin', role: 'Admin', active: true }) }) });
  User.findById = () => ({ select: () => ({ lean: async () => ({ _id: 'u_admin', name: 'Admin', role: 'Admin', active: true }) }) });
  AuditLog.create = async () => ({});
  Notification.create = async () => ({});

  try {
    // -------------------------------------------------------------------------
    // TEST 1: BUG-10 pre-sync CONFIG_FALLBACK + STEP 2 mvss_vehicle_photos_doc spec & sync
    // -------------------------------------------------------------------------
    console.log('--- TEST 1: CONFIG_FALLBACK pre-sync, mvss_vehicle_photos_doc spec & template count fix (BUG-08, BUG-10) ---');
    const preSyncSpec = waService.resolveTemplateSpec('mvss_invoice_generated');
    assert.strictEqual(preSyncSpec.status, 'CONFIG_FALLBACK', 'Pre-live-sync fallback must be CONFIG_FALLBACK');

    const docTplSpec = waService.CANONICAL_TEMPLATES.mvss_vehicle_photos_doc;
    assert(docTplSpec, 'mvss_vehicle_photos_doc must be defined');
    assert.strictEqual(docTplSpec.category, 'UTILITY');
    assert.strictEqual(docTplSpec.language, 'en');
    assert.strictEqual(docTplSpec.headerFormat, 'DOCUMENT');
    assert.strictEqual(docTplSpec.paramCount, 3);
    assert.strictEqual(docTplSpec.components[2].text, 'MVSS Automobiles');

    const regDocRes = await waService.createVehiclePhotosDocTemplate(axios);
    assert.strictEqual(regDocRes.success, true, 'createVehiclePhotosDocTemplate must submit cleanly when missing');
    assert.strictEqual(regDocRes.data.id, 'tmpl_new_doc_1');

    const syncReport = await waService.syncMetaTemplates(axios);
    assert.strictEqual(syncReport.templatesAudit.count, 6, 'BUG-08: count must equal retrieved template count');
    assert.strictEqual(syncReport.templatesAudit.totalCount, 6);
    const serviceRemAudit = syncReport.templatesAudit.automationsAudit.find(a => a.templateName === 'mvss_service_remainder');
    assert.strictEqual(serviceRemAudit.triggerWired, false, 'Unwired templates must report triggerWired=false accurately');
    assert.strictEqual(serviceRemAudit.readyForCustomerDispatch, false, 'Unwired templates must not falsely claim automated dispatch ready');
    console.log('✔ TEST 1 PASSED: Pre-sync CONFIG_FALLBACK, mvss_vehicle_photos_doc submission & accurate telemetry verified.\n');

    // -------------------------------------------------------------------------
    // TEST 2: BUG-01 Feedback Reminder (3 days delay + customAxios=null safety)
    // -------------------------------------------------------------------------
    console.log('--- TEST 2: Feedback Reminder 3-Day Delay & customAxios=null Safety (BUG-01) ---');
    assert.strictEqual(feedbackService.THREE_DAYS_MS, 3 * 24 * 60 * 60 * 1000, 'Default delay must be exactly 3 days');
    let savedReminders = [];
    FeedbackReminder.findOne = async () => null;
    FeedbackReminder.prototype.save = async function () {
      this._id = this._id || `rem_${savedReminders.length + 1}`;
      savedReminders.push(this);
      return this;
    };
    const beforeTs = Date.now();
    const scheduled = await feedbackService.scheduleFeedbackReminder({
      gatePass: {
        _id: 'gp_1',
        gatePassNo: 'GP-TEST-1',
        jobCardNumber: 'MVSS/JC/26-27/188',
        customerName: 'Kushal',
        customerMobile: '918008092742',
        vehicleNumber: 'TS09AF1345'
      }
    });
    const scheduledDiff = scheduled.scheduledAt.getTime() - beforeTs;
    assert(scheduledDiff >= (3 * 24 * 60 * 60 * 1000) - 5000, 'Scheduled timestamp must be >= ~3 days from now');

    const mockRemDoc = {
      _id: 'rem_due_1',
      gatePassId: 'gp_due_1',
      gatePassNo: 'GP-DUE-1',
      customerName: 'Kushal',
      customerMobile: '918008092742',
      vehicleNumber: 'TS09AF1345',
      idempotencyKey: 'feedback_request_gp_due_1',
      status: 'pending',
      save: async function () { return this; }
    };
    FeedbackReminder.find = () => ({ sort: () => ({ limit: async () => [mockRemDoc] }) });
    GatePass.findById = async () => ({ _id: 'gp_due_1', status: 'Issued' });

    const beforePayloads = dispatchedPayloads.length;
    const fbStats = await feedbackService.processPendingFeedbackReminders(null);
    assert.strictEqual(fbStats.sent, 1, 'Explicit null HTTP client must safely fallback to axios without throwing');
    assert.strictEqual(fbStats.failed, 0);
    assert.strictEqual(dispatchedPayloads.length, beforePayloads + 1);
    assert.strictEqual(dispatchedPayloads[dispatchedPayloads.length - 1].payload.template.name, 'mvss_feedback_request');
    console.log('✔ TEST 2 PASSED: Feedback reminder defaults to 3 days & safely handles customAxios=null.\n');

    // -------------------------------------------------------------------------
    // TEST 3: Protected Disabled Automations (Inspection Completed & Work Started) + Enabled Invoice PDF
    // -------------------------------------------------------------------------
    console.log('--- TEST 3: Disabled Automations Blocked & Invoice Automation Enabled ---');
    for (const disabledTpl of ['mvss_inspection_completed', 'mvss_work_started']) {
      assert.strictEqual(waService.isAutomationEnabled(disabledTpl), false, `${disabledTpl} must remain disabled`);
      const skipRes = await waService.sendTemplateMessage({
        to: '918008092742',
        templateName: disabledTpl,
        components: []
      }, axios);
      assert.strictEqual(skipRes.disabled, true, `${disabledTpl} dispatch must be blocked`);
      assert.strictEqual(skipRes.skipped, true);
    }
    assert.strictEqual(waService.isAutomationEnabled('mvss_invoice_generated'), true, 'mvss_invoice_generated must be enabled');
    assert.strictEqual(waService.isAutomationEnabled('mvss_invoice_doc'), true, 'mvss_invoice_doc must be enabled');
    assert.strictEqual(dispatchedPayloads.length, beforePayloads + 1, 'No Meta request may occur for disabled automations');
    console.log('✔ TEST 3 PASSED: Inspection Completed & Work Started remain blocked; Invoice PDF automation enabled.\n');

    // -------------------------------------------------------------------------
    // TEST 4: BUG-02 & STEP 5 Webhook HMAC Security + BUG-04 Retry + BUG-05/06 Estimates
    // -------------------------------------------------------------------------
    console.log('--- TEST 4: Webhook HMAC Security, Estimate Multi-Entry/Lock & Log Retry ---');
    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
    const waRouter = require('../routes/whatsapp');
    app.use('/api/whatsapp', waRouter);

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const adminToken = jwt.sign({ _id: 'u_admin', role: 'Admin', name: 'Admin' }, process.env.JWT_SECRET);

    // 4A. Missing META_WA_APP_SECRET in production must reject with 401
    delete process.env.META_WA_APP_SECRET;
    process.env.NODE_ENV = 'production';
    const unsignedProdRes = await origAxiosPost(`${baseUrl}/api/whatsapp/webhook`, { object: 'whatsapp_business_account', entry: [] }, {
      validateStatus: () => true
    });
    assert.strictEqual(unsignedProdRes.status, 401, 'Unsigned webhook in production without secret must return 401');

    // 4B. Configured META_WA_APP_SECRET: forged fails 401, missing header fails 401, valid passes 200
    process.env.META_WA_APP_SECRET = 'phase11_real_secret_xyz';
    const forgedRes = await origAxiosPost(`${baseUrl}/api/whatsapp/webhook`, { object: 'whatsapp_business_account', entry: [] }, {
      headers: { 'X-Hub-Signature-256': 'sha256=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' },
      validateStatus: () => true
    });
    assert.strictEqual(forgedRes.status, 401, 'Forged HMAC signature must return 401');

    // Valid signature + BUG-06 multi-entry Estimate update + BUG-05 atomic lock test
    const estDoc = {
      _id: 'est_p11_1',
      estimateNo: 'MVSS/EST/26-27/999',
      status: 'Waiting for Approval',
      pdfUrl: 'https://mvss-erp-backend.onrender.com/api/estimates/public/customer-pdf/est_p11_1.pdf',
      whatsappHistory: [
        { _id: 'eh_1', stage: 'STAGE_1_ESTIMATION_READY', messageId: 'wamid.EST_SHARED_1', status: 'sent', recipientPhone: '918008092742' },
        { _id: 'eh_2', stage: 'DOCUMENT_ESTIMATE_PDF', messageId: 'wamid.EST_SHARED_1', status: 'sent', recipientPhone: '918008092742' },
        { _id: 'eh_3', stage: 'DOCUMENT_ESTIMATE_PDF', status: 'pending_session', recipientPhone: '918008092742', sentAt: new Date() }
      ],
      save: async function () { return this; }
    };
    Estimate.updateMany = async () => { throw new Error('force fallback'); };
    Estimate.find = (q) => {
      const list = [estDoc];
      const chain = {
        sort: async () => list,
        then: (res, rej) => Promise.resolve(list).then(res, rej)
      };
      return chain;
    };
    JobCard.find = () => {
      const list = [];
      return { sort: async () => list, then: (res, rej) => Promise.resolve(list).then(res, rej) };
    };

    const signAndPostWebhook = async (payloadObj) => {
      const raw = JSON.stringify(payloadObj);
      const sig = 'sha256=' + crypto.createHmac('sha256', process.env.META_WA_APP_SECRET).update(raw).digest('hex');
      return origAxiosPost(`${baseUrl}/api/whatsapp/webhook`, raw, {
        headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
        validateStatus: () => true
      });
    };

    const validDeliveryHook = await signAndPostWebhook({
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            statuses: [{ id: 'wamid.EST_SHARED_1', status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }]
          }
        }]
      }]
    });
    assert.strictEqual(validDeliveryHook.status, 200, 'Valid HMAC signed webhook must pass 200');
    assert.strictEqual(estDoc.whatsappHistory[0].status, 'delivered', 'STAGE_1 must update to delivered');
    assert.strictEqual(estDoc.whatsappHistory[1].status, 'delivered', 'BUG-06: DOCUMENT_ESTIMATE_PDF sibling entry must ALSO update to delivered');

    // Concurrent queued Estimate reply release -> BUG-05 atomic lock guarantees single dispatch
    await Promise.all([
      signAndPostWebhook({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: { metadata: { phone_number_id: '1372086429332074' }, messages: [{ id: 'wamid.IN_EST_1', from: '918008092742', type: 'text', text: { body: 'Send PDF' } }] } }] }]
      }),
      signAndPostWebhook({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: { metadata: { phone_number_id: '1372086429332074' }, messages: [{ id: 'wamid.IN_EST_2', from: '918008092742', type: 'text', text: { body: 'Send PDF' } }] } }] }]
      })
    ]);
    const estAutoDocs = dispatchedPayloads.filter(d => d.payload.type === 'document' && d.payload.document?.caption?.includes('MVSS/EST/26-27/999'));
    assert.strictEqual(estAutoDocs.length, 1, 'BUG-05: Concurrent queued Estimate PDF reply must trigger exactly 1 dispatch');

    // 4C. BUG-04 Log Retry tests
    const logMissingComp = {
      _id: 'log_missing_comp',
      recipientName: 'Kushal',
      recipientPhone: '918008092742',
      templateName: 'mvss_job_card_created',
      messageType: 'template',
      status: 'failed',
      attempts: 1,
      components: [],
      save: async function () { return this; }
    };
    logsById.set(logMissingComp._id, logMissingComp);
    const retryMissingCompRes = await origAxiosPost(`${baseUrl}/api/whatsapp/logs/${logMissingComp._id}/retry`, {}, {
      headers: { Authorization: `Bearer ${adminToken}` },
      validateStatus: () => true
    });
    assert.strictEqual(retryMissingCompRes.status, 400, 'Retry of legacy log missing components must fail cleanly with 400');
    assert.strictEqual(retryMissingCompRes.data.missingComponents, true);

    const logDocFailed = {
      _id: 'log_doc_retry',
      recipientName: 'Kushal',
      recipientPhone: '918008092742',
      templateName: 'document_attachment',
      messageType: 'document',
      pdfUrl: 'https://mvss-erp-backend.onrender.com/api/jobcards/photo/test_pdf_1',
      metadata: { filename: 'MVSS_JC_188_Vehicle_Photos.pdf' },
      caption: 'Vehicle photos',
      status: 'failed',
      attempts: 1,
      save: async function () { return this; }
    };
    logsById.set(logDocFailed._id, logDocFailed);
    const retryDocRes = await origAxiosPost(`${baseUrl}/api/whatsapp/logs/${logDocFailed._id}/retry`, {}, {
      headers: { Authorization: `Bearer ${adminToken}` },
      validateStatus: () => true
    });
    assert.strictEqual(retryDocRes.status, 200, 'BUG-04: Failed document log retry must succeed via sendDocumentMessage');
    assert.strictEqual(logDocFailed.status, 'sent');

    // -------------------------------------------------------------------------
    // TEST 5: Expired 24h Session -> Approved mvss_vehicle_photos_doc PDF Flow & 8 Granular Statuses
    // -------------------------------------------------------------------------
    console.log('--- TEST 5: Expired 24h Window Approved Document-Header PDF Flow & Granular Tracking Statuses ---');
    // Ensure 24-hour customer session is expired for TEST 5 (older than 25h inbound)
    for (const log of logsById.values()) {
      if (log.direction === 'inbound') {
        log.createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
      }
    }
    const tinyJpegBuf = Buffer.from(
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
      'base64'
    );
    const sampleImgPath = path.join(__dirname, 'tmp_p11_photo.jpg');
    fs.writeFileSync(sampleImgPath, tinyJpegBuf);

    const jobcardsRouter = require('../routes/jobcards');
    const jcApp = express();
    jcApp.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
    jcApp.use('/api/jobcards', jobcardsRouter);
    jcApp.use('/api/whatsapp', waRouter);
    jcApp.get('/api/jobcards/uploads/:f', (_req, res) => res.sendFile(sampleImgPath));

    const jcServer = http.createServer(jcApp);
    await new Promise(resolve => jcServer.listen(0, '127.0.0.1', resolve));
    const jcPort = jcServer.address().port;
    const jcBaseUrl = `http://127.0.0.1:${jcPort}`;

    const p11Jc = {
      _id: 'jc_p11_doc_1',
      jobCardNo: 'MVSS/JC/26-27/901',
      customerId: { _id: 'c_p11', name: 'Kushal Test', mobile: '+91 8008092742' },
      vehicleId: { _id: 'v_p11', vehicleNumber: 'TS09AF1345' },
      photos: [
        { _id: 'p_1', url: `${jcBaseUrl}/api/jobcards/uploads/tmp_p11_photo.jpg`, photoType: 'Front' },
        { _id: 'p_2', url: `${jcBaseUrl}/api/jobcards/uploads/tmp_p11_photo.jpg`, photoType: 'Rear' }
      ],
      whatsappHistory: [],
      save: async function () { return this; }
    };
    p11Jc.whatsappHistory.id = (hid) => p11Jc.whatsappHistory.find(h => String(h._id) === String(hid));

    JobCard.findById = () => {
      const ch = { populate: () => ch, lean: () => Promise.resolve(p11Jc), then: (res, rej) => Promise.resolve(p11Jc).then(res, rej) };
      return ch;
    };
    JobCard.find = (q) => {
      const list = q?.$or ? [p11Jc] : [];
      return { sort: async () => list, then: (res, rej) => Promise.resolve(list).then(res, rej) };
    };

    try {
      const sendDocTmplRes = await origAxiosPost(`${jcBaseUrl}/api/jobcards/send-whatsapp-photos`, {
        jobCardId: p11Jc._id,
        photoIds: ['p_1', 'p_2'],
        action: 'send_doc_template'
      }, { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true });

      assert.strictEqual(sendDocTmplRes.status, 200, 'Approved mvss_vehicle_photos_doc must send without customer reply');
      assert.strictEqual(sendDocTmplRes.data.status, 'accepted');
      assert.strictEqual(sendDocTmplRes.data.trackingStatus, 'SUBMITTED', 'Initial API accept must be SUBMITTED (never DELIVERED)');
      assert.strictEqual(sendDocTmplRes.data.templateName, 'mvss_vehicle_photos_doc');
      assert.strictEqual(sendDocTmplRes.data.pdfPageCount, 2);

      const lastMsg = dispatchedPayloads[dispatchedPayloads.length - 1].payload;
      assert.strictEqual(lastMsg.type, 'template');
      assert.strictEqual(lastMsg.template.name, 'mvss_vehicle_photos_doc');
      assert.strictEqual(lastMsg.template.components[0].type, 'header');
      assert.strictEqual(lastMsg.template.components[0].parameters[0].type, 'document');
      assert(lastMsg.template.components[0].parameters[0].document.id, 'Must attach uploaded Meta mediaId in HEADER');
      assert.strictEqual(lastMsg.template.components[1].parameters.length, 3, 'Must pass 3 body parameters');

      // Verify granular status webhook progression: SENT -> DELIVERED -> READ
      const sentWamid = sendDocTmplRes.data.messageId;
      for (const [hookStatus, expectedTracking] of [['sent', 'SENT'], ['delivered', 'DELIVERED'], ['read', 'READ']]) {
        const raw = JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [{ changes: [{ value: { metadata: { phone_number_id: '1372086429332074' }, statuses: [{ id: sentWamid, status: hookStatus, timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }]
        });
        const sig = 'sha256=' + crypto.createHmac('sha256', process.env.META_WA_APP_SECRET).update(raw).digest('hex');
        const hRes = await origAxiosPost(`${jcBaseUrl}/api/whatsapp/webhook`, raw, {
          headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
          validateStatus: () => true
        });
        assert.strictEqual(hRes.status, 200);
        assert.strictEqual(p11Jc.whatsappHistory[0].trackingStatus, expectedTracking, `Webhook '${hookStatus}' must update trackingStatus to '${expectedTracking}'`);
      }

      // Verify duplicate protection prevents re-send
      const dupDocRes = await origAxiosPost(`${jcBaseUrl}/api/jobcards/send-whatsapp-photos`, {
        jobCardId: p11Jc._id,
        photoIds: ['p_1', 'p_2'],
        action: 'send_doc_template'
      }, { headers: { Authorization: `Bearer ${adminToken}` } });
      assert.strictEqual(dupDocRes.data.duplicatePrevented, true, 'Duplicate doc-template dispatch must be prevented');

      // TEST 6: Invoice PDF Document-Header Template & Automatic/Manual Delivery + Webhook Sync
      console.log('--- TEST 6: Invoice PDF Document-Header WhatsApp Dispatch & Webhook Sync ---');
      const createInvDocRes = await waService.createInvoiceDocTemplate(axios);
      assert.strictEqual(createInvDocRes.success, true, 'createInvoiceDocTemplate must succeed');
      const invRouter = require('../routes/invoices');
      jcApp.use('/api/invoices', invRouter);

      const mockInvDoc = {
        _id: 'inv_p11_1',
        invoiceNo: 'MVSS/INV/26-27/901',
        jobCardId: p11Jc._id,
        customerId: p11Jc.customerId._id,
        vehicleId: p11Jc.vehicleId._id,
        date: new Date(),
        parts: [{ name: 'Oil Filter', hsnCode: '8421', qty: 1, rate: 500, gstPercent: 18, amount: 500, gstAmount: 90, total: 590 }],
        labour: [],
        gstDetails: { isInterstate: false },
        totals: { partsTotal: 500, labourTotal: 0, gstTotal: 90, grandTotal: 590, roundedGrandTotal: 590, discount: 0 },
        grandTotalWords: 'Rupees Five Hundred Ninety Only',
        status: 'Finalized',
        paymentStatus: 'Paid',
        whatsappHistory: [],
        revisionHistory: [],
        save: async function () { return this; }
      };
      const Customer = require('../models/Customer');
      const Vehicle = require('../models/Vehicle');
      const AuditLog = require('../models/AuditLog');
      const origInvFindById = Invoice.findById;
      const origInvUpdateMany = Invoice.updateMany;
      const origInvFind = Invoice.find;
      const origCustFindById = Customer.findById;
      const origVehFindById = Vehicle.findById;
      const origAuditCreate = AuditLog.create;
      try {
        Invoice.findById = () => ({ lean: async () => mockInvDoc, then: (res, rej) => Promise.resolve(mockInvDoc).then(res, rej) });
        Customer.findById = () => ({ lean: async () => p11Jc.customerId });
        Vehicle.findById = () => ({ lean: async () => p11Jc.vehicleId });
        AuditLog.create = async () => ({});
        Invoice.updateMany = async () => { throw new Error('Test fallback arrayFilters'); };
        Invoice.find = async (q) => (q?.['whatsappHistory.messageId'] ? [mockInvDoc] : []);

        const invSendRes = await origAxiosPost(`${jcBaseUrl}/api/invoices/${mockInvDoc._id}/send-whatsapp`, {}, {
          headers: { Authorization: `Bearer ${adminToken}` },
          validateStatus: () => true
        });
        assert.strictEqual(invSendRes.status, 200, 'Invoice PDF WhatsApp send must return 200');
        assert.strictEqual(invSendRes.data.templateName, 'mvss_invoice_doc');
        assert.strictEqual(invSendRes.data.pdfFilename, 'MVSS_Invoice_MVSS_INV_26-27_901.pdf');
        assert(invSendRes.data.messageId, 'Invoice send must return wamid');
        assert.strictEqual(mockInvDoc.whatsappHistory.length, 1);
        assert.strictEqual(mockInvDoc.whatsappHistory[0].trackingStatus, 'SUBMITTED');

        const invPayload = dispatchedPayloads[dispatchedPayloads.length - 1].payload;
        assert.strictEqual(invPayload.template.name, 'mvss_invoice_doc');
        assert.strictEqual(invPayload.template.components[0].type, 'header');
        assert.strictEqual(invPayload.template.components[0].parameters[0].type, 'document');
        assert(invPayload.template.components[0].parameters[0].document.id, 'Invoice template must attach Meta mediaId');
        assert.strictEqual(invPayload.template.components[1].parameters.length, 5, 'mvss_invoice_doc must pass 5 body parameters');

        // Duplicate send without force must return alreadySent
        const dupInvRes = await origAxiosPost(`${jcBaseUrl}/api/invoices/${mockInvDoc._id}/send-whatsapp`, {}, {
          headers: { Authorization: `Bearer ${adminToken}` }
        });
        assert.strictEqual(dupInvRes.data.alreadySent, true, 'Duplicate Invoice PDF dispatch without force must skip cleanly');

        // Webhook delivered/read updates Invoice.whatsappHistory cleanly
        for (const [hookStatus, expectedTracking] of [['delivered', 'DELIVERED'], ['read', 'READ']]) {
          const raw = JSON.stringify({
            object: 'whatsapp_business_account',
            entry: [{ changes: [{ value: { metadata: { phone_number_id: '1372086429332074' }, statuses: [{ id: invSendRes.data.messageId, status: hookStatus, timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }]
          });
          const sig = 'sha256=' + crypto.createHmac('sha256', process.env.META_WA_APP_SECRET).update(raw).digest('hex');
          const whRes = await origAxiosPost(`${jcBaseUrl}/api/whatsapp/webhook`, raw, {
            headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }
          });
          assert.strictEqual(whRes.status, 200);
          assert.strictEqual(mockInvDoc.whatsappHistory[0].status, hookStatus);
          assert.strictEqual(mockInvDoc.whatsappHistory[0].trackingStatus, expectedTracking);
        }
        console.log('✔ TEST 6 PASSED: mvss_invoice_doc template, PDF attachment, duplicate guard & webhook sync passed.\n');
      } finally {
        Invoice.findById = origInvFindById;
        Invoice.updateMany = origInvUpdateMany;
        Invoice.find = origInvFind;
        Customer.findById = origCustFindById;
        Vehicle.findById = origVehFindById;
        AuditLog.create = origAuditCreate;
      }
    } finally {
      if (fs.existsSync(sampleImgPath)) fs.unlinkSync(sampleImgPath);
      jcServer.close();
      server.close();
    }

    console.log('✔ TEST 5 PASSED: Expired-24h approved mvss_vehicle_photos_doc flow, media header, granular tracking & duplicate guard passed.\n');
    console.log('ALL PHASE 11 VERIFICATION TESTS PASSED CLEANLY.');
  } finally {
    axios.post = origAxiosPost;
    axios.get = origAxiosGet;
    global.fetch = origFetch;
  }
}

runTests().catch(err => {
  console.error('❌ Phase 11 Test failure:', err);
  process.exit(1);
});

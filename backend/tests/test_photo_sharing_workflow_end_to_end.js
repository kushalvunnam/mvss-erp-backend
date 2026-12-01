const assert = require('assert');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const axios = require('axios');
const jwt = require('jsonwebtoken');

// Ensure test environment variables
process.env.META_WA_ACCESS_TOKEN = process.env.META_WA_ACCESS_TOKEN || 'mock_test_token_wa_photo_123';
process.env.META_WA_PHONE_NUMBER_ID = '1372086429332074';
process.env.META_WA_BUSINESS_ACCOUNT_ID = '1185500474138946';
process.env.WHATSAPP_BUSINESS_PHONE = '919177177509';
process.env.JWT_SECRET = 'autoworkshop_secret_key_123';
process.env.META_WA_APP_SECRET = 'test_app_secret_for_webhook_hmac';

// Intercept axios calls to Meta Graph API and test CDN image URLs
const originalPost = axios.post;
const originalGet = axios.get;
const originalHead = axios.head;
let mockWamidCounter = 1000;
let simulateMeta133010 = false;
const capturedMetaPayloads = [];

axios.post = async function(url, data, config) {
  if (typeof url === 'string' && url.includes('graph.facebook.com')) {
    if (simulateMeta133010 && url.includes('/messages')) {
      const err = new Error('Request failed with status code 400');
      err.response = {
        status: 400,
        data: {
          error: {
            message: '(#133010) Account not registered',
            type: 'OAuthException',
            code: 133010,
            fbtrace_id: 'TEST_TRACE_133010'
          }
        }
      };
      throw err;
    }
    capturedMetaPayloads.push({ url, data });
    if (url.includes('/media')) {
      return { status: 200, data: { id: `media.TEST_${++mockWamidCounter}` } };
    }
    mockWamidCounter++;
    return {
      status: 200,
      data: {
        messaging_product: 'whatsapp',
        contacts: [{ input: data?.to || '919866316790', wa_id: data?.to || '919866316790' }],
        messages: [{ id: `wamid.TEST_META_${mockWamidCounter}` }]
      }
    };
  }
  return originalPost.apply(this, arguments);
};

axios.head = async function(url, config) {
  if (typeof url === 'string' && url.includes('storage.mvssautomobiles.com')) {
    if (url.includes('missing_404')) {
      return { status: 404, headers: {} };
    }
    return { status: 200, headers: { 'content-type': 'image/jpeg' } };
  }
  return originalHead.apply(this, arguments);
};

// Intercept global fetch for uploadMediaToMeta
const originalFetch = global.fetch;
global.fetch = async function(url, opts) {
  if (typeof url === 'string' && url.includes('graph.facebook.com') && url.includes('/media')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: `media.TEST_UPLOAD_${++mockWamidCounter}` })
    };
  }
  return originalFetch.apply(this, arguments);
};

axios.get = async function(url, config) {
  if (typeof url === 'string' && url.includes('graph.facebook.com')) {
    if (url.includes('/phone_numbers')) {
      return {
        status: 200,
        data: {
          data: [{
            id: '1372086429332074',
            display_phone_number: '+91 91771 77509',
            verified_name: 'MVSS Automobiles',
            code_verification_status: 'VERIFIED',
            quality_rating: 'GREEN'
          }]
        }
      };
    }
    if (url.includes('/message_templates')) {
      return {
        status: 200,
        data: {
          data: [
            {
              name: 'mvss_vehicle_photos_available',
              status: 'APPROVED',
              language: 'en',
              category: 'UTILITY',
              components: [
                {
                  type: 'BODY',
                  text: 'Dear {{1}},\n\nMVSS Automobiles has vehicle inspection/service photos available for your vehicle {{2}}.\n\nJob Card No: {{3}}.\n\nPlease reply to this message to receive your vehicle photos.\n\nThank you,\nMVSS Automobiles.'
                }
              ]
            }
          ]
        }
      };
    }
    if (url.includes('/me/permissions')) {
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
    return {
      status: 200,
      data: {
        id: '1185500474138946',
        name: 'MVSS Automobiles',
        display_phone_number: '+91 91771 77509',
        verified_name: 'MVSS Automobiles',
        code_verification_status: 'VERIFIED',
        quality_rating: 'GREEN'
      }
    };
  }
  return originalGet.apply(this, arguments);
};

const User = require('../models/User');
User.findOne = function() {
  return {
    select: () => ({
      lean: async () => ({
        _id: '6a55f477693cff6ff3ac6dde',
        name: 'System Admin',
        role: 'Admin',
        active: true
      })
    })
  };
};

const AuditLog = require('../models/AuditLog');
AuditLog.create = async () => ({});

const FeedbackReminder = require('../models/FeedbackReminder');
FeedbackReminder.findOne = () => makeQueryChain(null);
FeedbackReminder.find = () => makeQueryChain([]);

const Estimate = require('../models/Estimate');
Estimate.findOne = () => makeQueryChain(null);
Estimate.find = () => makeQueryChain([]);
Estimate.updateMany = async () => ({ modifiedCount: 0 });

const Customer = require('../models/Customer');
Customer.findOne = () => makeQueryChain(null);
Customer.findById = () => makeQueryChain(null);

const gridfs = require('../utils/gridfs');
const missingGridFsIds = new Set(['6b0d00000000000000000404']);
gridfs.photoExists = async function(fileId) {
  if (missingGridFsIds.has(String(fileId))) return null;
  return { _id: fileId, filename: `gridfs_${fileId}.jpg`, contentType: 'image/jpeg', length: 2048 };
};
gridfs.downloadPhotoStream = function(fileId) {
  const { Readable } = require('stream');
  return Readable.from([Buffer.from('mock_image_binary_data')]);
};

const {
  dynamicTemplateMap,
  pendingTemplateMap,
  rejectedTemplateMap,
  getPhotoTemplateStatus,
  getEffectiveSenderPhone,
  getEffectivePhoneNumberId,
  getEffectiveWabaId
} = require('../services/whatsappService');

const JobCard = require('../models/JobCard');
const WhatsAppLog = require('../models/WhatsAppLog');
const jobcardsRoute = require('../routes/jobcards');
const whatsappRoute = require('../routes/whatsapp');

// Mock in-memory database stores
const inMemoryJobCards = new Map();
const inMemoryLogs = new Map();

// Stub Mongoose Model methods for testing without remote network dependency
function makeQueryChain(result) {
  const obj = {
    populate: function() { return this; },
    sort: function() { return this; },
    lean: function() { return this; },
    select: function() { return this; },
    then: function(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    catch: function(reject) { return Promise.resolve(result).catch(reject); }
  };
  return obj;
}

JobCard.findById = function(id) {
  return makeQueryChain(inMemoryJobCards.get(String(id)) || null);
};
JobCard.findOne = function(query) {
  let found = null;
  for (const jc of inMemoryJobCards.values()) {
    if (query._id && String(jc._id) === String(query._id)) { found = jc; break; }
    if (query.jobCardNo && jc.jobCardNo === query.jobCardNo) { found = jc; break; }
    if (query['whatsappHistory.items.messageId']) {
      const targetWamid = query['whatsappHistory.items.messageId'];
      const hasWamid = (jc.whatsappHistory || []).some(h => 
        (h.items || []).some(it => it.messageId === targetWamid)
      );
      if (hasWamid) { found = jc; break; }
    }
    if (query['whatsappHistory.messageIds']) {
      const targetWamid = query['whatsappHistory.messageIds'];
      const hasWamid = (jc.whatsappHistory || []).some(h => 
        (h.messageIds || []).includes(targetWamid)
      );
      if (hasWamid) { found = jc; break; }
    }
    if (query['whatsappHistory.messageId']) {
      const targetWamid = query['whatsappHistory.messageId'];
      const hasWamid = (jc.whatsappHistory || []).some(h => h.messageId === targetWamid);
      if (hasWamid) { found = jc; break; }
    }
    if (query.$or) {
      for (const cond of query.$or) {
        if (cond['whatsappHistory.items.messageId']) {
          const targetWamid = cond['whatsappHistory.items.messageId'];
          const has = (jc.whatsappHistory || []).some(h => (h.items || []).some(it => it.messageId === targetWamid));
          if (has) { found = jc; break; }
        }
        if (cond['whatsappHistory.messageIds']) {
          const targetWamid = cond['whatsappHistory.messageIds'];
          const has = (jc.whatsappHistory || []).some(h => (h.messageIds || []).includes(targetWamid));
          if (has) { found = jc; break; }
        }
        if (cond['whatsappHistory.messageId']) {
          const targetWamid = cond['whatsappHistory.messageId'];
          const has = (jc.whatsappHistory || []).some(h => h.messageId === targetWamid);
          if (has) { found = jc; break; }
        }
      }
      if (found) break;
    }
  }
  return makeQueryChain(found);
};
JobCard.find = function(query) {
  const results = [];
  for (const jc of inMemoryJobCards.values()) {
    if (query['whatsappHistory']?.$elemMatch) {
      const match = query['whatsappHistory'].$elemMatch;
      const hasMatch = (jc.whatsappHistory || []).some(h => {
        let ok = true;
        if (match.stage && h.stage !== match.stage) ok = false;
        if (match.status && h.status !== match.status) ok = false;
        return ok;
      });
      if (hasMatch) results.push(jc);
    } else if (query.$or) {
      let matched = false;
      for (const cond of query.$or) {
        if (cond['whatsappHistory.items.messageId']) {
          const targetWamid = cond['whatsappHistory.items.messageId'];
          if ((jc.whatsappHistory || []).some(h => (h.items || []).some(it => it.messageId === targetWamid))) matched = true;
        }
        if (cond['whatsappHistory.messageIds']) {
          const targetWamid = cond['whatsappHistory.messageIds'];
          if ((jc.whatsappHistory || []).some(h => (h.messageIds || []).includes(targetWamid))) matched = true;
        }
        if (cond['whatsappHistory.messageId']) {
          const targetWamid = cond['whatsappHistory.messageId'];
          if ((jc.whatsappHistory || []).some(h => h.messageId === targetWamid)) matched = true;
        }
      }
      if (matched) results.push(jc);
    }
  }
  return makeQueryChain(results);
};

WhatsAppLog.findOne = function(query) {
  let doc = null;
  if (query.messageId) {
    for (const log of inMemoryLogs.values()) {
      if (log.messageId === query.messageId) { doc = log; break; }
    }
  } else if (query.idempotencyKey) {
    doc = inMemoryLogs.get(query.idempotencyKey) || null;
  } else if (query.direction === 'inbound') {
    const phones = query.recipientPhone?.$in || [query.recipientPhone];
    for (const log of inMemoryLogs.values()) {
      if (log.direction === 'inbound' && phones.some(p => p && (log.recipientPhone === p || String(log.recipientPhone).includes(p)))) {
        doc = log;
        break;
      }
    }
  }
  return makeQueryChain(doc);
};
WhatsAppLog.findOneAndUpdate = async function(query, update, options) {
  const key = query.idempotencyKey || query.messageId;
  let doc = key ? inMemoryLogs.get(key) : null;
  if (!doc) {
    doc = { ...(update.$setOnInsert || {}), ...(update.$set || {}) };
    if (key) inMemoryLogs.set(key, doc);
  } else {
    if (update.$set) Object.assign(doc, update.$set);
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        doc[k] = (doc[k] || 0) + v;
      }
    }
  }
  return doc;
};

// Create mock JobCard factory (supports 4 photos including GridFS ObjectId URLs)
function createMockJobCard(id, jobCardNo, customerPhone, customerName = 'Kushal Vunnam') {
  const jc = {
    _id: id,
    jobCardNo,
    customerDetails: {
      name: customerName,
      mobile: customerPhone
    },
    vehicleDetails: {
      vehicleNumber: 'TS09EA1234'
    },
    photos: [
      {
        _id: `photo_1_${id}`,
        url: '/api/jobcards/photo/6b0d168aa416a9d80cbd82b6',
        publicId: '6b0d168aa416a9d80cbd82b6',
        photoType: 'Before Repair',
        originalName: 'front_bumper.jpg'
      },
      {
        _id: `photo_2_${id}`,
        url: 'https://mvss-erp-backend.onrender.com/api/jobcards/photo/6b0d168ba416a9d80cbd82c0',
        publicId: '6b0d168ba416a9d80cbd82c0',
        photoType: 'Damage',
        originalName: 'side_scratch.jpg'
      },
      {
        _id: `photo_3_${id}`,
        url: `https://storage.mvssautomobiles.com/photos/jc_${id}_rear.jpg`,
        photoType: 'After Repair',
        originalName: 'rear_tailgate.jpg'
      },
      {
        _id: `photo_4_${id}`,
        url: '/api/jobcards/photo/6b0d168ba416a9d80cbd82cb',
        publicId: '6b0d168ba416a9d80cbd82cb',
        photoType: 'During Repair',
        originalName: 'engine_bay.jpg'
      }
    ],
    whatsappHistory: [],
    save: async function() {
      inMemoryJobCards.set(String(this._id), this);
      return this;
    },
    toObject: function() {
      return JSON.parse(JSON.stringify(this));
    }
  };
  inMemoryJobCards.set(String(id), jc);
  return jc;
}

// Helper to sign webhook payload with HMAC-SHA256
function signWebhookPayload(payloadObj) {
  const raw = JSON.stringify(payloadObj);
  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.META_WA_APP_SECRET).update(raw).digest('hex');
  return { raw, sig };
}

async function postSignedWebhook(baseUrl, payloadObj) {
  const { raw, sig } = signWebhookPayload(payloadObj);
  return axios.post(`${baseUrl}/api/whatsapp/webhook`, raw, {
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': sig
    },
    validateStatus: () => true
  });
}

// Setup Express test application (with rawBody capture for signature check)
const app = express();
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use('/api/jobcards', jobcardsRoute);
app.use('/api/whatsapp', whatsappRoute);

const adminToken = jwt.sign(
  { _id: '6a55f477693cff6ff3ac6dde', role: 'Admin', name: 'System Admin' },
  process.env.JWT_SECRET
);

async function runTestSuite() {
  console.log('================================================================================');
  console.log('  TEST SUITE: MVSS ERP JOB CARD WHATSAPP PHOTO SHARING END-TO-END');
  console.log('  Testing Requirements A through G: Queueing, Approvals, Webhook, Retry & Security');
  console.log('================================================================================\n');

  // Verify Sender & WABA configuration
  assert.strictEqual(getEffectiveSenderPhone(), '919177177509', 'Sender must be official 919177177509');
  assert.strictEqual(getEffectivePhoneNumberId(), '1372086429332074', 'Phone Number ID must be 1372086429332074');
  assert.strictEqual(getEffectiveWabaId(), '1185500474138946', 'WABA ID must be 1185500474138946');
  console.log('✔ Official Sender (+91 91771 77509), Phone ID (1372086429332074), and WABA (1185500474138946) verified.\n');

  // Start test server on local port
  const server = await new Promise(resolve => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // ---------------------------------------------------------------------------
    // TEST A: Expired session + approved template
    // ---------------------------------------------------------------------------
    console.log('--- TEST A: Expired session + approved template ---');
    dynamicTemplateMap.set('mvss_vehicle_photos_available', {
      name: 'mvss_vehicle_photos_available',
      language: 'en',
      status: 'APPROVED',
      paramCount: 3
    });
    pendingTemplateMap.delete('mvss_vehicle_photos_available');
    rejectedTemplateMap.delete('mvss_vehicle_photos_available');

    const tmplStatus = getPhotoTemplateStatus();
    assert.strictEqual(tmplStatus.status, 'APPROVED', 'Template status must be APPROVED');
    assert.strictEqual(tmplStatus.approved, true, 'Template approved flag must be true');

    const jcA = createMockJobCard('jc_test_A_001', 'MVSS/JC/26-27/101', '919866316790');
    
    const resA = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcA._id,
      photoIds: [jcA.photos[0]._id, jcA.photos[1]._id],
      phone: '919866316790',
      action: 'send_template_and_queue',
      customMessage: 'Please find vehicle photos for repair inspection.'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` },
      validateStatus: () => true
    });

    assert.strictEqual(resA.status, 200, 'Queueing with approved template must return 200');
    assert.strictEqual(resA.data.status, 'pending_session', 'Queue status must be pending_session (not delivered)');
    assert.strictEqual(resA.data.whatsappHistory.length, 1, 'JobCard must have exactly 1 history entry');

    const queueEntryA = resA.data.whatsappHistory[0];
    assert.strictEqual(queueEntryA.status, 'pending_session', 'History entry status must be pending_session');
    assert.strictEqual(queueEntryA.templateStatus, 'accepted', 'Template status must be accepted');
    assert.strictEqual(queueEntryA.vehicleNumber, 'TS09EA1234', 'Vehicle reg must be persisted');
    assert.strictEqual(queueEntryA.jobCardNo, 'MVSS/JC/26-27/101', 'Job Card no must be persisted');
    assert.strictEqual(queueEntryA.photoCount, 2, 'Must record 2 queued photos');
    assert.strictEqual(queueEntryA.items.length, 2, 'Must record 2 individual photo tracking items');
    assert.strictEqual(queueEntryA.items[0].status, 'waiting_customer_reply', 'Individual photo status must be waiting_customer_reply');
    assert.strictEqual(queueEntryA.customerReplied, false, 'customerReplied must be false initially');

    // Verify template delivered webhook updates templateStatus WITHOUT overwriting pending_session
    const tmplDeliveredResA = await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            statuses: [{
              id: queueEntryA.templateMessageId,
              status: 'delivered',
              timestamp: String(Math.floor(Date.now() / 1000))
            }]
          }
        }]
      }]
    });
    assert.strictEqual(tmplDeliveredResA.status, 200);
    const afterTmplDeliveredA = await JobCard.findById(jcA._id);
    assert.strictEqual(afterTmplDeliveredA.whatsappHistory[0].templateStatus, 'delivered', 'templateStatus must update to delivered');
    assert.strictEqual(afterTmplDeliveredA.whatsappHistory[0].status, 'pending_session', 'Photo queue status must REMAIN pending_session until customer replies!');

    // Verify invalid webhook signature is rejected with HTTP 401
    const badSigRes = await axios.post(`${baseUrl}/api/whatsapp/webhook`, { object: 'whatsapp_business_account', entry: [] }, {
      headers: { 'X-Hub-Signature-256': 'sha256=deadbeef' },
      validateStatus: () => true
    });
    assert.strictEqual(badSigRes.status, 401, 'Invalid webhook signature must return 401');
    console.log('✔ TEST A PASSED: Expired session + approved template persisted queue, preserved pending_session on template delivery, and enforced webhook signature.\n');

    // ---------------------------------------------------------------------------
    // TEST B: Expired session + pending template + durable queue on 133010 failure
    // ---------------------------------------------------------------------------
    console.log('--- TEST B: Expired session + pending template & durable queue preservation on 133010 ---');
    dynamicTemplateMap.delete('mvss_vehicle_photos_available');
    pendingTemplateMap.set('mvss_vehicle_photos_available', {
      name: 'mvss_vehicle_photos_available',
      language: 'en',
      status: 'PENDING',
      paramCount: 3
    });

    const tmplStatusB = getPhotoTemplateStatus();
    assert.strictEqual(tmplStatusB.status, 'PENDING');
    assert.strictEqual(tmplStatusB.approved, false);
    assert.strictEqual(tmplStatusB.canSend, false);

    const jcB = createMockJobCard('jc_test_B_002', 'MVSS/JC/26-27/102', '919866316790');

    const resB = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcB._id,
      photoIds: [jcB.photos[0]._id],
      phone: '919866316790',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` },
      validateStatus: () => true
    });

    assert.strictEqual(resB.status, 400, 'Must reject with 400 when template is PENDING');
    assert.strictEqual(resB.data.success, false);
    assert.strictEqual(resB.data.templateStatus, 'PENDING');
    assert(resB.data.error.includes('pending Meta approval'), 'Error must state template is pending Meta approval');

    // Now test APPROVED template with Meta returning 133010 -> queue MUST be preserved in MongoDB!
    dynamicTemplateMap.set('mvss_vehicle_photos_available', {
      name: 'mvss_vehicle_photos_available',
      language: 'en',
      status: 'APPROVED',
      paramCount: 3
    });
    pendingTemplateMap.delete('mvss_vehicle_photos_available');
    simulateMeta133010 = true;
    const resB2 = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcB._id,
      photoIds: [jcB.photos[0]._id, jcB.photos[1]._id],
      phone: '919866316790',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` },
      validateStatus: () => true
    });
    simulateMeta133010 = false;
    assert.strictEqual(resB2.status, 400, 'Must return 400 when Meta rejects with 133010');
    assert.strictEqual(resB2.data.queuePreserved, true, 'Must report queuePreserved: true');
    assert(resB2.data.error.includes('133010'), 'Must expose exact Meta 133010 error');
    const persistedJcB = await JobCard.findById(jcB._id);
    assert.strictEqual(persistedJcB.whatsappHistory.length, 1, 'Queue entry must be persisted even on template error');
    assert.strictEqual(persistedJcB.whatsappHistory[0].templateStatus, 'failed', 'templateStatus must be failed');
    assert.strictEqual(persistedJcB.whatsappHistory[0].items[0].status, 'waiting_customer_reply', 'Photos must NOT be marked sent');
    console.log('✔ TEST B PASSED: Pending template blocked cleanly, and Meta 133010 error preserved durable queue without marking photos sent.\n');

    // ---------------------------------------------------------------------------
    // TEST C: Customer replies and one GridFS photo is delivered
    // ---------------------------------------------------------------------------
    console.log('--- TEST C: Customer replies and one GridFS photo is delivered ---');
    const jcC = createMockJobCard('jc_test_C_003', 'MVSS/JC/26-27/103', '919908128479');
    
    // Queue 1 photo for jcC (stored in GridFS /api/jobcards/photo/...)
    await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcC._id,
      photoIds: [jcC.photos[0]._id],
      phone: '919908128479',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    // Simulate customer replying via signed WhatsApp inbound webhook
    const incomingMsgIdC = `wamid.INBOUND_${Date.now()}`;
    const webhookReplyResC = await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074', display_phone_number: '+91 91771 77509' },
            messages: [{
              id: incomingMsgIdC,
              from: '919908128479',
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'Please send my vehicle photos' }
            }]
          }
        }]
      }]
    });

    assert.strictEqual(webhookReplyResC.status, 200);

    // Verify JobCard updated to accepted/sent (NOT delivered before webhook)
    const updatedJcC = await JobCard.findById(jcC._id);
    const histEntryC = updatedJcC.whatsappHistory[0];
    assert.strictEqual(histEntryC.customerReplied, true, 'customerReplied must be true');
    assert.strictEqual(histEntryC.status, 'accepted', 'Queue status must transition to accepted upon photo dispatch');
    assert.strictEqual(histEntryC.items[0].status, 'sent', 'Individual photo item status must be sent');
    assert(histEntryC.items[0].caption.includes('TS09EA1234'), 'Caption must include vehicle reg');
    assert(histEntryC.items[0].caption.includes('MVSS/JC/26-27/103'), 'Caption must include Job Card No');
    const photoWamidC = histEntryC.items[0].messageId;
    assert(photoWamidC, 'Dispatched photo must have a wamid');

    // Simulate Meta Delivery Webhook Event for that wamid
    const deliveryWebhookResC = await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074', display_phone_number: '+91 91771 77509' },
            statuses: [{
              id: photoWamidC,
              status: 'delivered',
              timestamp: String(Math.floor(Date.now() / 1000)),
              recipient_id: '919908128479'
            }]
          }
        }]
      }]
    });

    assert.strictEqual(deliveryWebhookResC.status, 200);

    const deliveredJcC = await JobCard.findById(jcC._id);
    const deliveredHistC = deliveredJcC.whatsappHistory[0];
    assert.strictEqual(deliveredHistC.status, 'delivered', 'History entry status must be delivered');
    assert.strictEqual(deliveredHistC.items[0].status, 'delivered', 'Photo item status must be delivered');
    assert(deliveredHistC.deliveredAt, 'deliveredAt timestamp must be recorded');
    assert(deliveredHistC.items[0].deliveredAt, 'Photo item deliveredAt timestamp must be recorded');
    console.log('✔ TEST C PASSED: Customer reply triggered GridFS photo dispatch and delivery webhook marked photo delivered.\n');

    // ---------------------------------------------------------------------------
    // TEST D: Customer replies and 4 selected photos are delivered
    // ---------------------------------------------------------------------------
    console.log('--- TEST D: Customer replies and 4 selected photos are delivered ---');
    const jcD = createMockJobCard('jc_test_D_004', 'MVSS/JC/26-27/104', '919963135676');

    // Queue all 4 photos (mix of relative GridFS, absolute GridFS, external URL)
    await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcD._id,
      photoIds: jcD.photos.map(p => p._id),
      phone: '919963135676',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    // Customer replies
    const incomingMsgIdD = `wamid.INBOUND_D_${Date.now()}`;
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074', display_phone_number: '+91 91771 77509' },
            messages: [{
              id: incomingMsgIdD,
              from: '919963135676',
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'OK' }
            }]
          }
        }]
      }]
    });

    const updatedJcD = await JobCard.findById(jcD._id);
    const histEntryD = updatedJcD.whatsappHistory[0];
    assert.strictEqual(histEntryD.items.length, 4, 'Must have 4 photo items');
    const wamidsD = histEntryD.items.map(it => it.messageId);
    assert(wamidsD.every(Boolean), 'All 4 photos must have wamids');

    // Deliver first 3 photos
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            statuses: [
              { id: wamidsD[0], status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) },
              { id: wamidsD[1], status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) },
              { id: wamidsD[2], status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }
            ]
          }
        }]
      }]
    });

    const partialJcD = await JobCard.findById(jcD._id);
    assert.strictEqual(partialJcD.whatsappHistory[0].items[0].status, 'delivered');
    assert.strictEqual(partialJcD.whatsappHistory[0].items[1].status, 'delivered');
    assert.strictEqual(partialJcD.whatsappHistory[0].items[2].status, 'delivered');
    assert.strictEqual(partialJcD.whatsappHistory[0].items[3].status, 'sent');
    assert.strictEqual(partialJcD.whatsappHistory[0].status, 'sent', 'Parent must NOT be delivered until all 4 are delivered');

    // Deliver photo 4
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            statuses: [
              { id: wamidsD[3], status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }
            ]
          }
        }]
      }]
    });

    const fullJcD = await JobCard.findById(jcD._id);
    assert.strictEqual(fullJcD.whatsappHistory[0].status, 'delivered', 'Parent status must become delivered when all 4 photos delivered');
    assert(fullJcD.whatsappHistory[0].items.every(i => i.status === 'delivered'), 'All 4 items must be delivered');
    console.log('✔ TEST D PASSED: 4 selected photos tracked independently and parent marked delivered when all 4 delivered.\n');

    // ---------------------------------------------------------------------------
    // TEST E: Duplicate webhook event (idempotency)
    // ---------------------------------------------------------------------------
    console.log('--- TEST E: Duplicate webhook event ---');
    const initialSentCount = fullJcD.whatsappHistory[0].items.length;
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            messages: [{
              id: incomingMsgIdD,
              from: '919963135676',
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'OK' }
            }]
          }
        }]
      }]
    });

    const postDupJcD = await JobCard.findById(jcD._id);
    assert.strictEqual(postDupJcD.whatsappHistory[0].items.length, initialSentCount, 'Must not duplicate photo items');
    console.log('✔ TEST E PASSED: Duplicate webhook event ignored cleanly without re-dispatching photos.\n');

    // ---------------------------------------------------------------------------
    // TEST F: Missing image error + Failed photo retry without duplicating delivered photos
    // ---------------------------------------------------------------------------
    console.log('--- TEST F: Missing image handling & failed photo retry without duplicating delivered photos ---');
    const jcF = createMockJobCard('jc_test_F_006', 'MVSS/JC/26-27/106', '919989309304');
    jcF.photos.push({
      _id: 'photo_missing_F',
      url: '/api/jobcards/photo/6b0d00000000000000000404',
      publicId: '6b0d00000000000000000404',
      photoType: 'Damage',
      originalName: 'missing.jpg'
    });
    await jcF.save();

    // Customer has active session / engaged
    inMemoryLogs.set('inbound_test_f', {
      recipientPhone: '919989309304',
      direction: 'inbound',
      createdAt: new Date(),
      status: 'received'
    });

    // Send 1 valid photo + 1 missing GridFS photo -> partial failure!
    const partialSendRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcF._id,
      photoIds: [jcF.photos[0]._id, 'photo_missing_F'],
      phone: '919989309304',
      action: 'direct'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(partialSendRes.status, 200);
    assert.strictEqual(partialSendRes.data.status, 'partial');
    assert.strictEqual(partialSendRes.data.acceptedCount, 1);
    assert.strictEqual(partialSendRes.data.failedCount, 1);

    // Mark photo 1 delivered via webhook
    const wamidF1 = partialSendRes.data.results[0].messageId;
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ value: { metadata: { phone_number_id: '1372086429332074' }, statuses: [{ id: wamidF1, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }]
    });

    // Restore missing GridFS file and retry ONLY the failed photo ID
    missingGridFsIds.delete('6b0d00000000000000000404');
    const retryRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcF._id,
      photoIds: ['photo_missing_F'],
      phone: '919989309304',
      action: 'direct'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    assert.strictEqual(retryRes.status, 200);
    assert.strictEqual(retryRes.data.total, 1, 'Only 1 failed photo should be retried');
    assert.strictEqual(retryRes.data.acceptedCount, 1, 'Retry photo must be accepted');

    const updatedJcF = await JobCard.findById(jcF._id);
    assert.strictEqual(updatedJcF.whatsappHistory.length, 2, 'New retry history entry created');
    assert.strictEqual(updatedJcF.whatsappHistory[1].items.length, 1, 'Retry entry must only have the retried photo');
    assert.strictEqual(updatedJcF.whatsappHistory[1].items[0].photoId, 'photo_missing_F');
    assert.strictEqual(updatedJcF.whatsappHistory[0].items[0].status, 'delivered', 'Original delivered photo remains untouched');
    console.log('✔ TEST F PASSED: Missing image flagged cleanly and failed photo retried without duplicating delivered photos.\n');

    // ---------------------------------------------------------------------------
    // TEST G: Wrong customer or Job Card association
    // ---------------------------------------------------------------------------
    console.log('--- TEST G: Wrong customer or Job Card association ---');
    const jcG1 = createMockJobCard('jc_test_G_007', 'MVSS/JC/26-27/107', '919111111111');
    const jcG2 = createMockJobCard('jc_test_G_008', 'MVSS/JC/26-27/108', '919222222222');

    // 1. Attempt to send photo belonging to jcG2 under jcG1
    const invalidPhotoRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcG1._id,
      photoIds: [jcG2.photos[0]._id],
      phone: '919111111111',
      action: 'direct'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` },
      validateStatus: () => true
    });

    assert.strictEqual(invalidPhotoRes.status, 400, 'Must return 400 for photo not belonging to JobCard');
    assert(invalidPhotoRes.data.error.includes('None of the selected photos belong to Job Card'));
    console.log('✔ Blocked sending photos belonging to another Job Card.');

    // 2. Queue photo for customer 1
    await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcG1._id,
      photoIds: [jcG1.photos[0]._id],
      phone: '919111111111',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    // Incoming webhook reply from customer 2 (different phone)
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            messages: [{
              id: `wamid.INBOUND_G2_${Date.now()}`,
              from: '919222222222',
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'Hello' }
            }]
          }
        }]
      }]
    });

    const checkJcG1 = await JobCard.findById(jcG1._id);
    assert.strictEqual(checkJcG1.whatsappHistory[0].status, 'pending_session', 'Queue must NOT be triggered by unrelated customer');
    assert.strictEqual(checkJcG1.whatsappHistory[0].customerReplied, false, 'customerReplied must remain false');
    console.log('✔ TEST G PASSED: Security and cross-tenant/customer isolation fully enforced.\n');

    // ---------------------------------------------------------------------------
    // TEST H: Backend restart while photos are queued (durable queue persistence)
    // ---------------------------------------------------------------------------
    console.log('--- TEST H: Backend restart while photos are queued ---');
    const jcH = createMockJobCard('jc_test_H_009', 'MVSS/JC/26-27/109', '919333333333');
    const resH = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcH._id,
      photoIds: [jcH.photos[0]._id, jcH.photos[1]._id],
      phone: '919333333333',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(resH.status, 200);
    assert.strictEqual(resH.data.status, 'pending_session');

    // Simulate backend server restart: spin up a fresh Express server instance using the persisted DB store
    server.close();
    const restartedApp = express();
    restartedApp.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    restartedApp.use('/api/jobcards', require('../routes/jobcards'));
    restartedApp.use('/api/whatsapp', require('../routes/whatsapp'));
    const restartedServer = await new Promise(resolve => {
      const s = restartedApp.listen(0, () => resolve(s));
    });
    const restartedBase = `http://127.0.0.1:${restartedServer.address().port}`;

    try {
      // Customer replies AFTER backend restart
      const replyResH = await postSignedWebhook(restartedBase, {
        object: 'whatsapp_business_account',
        entry: [{
          changes: [{
            value: {
              metadata: { phone_number_id: '1372086429332074' },
              messages: [{
                id: `wamid.INBOUND_H_${Date.now()}`,
                from: '919333333333',
                timestamp: String(Math.floor(Date.now() / 1000)),
                type: 'text',
                text: { body: 'Send my photos' }
              }]
            }
          }]
        }]
      });
      assert.strictEqual(replyResH.status, 200);
      const afterRestartJcH = await JobCard.findById(jcH._id);
      assert.strictEqual(afterRestartJcH.whatsappHistory[0].status, 'accepted', 'Queued photos must auto-send after backend restart');
      assert.strictEqual(afterRestartJcH.whatsappHistory[0].items.length, 2);
      assert(afterRestartJcH.whatsappHistory[0].items.every(i => i.status === 'sent' && i.messageId));
      console.log('✔ TEST H PASSED: Queued photos survived backend restart and delivered upon customer reply.\n');
    } finally {
      restartedServer.close();
    }

    // ---------------------------------------------------------------------------
    // TEST I: Direct IMAGE-header template photo delivery when session is expired (NO reply)
    // ---------------------------------------------------------------------------
    console.log('--- TEST I: Direct 4-photo delivery via IMAGE-header template (no customer reply) ---');
    const serverI = await new Promise(resolve => {
      const s = restartedApp.listen(0, () => resolve(s));
    });
    const baseI = `http://127.0.0.1:${serverI.address().port}`;
    try {
      const jcI = createMockJobCard('jc_test_I_010', 'MVSS/JC/26-27/110', '919444444444');
      // Confirm blocked cleanly when mvss_vehicle_photo_direct is PENDING/missing
      dynamicTemplateMap.delete('mvss_vehicle_photo_direct');
      pendingTemplateMap.set('mvss_vehicle_photo_direct', {
        name: 'mvss_vehicle_photo_direct',
        language: 'en',
        status: 'PENDING',
        headerFormat: 'IMAGE',
        paramCount: 3
      });
      let pendingDirectBlocked = false;
      try {
        await axios.post(`${baseI}/api/jobcards/send-whatsapp-photos`, {
          jobCardId: jcI._id,
          photoIds: [jcI.photos[0]._id, jcI.photos[1]._id, jcI.photos[2]._id, jcI.photos[3]._id],
          phone: '919444444444',
          action: 'send_direct'
        }, { headers: { Authorization: `Bearer ${adminToken}` } });
      } catch (e) {
        assert.strictEqual(e.response?.status, 400);
        assert.strictEqual(e.response?.data?.directTemplatePending, true);
        pendingDirectBlocked = true;
      }
      assert(pendingDirectBlocked, 'Pending mvss_vehicle_photo_direct must block send_direct');

      // Approve mvss_vehicle_photo_direct and dispatch all 4 photos directly without reply
      pendingTemplateMap.delete('mvss_vehicle_photo_direct');
      dynamicTemplateMap.set('mvss_vehicle_photo_direct', {
        name: 'mvss_vehicle_photo_direct',
        language: 'en',
        status: 'APPROVED',
        headerFormat: 'IMAGE',
        paramCount: 3
      });
      const beforePayloadsLen = capturedMetaPayloads.length;
      const resI = await axios.post(`${baseI}/api/jobcards/send-whatsapp-photos`, {
        jobCardId: jcI._id,
        photoIds: [jcI.photos[0]._id, jcI.photos[1]._id, jcI.photos[2]._id, jcI.photos[3]._id],
        phone: '919444444444',
        action: 'send_direct'
      }, { headers: { Authorization: `Bearer ${adminToken}` } });
      assert.strictEqual(resI.status, 200);
      assert.strictEqual(resI.data.success, true);
      assert.strictEqual(resI.data.status, 'accepted');
      assert.strictEqual(resI.data.acceptedCount, 4);
      const directPayloads = capturedMetaPayloads.slice(beforePayloadsLen).filter(p => p.url.includes('/messages'));
      assert.strictEqual(directPayloads.length, 4, 'Must dispatch all 4 photos directly via IMAGE-header template');
      for (const dp of directPayloads) {
        assert.strictEqual(dp.data.type, 'template');
        assert.strictEqual(dp.data.template.name, 'mvss_vehicle_photo_direct');
        assert.strictEqual(dp.data.template.components[0].type, 'header');
        assert.strictEqual(dp.data.template.components[0].parameters[0].type, 'image');
      }
      console.log('✔ TEST I PASSED: All 4 photos sent immediately via IMAGE-header template without customer reply.\n');
    } finally {
      serverI.close();
    }

    console.log('================================================================================');
    console.log('  ALL 9 TESTS (A - I) PASSED WITH 100% SUCCESS!');
    console.log('================================================================================');
  } finally {
    try { server.close(); } catch (_) {}
  }
}

runTestSuite().catch(err => {
  console.error('\n❌ Test suite failed with error:\n', err);
  process.exit(1);
});

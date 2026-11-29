const assert = require('assert');
const path = require('path');
const http = require('http');
const express = require('express');
const axios = require('axios');
const jwt = require('jsonwebtoken');

// Ensure test environment variables
process.env.META_WA_ACCESS_TOKEN = process.env.META_WA_ACCESS_TOKEN || 'mock_test_token_wa_photo_123';
process.env.META_WA_PHONE_NUMBER_ID = '1435390016330145';
process.env.META_WA_BUSINESS_ACCOUNT_ID = '4778078332414981';
process.env.WHATSAPP_BUSINESS_PHONE = '919177177509';
process.env.JWT_SECRET = 'autoworkshop_secret_key_123';

// Intercept axios calls to Meta Graph API
const originalPost = axios.post;
const originalGet = axios.get;
let mockWamidCounter = 1000;
axios.post = async function(url, data, config) {
  if (typeof url === 'string' && url.includes('graph.facebook.com')) {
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

axios.get = async function(url, config) {
  if (typeof url === 'string' && url.includes('graph.facebook.com')) {
    if (url.includes('/phone_numbers')) {
      return {
        status: 200,
        data: {
          data: [{
            id: '1435390016330145',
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
        id: '4778078332414981',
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

// Create mock JobCard factory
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
        url: `https://storage.mvssautomobiles.com/photos/jc_${id}_front.jpg`,
        photoType: 'Before Repair',
        originalName: 'front_bumper.jpg'
      },
      {
        _id: `photo_2_${id}`,
        url: `https://storage.mvssautomobiles.com/photos/jc_${id}_side.jpg`,
        photoType: 'Damage',
        originalName: 'side_scratch.jpg'
      },
      {
        _id: `photo_3_${id}`,
        url: `https://storage.mvssautomobiles.com/photos/jc_${id}_rear.jpg`,
        photoType: 'After Repair',
        originalName: 'rear_tailgate.jpg'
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

// Setup Express test application
const app = express();
app.use(express.json());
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
  assert.strictEqual(getEffectivePhoneNumberId(), '1435390016330145', 'Phone Number ID must be 1435390016330145');
  assert.strictEqual(getEffectiveWabaId(), '4778078332414981', 'WABA ID must be 4778078332414981');
  console.log('✔ Official Sender (+91 91771 77509), Phone ID (1435390016330145), and WABA (4778078332414981) verified.\n');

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
    assert.strictEqual(queueEntryA.photoCount, 2, 'Must record 2 queued photos');
    assert.strictEqual(queueEntryA.items.length, 2, 'Must record 2 individual photo tracking items');
    assert.strictEqual(queueEntryA.items[0].status, 'waiting_customer_reply', 'Individual photo status must be waiting_customer_reply');
    assert.strictEqual(queueEntryA.customerReplied, false, 'customerReplied must be false initially');
    console.log('✔ TEST A PASSED: Expired session + approved template queued photos cleanly with pending_session status.\n');

    // ---------------------------------------------------------------------------
    // TEST B: Expired session + pending template
    // ---------------------------------------------------------------------------
    console.log('--- TEST B: Expired session + pending template ---');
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
    console.log('✔ TEST B PASSED: Expired session + pending template blocked dispatch and reported exact reason.\n');

    // Reset template back to APPROVED
    dynamicTemplateMap.set('mvss_vehicle_photos_available', {
      name: 'mvss_vehicle_photos_available',
      language: 'en',
      status: 'APPROVED',
      paramCount: 3
    });
    pendingTemplateMap.delete('mvss_vehicle_photos_available');

    // ---------------------------------------------------------------------------
    // TEST C: Customer replies and one photo is delivered
    // ---------------------------------------------------------------------------
    console.log('--- TEST C: Customer replies and one photo is delivered ---');
    const jcC = createMockJobCard('jc_test_C_003', 'MVSS/JC/26-27/103', '919908128479');
    
    // Queue 1 photo for jcC
    await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcC._id,
      photoIds: [jcC.photos[0]._id],
      phone: '919908128479',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    // Simulate customer replying via WhatsApp inbound webhook
    const incomingMsgIdC = `wamid.INBOUND_${Date.now()}`;
    const webhookReplyResC = await axios.post(`${baseUrl}/api/whatsapp/webhook`, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1435390016330145', display_phone_number: '+91 91771 77509' },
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

    // Verify JobCard updated to accepted/sent
    const updatedJcC = await JobCard.findById(jcC._id);
    const histEntryC = updatedJcC.whatsappHistory[0];
    assert.strictEqual(histEntryC.customerReplied, true, 'customerReplied must be true');
    assert.strictEqual(histEntryC.status, 'accepted', 'Queue status must transition to accepted upon photo dispatch');
    assert.strictEqual(histEntryC.items[0].status, 'sent', 'Individual photo item status must be sent');
    const photoWamidC = histEntryC.items[0].messageId;
    assert(photoWamidC, 'Dispatched photo must have a wamid');

    // Simulate Meta Delivery Webhook Event for that wamid
    const deliveryWebhookResC = await axios.post(`${baseUrl}/api/whatsapp/webhook`, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1435390016330145', display_phone_number: '+91 91771 77509' },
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
    console.log('✔ TEST C PASSED: Customer reply triggered photo dispatch and delivery webhook marked photo delivered.\n');

    // ---------------------------------------------------------------------------
    // TEST D: Customer replies and multiple photos are delivered
    // ---------------------------------------------------------------------------
    console.log('--- TEST D: Customer replies and multiple photos are delivered ---');
    const jcD = createMockJobCard('jc_test_D_004', 'MVSS/JC/26-27/104', '919963135676');

    // Queue 3 photos
    await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcD._id,
      photoIds: [jcD.photos[0]._id, jcD.photos[1]._id, jcD.photos[2]._id],
      phone: '919963135676',
      action: 'send_template_and_queue'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    // Customer replies
    const incomingMsgIdD = `wamid.INBOUND_D_${Date.now()}`;
    await axios.post(`${baseUrl}/api/whatsapp/webhook`, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1435390016330145', display_phone_number: '+91 91771 77509' },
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
    assert.strictEqual(histEntryD.items.length, 3, 'Must have 3 photo items');
    const wamidsD = histEntryD.items.map(it => it.messageId);

    // Deliver photo 1 and photo 2
    await axios.post(`${baseUrl}/api/whatsapp/webhook`, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1435390016330145' },
            statuses: [
              { id: wamidsD[0], status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) },
              { id: wamidsD[1], status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }
            ]
          }
        }]
      }]
    });

    const partialJcD = await JobCard.findById(jcD._id);
    assert.strictEqual(partialJcD.whatsappHistory[0].items[0].status, 'delivered');
    assert.strictEqual(partialJcD.whatsappHistory[0].items[1].status, 'delivered');
    assert.strictEqual(partialJcD.whatsappHistory[0].items[2].status, 'sent');

    // Deliver photo 3
    await axios.post(`${baseUrl}/api/whatsapp/webhook`, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1435390016330145' },
            statuses: [
              { id: wamidsD[2], status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }
            ]
          }
        }]
      }]
    });

    const fullJcD = await JobCard.findById(jcD._id);
    assert.strictEqual(fullJcD.whatsappHistory[0].status, 'delivered', 'Parent status must become delivered when all photos delivered');
    assert(fullJcD.whatsappHistory[0].items.every(i => i.status === 'delivered'), 'All items must be delivered');
    console.log('✔ TEST D PASSED: Multiple photos tracked independently and parent marked delivered when all photos delivered.\n');

    // ---------------------------------------------------------------------------
    // TEST E: Duplicate webhook event (idempotency)
    // ---------------------------------------------------------------------------
    console.log('--- TEST E: Duplicate webhook event ---');
    const initialSentCount = fullJcD.whatsappHistory[0].items.length;
    // Re-send the exact same incoming message webhook
    await axios.post(`${baseUrl}/api/whatsapp/webhook`, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1435390016330145' },
            messages: [{
              id: incomingMsgIdD, // Duplicate ID!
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
    // TEST F: Failed photo retry without duplicating delivered photos
    // ---------------------------------------------------------------------------
    console.log('--- TEST F: Failed photo retry without duplicating delivered photos ---');
    const jcF = createMockJobCard('jc_test_F_006', 'MVSS/JC/26-27/106', '919989309304');
    
    // Set up a partial history: photo 1 delivered, photo 2 failed
    jcF.whatsappHistory.push({
      messageId: 'batch_test_f',
      messageIds: ['wamid.F1', 'wamid.F2'],
      stage: 'VEHICLE_PHOTOS',
      photoCount: 2,
      recipientPhone: '919989309304',
      recipientName: 'Kushal Vunnam',
      status: 'partial',
      sentAt: new Date(),
      items: [
        {
          photoId: jcF.photos[0]._id,
          url: jcF.photos[0].url,
          status: 'delivered',
          messageId: 'wamid.F1',
          deliveredAt: new Date()
        },
        {
          photoId: jcF.photos[1]._id,
          url: jcF.photos[1].url,
          status: 'failed',
          messageId: null,
          failedAt: new Date(),
          error: 'Network connection timeout'
        }
      ]
    });
    await jcF.save();

    // Customer has active session / engaged
    inMemoryLogs.set('inbound_test_f', {
      recipientPhone: '919989309304',
      direction: 'inbound',
      createdAt: new Date(),
      status: 'received'
    });

    // The user clicks retry on the failed item, sending ONLY the failed photo ID
    const failedPhotoId = jcF.photos[1]._id;
    const retryRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcF._id,
      photoIds: [failedPhotoId], // ONLY the failed photo!
      phone: '919989309304',
      action: 'direct' // session is active or customer engaged
    }, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    assert.strictEqual(retryRes.status, 200);
    assert.strictEqual(retryRes.data.total, 1, 'Only 1 photo should be retried');
    assert.strictEqual(retryRes.data.acceptedCount, 1, 'Retry photo must be accepted');

    const updatedJcF = await JobCard.findById(jcF._id);
    assert.strictEqual(updatedJcF.whatsappHistory.length, 2, 'New retry history entry created');
    const retryEntry = updatedJcF.whatsappHistory[1];
    assert.strictEqual(retryEntry.items.length, 1, 'Retry entry must only have the retried photo');
    assert.strictEqual(retryEntry.items[0].photoId, failedPhotoId, 'Retried photo ID must match failed photo');
    assert.strictEqual(updatedJcF.whatsappHistory[0].items[0].status, 'delivered', 'Original delivered photo remains untouched');
    console.log('✔ TEST F PASSED: Failed photo retried independently without re-sending already delivered photos.\n');

    // ---------------------------------------------------------------------------
    // TEST G: Wrong customer or Job Card association
    // ---------------------------------------------------------------------------
    console.log('--- TEST G: Wrong customer or Job Card association ---');
    const jcG1 = createMockJobCard('jc_test_G_007', 'MVSS/JC/26-27/107', '919111111111');
    const jcG2 = createMockJobCard('jc_test_G_008', 'MVSS/JC/26-27/108', '919222222222');

    // 1. Attempt to send photo belonging to jcG2 under jcG1
    const invalidPhotoRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcG1._id,
      photoIds: [jcG2.photos[0]._id], // Photo from jcG2!
      phone: '919111111111',
      action: 'direct'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` },
      validateStatus: () => true
    });

    assert.strictEqual(invalidPhotoRes.status, 400, 'Must return 400 for photo not belonging to JobCard');
    assert(invalidPhotoRes.data.error.includes('None of the selected photos belong to Job Card'), 'Error must specify photo does not belong to Job Card');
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
    await axios.post(`${baseUrl}/api/whatsapp/webhook`, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1435390016330145' },
            messages: [{
              id: `wamid.INBOUND_G2_${Date.now()}`,
              from: '919222222222', // Unrelated customer phone!
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'Hello' }
            }]
          }
        }]
      }]
    });

    // Verify jcG1 is STILL in pending_session and customerReplied is false
    const checkJcG1 = await JobCard.findById(jcG1._id);
    assert.strictEqual(checkJcG1.whatsappHistory[0].status, 'pending_session', 'Queue must NOT be triggered by unrelated customer');
    assert.strictEqual(checkJcG1.whatsappHistory[0].customerReplied, false, 'customerReplied must remain false');
    console.log('✔ Verified incoming reply from unrelated customer does NOT trigger another customer\'s queued photos.');
    console.log('✔ TEST G PASSED: Security and cross-tenant/customer isolation fully enforced.\n');

    console.log('================================================================================');
    console.log('  ALL 7 TESTS (A - G) PASSED WITH 100% SUCCESS!');
    console.log('================================================================================');
  } finally {
    server.close();
  }
}

runTestSuite().catch(err => {
  console.error('\n❌ Test suite failed with error:\n', err);
  process.exit(1);
});

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const express = require('express');
const jwt = require('jsonwebtoken');
const axios = require('axios');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_mvss_pdf';
process.env.META_WA_APP_SECRET = process.env.META_WA_APP_SECRET || 'test_meta_app_secret_mvss';
process.env.META_WA_ACCESS_TOKEN = 'test_meta_access_token';
process.env.META_WA_PHONE_NUMBER_ID = '1372086429332074';
process.env.META_WA_BUSINESS_ACCOUNT_ID = '1185500474138946';

const {
  buildVehiclePhotoPdfFilename,
  parseJpegExifOrientation,
  generateVehiclePhotosPdf
} = require('../utils/vehiclePhotoPdf');

// Helper: Generate minimal valid solid-color PNG buffer of given dimensions (Pure Node.js, zero native deps)
function createMinimalPng(width, height, rgb = [20, 120, 210]) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      raw[px] = rgb[0];
      raw[px + 1] = rgb[1];
      raw[px + 2] = rgb[2];
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

// Helper: Extract MediaBoxes and inflated text streams from a PDF buffer
function inspectPdfBuffer(pdfBuffer) {
  const rawLatin1 = pdfBuffer.toString('latin1');
  const mediaBoxMatches = [...rawLatin1.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
  const pages = mediaBoxMatches.map(m => ({
    width: parseFloat(m[1]),
    height: parseFloat(m[2]),
    orientation: parseFloat(m[1]) > parseFloat(m[2]) ? 'landscape' : 'portrait'
  }));

  const inflatedTextChunks = [];
  let searchIdx = 0;
  while (true) {
    const start = rawLatin1.indexOf('stream\n', searchIdx);
    if (start === -1) break;
    const dataStart = start + 7;
    const end = rawLatin1.indexOf('\nendstream', dataStart);
    if (end === -1) break;
    const streamSlice = pdfBuffer.subarray(dataStart, end);
    try {
      const inflated = zlib.inflateSync(streamSlice).toString('latin1');
      // Capture PDF text string hex/literal tokens
      inflatedTextChunks.push(inflated);
    } catch (_) {
      // Non-deflate or image XObject stream
    }
    searchIdx = end + 10;
  }

  return {
    pages,
    pageCount: pages.length,
    streamText: inflatedTextChunks.join('\n')
  };
}

// Helper: Decode hex strings like <4D565353> from PDF content streams if PDFKit emits hex glyphs
function pdfContainsReadableText(streamText, needle) {
  if (streamText.includes(needle)) return true;
  const hex = Buffer.from(needle, 'latin1').toString('hex');
  if (streamText.toLowerCase().includes(hex.toLowerCase())) return true;
  // Also decode literal (<...>) blocks
  const decoded = streamText.replace(/<([0-9A-Fa-f]+)>/g, (_, h) => {
    try {
      return Buffer.from(h, 'hex').toString('latin1');
    } catch (_) {
      return '';
    }
  });
  return decoded.includes(needle);
}

function postSignedWebhook(baseUrl, payload) {
  const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = 'sha256=' + crypto.createHmac('sha256', process.env.META_WA_APP_SECRET).update(rawBody).digest('hex');
  return axios.post(`${baseUrl}/api/whatsapp/webhook`, rawBody, {
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': signature
    },
    validateStatus: () => true
  });
}

async function runTests() {
  console.log('\n================================================================');
  console.log('MVSS ERP - Vehicle Photos Single-PDF WhatsApp Workflow Tests');
  console.log('================================================================\n');

  // Create temp fixture photos on disk inside backend/uploads so we test real file resolution & untouched originals
  const uploadsDir = path.join(__dirname, '../uploads');
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

  const testFiles = [];
  const createTempPhotoFile = (name, buf) => {
    const filePath = path.join(uploadsDir, name);
    fs.writeFileSync(filePath, buf);
    testFiles.push(filePath);
    return `/uploads/${name}`;
  };

  try {
    // -------------------------------------------------------------------------
    // 1. Filename sanitization & JPEG EXIF orientation unit checks
    // -------------------------------------------------------------------------
    console.log('--- TEST 1: Filename & EXIF Orientation Helpers ---');
    assert.strictEqual(buildVehiclePhotoPdfFilename('MVSS/JC/26-27/188'), 'MVSS_JC_26-27_188_Vehicle_Photos.pdf');
    assert.strictEqual(buildVehiclePhotoPdfFilename('JC_188'), 'MVSS_JC_188_Vehicle_Photos.pdf');
    assert.strictEqual(buildVehiclePhotoPdfFilename('188'), 'MVSS_JC_188_Vehicle_Photos.pdf');

    // Minimal JPEG APP1 EXIF Orientation = 6 (90 deg CW / portrait phone shot)
    const mockExifJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]), // SOI
      Buffer.from([0xff, 0xe1, 0x00, 0x22]), // APP1 len 34
      Buffer.from('Exif\0\0', 'ascii'),
      Buffer.from('MM\x00*', 'ascii'),
      Buffer.from([0x00, 0x00, 0x00, 0x08]), // IFD offset 8
      Buffer.from([0x00, 0x01]), // 1 entry
      Buffer.from([0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00]), // Tag 0x0112 = 6
      Buffer.from([0x00, 0x00, 0x00, 0x00]), // Next IFD offset
      Buffer.from([0xff, 0xd9]) // EOI
    ]);
    assert.strictEqual(parseJpegExifOrientation(mockExifJpeg), 6, 'Must detect JPEG EXIF orientation 6');
    assert.strictEqual(parseJpegExifOrientation(createMinimalPng(10, 10)), 1, 'PNG must default to orientation 1');
    console.log('✔ TEST 1 PASSED: PDF filenames & EXIF orientation parser verified.\n');

    // -------------------------------------------------------------------------
    // 2. Direct PDF generation checks (2 photos & 4 photos, Portrait + Landscape)
    // -------------------------------------------------------------------------
    console.log('--- TEST 2: Single-PDF Generation (2 Photos & 4 Photos, Portrait + Landscape) ---');
    const urlLandscape1 = createTempPhotoFile('test_pdf_landscape_1.png', createMinimalPng(640, 360, [10, 120, 200]));
    const urlPortrait2 = createTempPhotoFile('test_pdf_portrait_2.png', createMinimalPng(360, 640, [200, 80, 30]));
    const urlLandscape3 = createTempPhotoFile('test_pdf_landscape_3.png', createMinimalPng(800, 450, [20, 170, 90]));
    const urlPortrait4 = createTempPhotoFile('test_pdf_portrait_4.png', createMinimalPng(420, 740, [140, 50, 180]));

    const twoPhotoPdf = await generateVehiclePhotosPdf({
      jobCardNo: 'MVSS/JC/26-27/188',
      vehicleNumber: 'TS09AF1345',
      customerName: 'Vunnam Kushal',
      photos: [
        { _id: 'p1', url: urlLandscape1, photoType: 'Front View' },
        { _id: 'p2', url: urlPortrait2, photoType: 'Damage Check' }
      ]
    });

    assert.strictEqual(twoPhotoPdf.filename, 'MVSS_JC_26-27_188_Vehicle_Photos.pdf');
    assert.strictEqual(twoPhotoPdf.pageCount, 2);
    assert(twoPhotoPdf.buffer.subarray(0, 5).toString('ascii') === '%PDF-', '2-photo output must be valid PDF');
    const inspected2 = inspectPdfBuffer(twoPhotoPdf.buffer);
    assert.strictEqual(inspected2.pageCount, 2, '2-photo PDF must have exactly 2 pages');
    assert.strictEqual(inspected2.pages[0].orientation, 'landscape', 'Page 1 (640x360) must be Landscape');
    assert.strictEqual(inspected2.pages[1].orientation, 'portrait', 'Page 2 (360x640) must be Portrait');
    assert(pdfContainsReadableText(inspected2.streamText, 'MVSS/JC/26-27/188'), 'Header must include Job Card No');
    assert(pdfContainsReadableText(inspected2.streamText, 'TS09AF1345'), 'Header must include Vehicle Reg No');

    const fourPhotoPdf = await generateVehiclePhotosPdf({
      jobCardNo: 'MVSS/JC/26-27/188',
      vehicleNumber: 'TS09AF1345',
      customerName: 'Vunnam Kushal',
      photos: [
        { _id: 'p1', url: urlLandscape1, photoType: 'Front View' },
        { _id: 'p2', url: urlPortrait2, photoType: 'Rear View' },
        { _id: 'p3', url: urlLandscape3, photoType: 'Left Side' },
        { _id: 'p4', url: urlPortrait4, photoType: 'Odometer' }
      ]
    });

    assert.strictEqual(fourPhotoPdf.pageCount, 4);
    const inspected4 = inspectPdfBuffer(fourPhotoPdf.buffer);
    assert.strictEqual(inspected4.pageCount, 4, '4-photo PDF must have exactly 4 pages');
    assert.deepStrictEqual(
      inspected4.pages.map(p => p.orientation),
      ['landscape', 'portrait', 'landscape', 'portrait'],
      'All 4 pages must match each image orientation'
    );
    console.log('✔ TEST 2 PASSED: 2-photo & 4-photo PDFs generated cleanly with per-page orientation & header metadata.\n');

    // -------------------------------------------------------------------------
    // 3. Full Route + Webhook End-to-End Test (Mocked DB + Mocked Meta API)
    // -------------------------------------------------------------------------
    const docDispatchCalls = [];
    const imageDispatchCalls = [];
    const templateDispatchCalls = [];
    let sessionActiveFlag = true;
    const mockLogsByMessageId = new Map();
    const mockJobCards = new Map();

    // Stub models & services before requiring routers
    const realWhatsappService = require('../services/whatsappService');
    const waServicePath = require.resolve('../services/whatsappService');
    const waLogPath = require.resolve('../models/WhatsAppLog');
    const jcModelPath = require.resolve('../models/JobCard');
    const estModelPath = require.resolve('../models/Estimate');
    const invModelPath = require.resolve('../models/Invoice');
    const fbModelPath = require.resolve('../models/FeedbackReminder');
    const loggerPath = require.resolve('../utils/logger');
    const authPath = require.resolve('../middleware/auth');

    const emptyChain = (val = []) => {
      const ch = {
        sort: () => ch,
        populate: () => ch,
        select: () => ch,
        lean: () => ch,
        then: (res) => Promise.resolve(val).then(res),
        catch: (fn) => Promise.resolve(val).catch(fn)
      };
      return ch;
    };
    require.cache[estModelPath] = {
      id: estModelPath, filename: estModelPath, loaded: true,
      exports: {
        find: () => emptyChain([]),
        findOne: () => emptyChain(null),
        updateMany: async () => ({ modifiedCount: 0 })
      }
    };
    require.cache[invModelPath] = {
      id: invModelPath, filename: invModelPath, loaded: true,
      exports: { find: () => emptyChain([]), findOne: () => emptyChain(null), updateMany: async () => ({ modifiedCount: 0 }) }
    };
    require.cache[fbModelPath] = {
      id: fbModelPath, filename: fbModelPath, loaded: true,
      exports: { find: () => emptyChain([]), findOne: () => emptyChain(null), updateMany: async () => ({ modifiedCount: 0 }) }
    };

    require.cache[authPath] = {
      id: authPath,
      filename: authPath,
      loaded: true,
      exports: {
        auth: (req, res, next) => {
          const authHeader = req.header('Authorization') || '';
          const token = authHeader.replace('Bearer ', '').trim();
          if (!token) return res.status(401).json({ error: 'Please authenticate.' });
          req.user = jwt.verify(token, process.env.JWT_SECRET);
          req.token = token;
          next();
        },
        restrictTo: () => (_req, _res, next) => next(),
        JWT_SECRET: process.env.JWT_SECRET
      }
    };

    require.cache[loggerPath] = {
      id: loggerPath,
      filename: loggerPath,
      loaded: true,
      exports: { logAction: async () => {} }
    };

    const wrapDoc = (raw) => {
      raw.save = async function () {
        this.whatsappHistory = (this.whatsappHistory || []).map((entry, idx) => ({
          ...entry,
          _id: entry._id || `hist_${this._id}_${idx}_${Date.now()}`
        }));
        mockJobCards.set(String(this._id), this);
        return this;
      };
      if (Array.isArray(raw.whatsappHistory)) {
        raw.whatsappHistory.id = (subId) => raw.whatsappHistory.find(h => String(h._id) === String(subId));
      }
      return raw;
    };

    const MockJobCard = function (data) { return wrapDoc(data); };
    MockJobCard.findById = async (id) => mockJobCards.get(String(id)) || null;
    MockJobCard.findOne = async (q) => {
      if (q && q._id) return mockJobCards.get(String(q._id)) || null;
      if (q && q.jobCardNo) {
        for (const jc of mockJobCards.values()) {
          if (jc.jobCardNo === q.jobCardNo) return jc;
        }
      }
      return null;
    };
    MockJobCard.find = (q) => {
      const results = [];
      for (const jc of mockJobCards.values()) {
        const hasPending = (jc.whatsappHistory || []).some(h => h.stage === 'VEHICLE_PHOTOS' && h.status === 'pending_session');
        if (q?.['whatsappHistory']?.$elemMatch) {
          if (hasPending) results.push(jc);
        } else if (q?.$or) {
          const targets = q.$or.map(cond => Object.values(cond)[0]);
          const matched = (jc.whatsappHistory || []).some(h =>
            targets.includes(h.messageId) ||
            (h.messageIds || []).some(m => targets.includes(m)) ||
            (h.items || []).some(i => targets.includes(i.messageId))
          );
          if (matched) results.push(jc);
        } else {
          results.push(jc);
        }
      }
      const resArr = results;
      const chain = {
        sort: () => chain,
        populate: () => chain,
        then: (resolve) => Promise.resolve(resArr).then(resolve),
        catch: (fn) => Promise.resolve(resArr).catch(fn)
      };
      return chain;
    };
    MockJobCard.updateOne = async () => ({ modifiedCount: 1 });
    require.cache[jcModelPath] = { id: jcModelPath, filename: jcModelPath, loaded: true, exports: MockJobCard };

    const MockWhatsAppLog = function (doc) {
      return {
        ...doc,
        save: async function () {
          if (this.messageId) mockLogsByMessageId.set(this.messageId, this);
          return this;
        }
      };
    };
    MockWhatsAppLog.findOne = async (q) => {
      if (q?.messageId) return mockLogsByMessageId.get(q.messageId) || null;
      return null;
    };
    MockWhatsAppLog.findOneAndUpdate = async (q, u) => {
      const target = q?.messageId ? mockLogsByMessageId.get(q.messageId) : null;
      if (target && u?.$set) Object.assign(target, u.$set);
      return target || null;
    };
    require.cache[waLogPath] = { id: waLogPath, filename: waLogPath, loaded: true, exports: MockWhatsAppLog };

    let senderRegisteredFlag = true;
    require.cache[waServicePath] = {
      id: waServicePath,
      filename: waServicePath,
      loaded: true,
      exports: {
        normalizePhoneNumber: realWhatsappService.normalizePhoneNumber,
        validateCustomerContact: realWhatsappService.validateCustomerContact,
        getCustomerSessionStatus: async () => ({
          active: sessionActiveFlag,
          hoursRemaining: sessionActiveFlag ? 22 : 0
        }),
        isCustomerSessionActive: async () => sessionActiveFlag,
        getPhotoTemplateStatus: () => ({
          approved: true,
          status: 'APPROVED',
          templateName: 'mvss_vehicle_photos_available',
          language: 'en',
          phoneConnection: {
            checked: true,
            connected: senderRegisteredFlag,
            status: senderRegisteredFlag ? 'CONNECTED' : 'DISCONNECTED',
            platformType: senderRegisteredFlag ? 'CLOUD_API' : 'ON_PREMISE',
            codeVerificationStatus: senderRegisteredFlag ? 'VERIFIED' : 'NOT_VERIFIED'
          }
        }),
        verifyLiveSenderRegistration: async () => ({
          registered: senderRegisteredFlag,
          phoneConnection: {
            checked: true,
            connected: senderRegisteredFlag,
            status: senderRegisteredFlag ? 'CONNECTED' : 'DISCONNECTED',
            platformType: senderRegisteredFlag ? 'CLOUD_API' : 'ON_PREMISE',
            codeVerificationStatus: senderRegisteredFlag ? 'VERIFIED' : 'NOT_VERIFIED'
          }
        }),
        ensureSenderRegistered: async () => {
          if (!senderRegisteredFlag) {
            const err = new Error('WhatsApp sender +91 91771 77509 is DISCONNECTED / ON_PREMISE and must be registered.');
            err.code = 'SENDER_NOT_REGISTERED';
            throw err;
          }
          return { registered: true };
        },
        sendDocumentMessage: async (args) => {
          const wamid = `wamid.DOC_${docDispatchCalls.length + 1}_${Date.now()}`;
          docDispatchCalls.push({ ...args, wamid });
          const rec = { messageId: wamid, status: 'sent', save: async () => {} };
          mockLogsByMessageId.set(wamid, rec);
          return { success: true, messageId: wamid };
        },
        sendImageMessage: async (args) => {
          imageDispatchCalls.push(args);
          return { success: true, messageId: `wamid.IMG_${imageDispatchCalls.length}` };
        },
        sendTemplateMessage: async (args) => {
          const wamid = `wamid.TMPL_${templateDispatchCalls.length + 1}_${Date.now()}`;
          templateDispatchCalls.push({ ...args, wamid });
          const rec = { messageId: wamid, status: 'sent', save: async () => {} };
          mockLogsByMessageId.set(wamid, rec);
          return { success: true, messageId: wamid };
        },
        uploadMediaToMeta: async () => ({ success: true, mediaId: 'media_1' }),
        verifyWebhookSignature: () => ({ verified: true }),
        handleInboundEstimateReply: async () => ({ processed: false }),
        handleInboundFeedbackReply: async () => ({ processed: false })
      }
    };

    // Stub findJobCardByIdentifier indirectly by returning populate-chain object from MockJobCard.findById
    MockJobCard.findById = (id) => {
      const jc = mockJobCards.get(String(id)) || null;
      const chain = {
        populate: () => chain,
        then: (resolve) => resolve(jc),
        catch: () => chain
      };
      // If called directly with await
      return chain;
    };

    const jobcardsRouter = require('../routes/jobcards');
    const whatsappRouter = require('../routes/whatsapp');

    const app = express();
    app.use(express.json({
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    }));
    app.use('/api/whatsapp', whatsappRouter);
    app.use('/api/jobcards', jobcardsRouter);

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const adminToken = jwt.sign({ _id: 'u_admin', name: 'Test Staff', role: 'Admin' }, process.env.JWT_SECRET);

    const testJc = wrapDoc({
      _id: 'jc_pdf_test_1',
      jobCardNo: 'MVSS/JC/26-27/188',
      customerId: { _id: 'cust_1', name: 'Vunnam Kushal', mobile: '918008092742' },
      vehicleId: { _id: 'veh_1', vehicleNumber: 'TS09AF1345' },
      customerDetails: { name: 'Vunnam Kushal', mobile: '918008092742' },
      vehicleDetails: { vehicleNumber: 'TS09AF1345' },
      photos: [
        { _id: 'ph_1', url: urlLandscape1, photoType: 'Front View' },
        { _id: 'ph_2', url: urlPortrait2, photoType: 'Rear View' },
        { _id: 'ph_3', url: urlLandscape3, photoType: 'Left Side' },
        { _id: 'ph_4', url: urlPortrait4, photoType: 'Odometer' }
      ],
      whatsappHistory: []
    });
    mockJobCards.set(testJc._id, testJc);

    // -------------------------------------------------------------------------
    // TEST 3: PDF Preview/Download Endpoint returns valid 2-page PDF before send
    // -------------------------------------------------------------------------
    console.log('--- TEST 3: Pre-send PDF Preview & Download Endpoint ---');
    const previewRes = await axios.post(`${baseUrl}/api/jobcards/whatsapp-photos-pdf`, {
      jobCardId: testJc._id,
      photoIds: ['ph_1', 'ph_2'],
      disposition: 'attachment'
    }, {
      headers: { Authorization: `Bearer ${adminToken}` },
      responseType: 'arraybuffer'
    });
    assert.strictEqual(previewRes.status, 200);
    assert(previewRes.headers['content-type'].includes('application/pdf'), 'Must return application/pdf');
    assert(previewRes.headers['content-disposition'].includes('MVSS_JC_26-27_188_Vehicle_Photos.pdf'), 'Must include meaningful filename');
    assert.strictEqual(previewRes.headers['x-pdf-page-count'], '2', 'Preview PDF must contain 2 pages');
    const inspectedPreview = inspectPdfBuffer(Buffer.from(previewRes.data));
    assert.strictEqual(inspectedPreview.pageCount, 2);
    console.log('✔ TEST 3 PASSED: PDF Preview/Download endpoint works cleanly before sending.\n');

    // -------------------------------------------------------------------------
    // TEST 4: Active 24h Session -> 2 photos + 4 photos send 1 PDF msg each + duplicate guard
    // -------------------------------------------------------------------------
    console.log('--- TEST 4: Active 24h Session Single-PDF Send (2 Photos & 4 Photos + Duplicate Guard) ---');
    sessionActiveFlag = true;
    const send2Res = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: testJc._id,
      photoIds: ['ph_1', 'ph_2'],
      phone: '918008092742',
      customMessage: 'Inspection photos attached',
      action: 'send_pdf'
    }, { headers: { Authorization: `Bearer ${adminToken}` } });

    assert.strictEqual(send2Res.status, 200);
    assert.strictEqual(send2Res.data.success, true);
    assert.strictEqual(send2Res.data.deliveryMode, 'pdf');
    assert.strictEqual(send2Res.data.pdfPageCount, 2);
    assert.strictEqual(send2Res.data.pdfFilename, 'MVSS_JC_26-27_188_Vehicle_Photos.pdf');
    assert.strictEqual(docDispatchCalls.length, 1, '2 photos must send EXACTLY 1 WhatsApp document message');
    assert.strictEqual(imageDispatchCalls.length, 0, 'Must NOT send individual image messages');
    assert(docDispatchCalls[0].caption.includes('Vunnam Kushal'), 'Caption must include customer name');
    assert(docDispatchCalls[0].caption.includes('TS09AF1345'), 'Caption must include vehicle number');
    assert(docDispatchCalls[0].caption.includes('MVSS/JC/26-27/188'), 'Caption must include Job Card number');
    assert.strictEqual(inspectPdfBuffer(docDispatchCalls[0].pdfBuffer).pageCount, 2);

    // Duplicate prevention for exact same 2 photos
    const dupRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: testJc._id,
      photoIds: ['ph_2', 'ph_1'], // different order, same photo IDs!
      phone: '918008092742',
      action: 'send_pdf'
    }, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.strictEqual(dupRes.status, 200);
    assert.strictEqual(dupRes.data.duplicatePrevented, true, 'Duplicate selection must be prevented');
    assert.strictEqual(docDispatchCalls.length, 1, 'Duplicate call must NOT trigger another WhatsApp message');

    // Different selection (4 photos) -> sends 1 PDF containing all 4 photos
    const send4Res = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: testJc._id,
      photoIds: ['ph_1', 'ph_2', 'ph_3', 'ph_4'],
      phone: '918008092742',
      action: 'send_pdf'
    }, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.strictEqual(send4Res.status, 200);
    assert.strictEqual(send4Res.data.pdfPageCount, 4);
    assert.strictEqual(docDispatchCalls.length, 2, '4 photos must send EXACTLY 1 additional WhatsApp document message');
    assert.strictEqual(inspectPdfBuffer(docDispatchCalls[1].pdfBuffer).pageCount, 4);

    // Delivery webhook updates batch + items status to delivered -> read
    const wamid4 = docDispatchCalls[1].wamid;
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            statuses: [{ id: wamid4, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }]
          }
        }]
      }]
    });
    const histAfterDelivered = testJc.whatsappHistory.find(h => h.messageId === wamid4);
    assert.strictEqual(histAfterDelivered.status, 'delivered', 'Webhook delivered must update batch status');
    assert(histAfterDelivered.items.every(i => i.status === 'delivered'), 'All contained photo items must reflect delivered');

    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            statuses: [{ id: wamid4, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)) }]
          }
        }]
      }]
    });
    assert.strictEqual(histAfterDelivered.status, 'read', 'Webhook read must update batch status');
    console.log('✔ TEST 4 PASSED: 2-photo & 4-photo PDF single messages, duplicate guard & delivery webhooks passed.\n');

    // -------------------------------------------------------------------------
    // TEST 5: Expired 24h Session -> Template first, Queue PDF, Duplicate queue guard, Reply auto-sends PDF
    // -------------------------------------------------------------------------
    console.log('--- TEST 5: Expired 24h Session Template + Queue + Customer Reply Auto-PDF ---');
    sessionActiveFlag = false;

    const queueRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: testJc._id,
      photoIds: ['ph_1', 'ph_2'],
      phone: '918008092742',
      action: 'send_template_and_queue'
    }, { headers: { Authorization: `Bearer ${adminToken}` } });

    assert.strictEqual(queueRes.status, 200);
    assert.strictEqual(queueRes.data.status, 'pending_session');
    assert.strictEqual(queueRes.data.deliveryMode, 'pdf');
    assert.strictEqual(templateDispatchCalls.length, 1, 'Must send mvss_vehicle_photos_available template');
    assert.strictEqual(templateDispatchCalls[0].templateName, 'mvss_vehicle_photos_available');
    assert.strictEqual(docDispatchCalls.length, 2, 'PDF must NOT be sent until customer replies');

    // Duplicate queue attempt prevented
    const dupQueueRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: testJc._id,
      photoIds: ['ph_1', 'ph_2'],
      phone: '918008092742',
      action: 'send_template_and_queue'
    }, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.strictEqual(dupQueueRes.data.duplicatePrevented, true, 'Duplicate queued job must be prevented');
    assert.strictEqual(templateDispatchCalls.length, 1, 'Duplicate queue must NOT re-send template');

    // Customer replies -> opens 24h session -> auto-sends 1 PDF document message
    sessionActiveFlag = true;
    await postSignedWebhook(baseUrl, {
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '1372086429332074' },
            messages: [{
              id: `wamid.INBOUND_TEST_${Date.now()}`,
              from: '918008092742',
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'Send PDF' }
            }]
          }
        }]
      }]
    });

    assert.strictEqual(docDispatchCalls.length, 3, 'Customer reply must automatically trigger 1 PDF document message');
    assert.strictEqual(inspectPdfBuffer(docDispatchCalls[2].pdfBuffer).pageCount, 2, 'Auto-delivered PDF must contain both queued photos');

    // Original uploaded photos untouched
    assert.strictEqual(testJc.photos.length, 4, 'All 4 original photos must remain untouched in database');
    for (const filePath of testFiles) {
      assert(fs.existsSync(filePath), `Original uploaded file ${path.basename(filePath)} must remain untouched`);
    }

    console.log('✔ TEST 5 PASSED: Expired session template -> queued PDF -> reply auto-delivery -> originals preserved.\n');

    // -------------------------------------------------------------------------
    // TEST 6: Customer Indian Phone Auto-Populate, Normalization, Missing Phone, 3-Photo PDF & Sender Registration Guard
    // -------------------------------------------------------------------------
    console.log('--- TEST 6: Auto Customer Phone, Normalization, Missing Phone, 3 Photos & Registration Guard ---');
    assert.strictEqual(realWhatsappService.normalizePhoneNumber('+91 (800) 809-2742'), '918008092742');
    assert.strictEqual(realWhatsappService.normalizePhoneNumber('08008-092 742'), '918008092742');
    assert.strictEqual(realWhatsappService.normalizePhoneNumber('+91 08008092742'), '918008092742');
    assert.strictEqual(realWhatsappService.normalizePhoneNumber('8008092742'), '918008092742');

    // 6A. Customer with formatted Indian mobile (spaces/brackets/hyphens) -> auto-fetched without phone in POST body
    const jcIndian = wrapDoc({
      _id: 'jc_pdf_indian_cust',
      jobCardNo: 'MVSS/JC/26-27/189',
      customerId: { _id: 'cust_ind', name: 'Indian Format Customer', mobile: '+91 (800) 809-2742' },
      vehicleId: { _id: 'veh_ind', vehicleNumber: 'TS09AF1345' },
      photos: testJc.photos,
      whatsappHistory: []
    });
    mockJobCards.set(jcIndian._id, jcIndian);

    const sessionIndRes = await axios.get(`${baseUrl}/api/jobcards/whatsapp-session?jobCardId=${jcIndian._id}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(sessionIndRes.data.valid, true);
    assert.strictEqual(sessionIndRes.data.displayPhone, '+918008092742', 'Must auto-normalize into +91 international format');
    assert.strictEqual(sessionIndRes.data.missingPhone, false);

    // Omitting `phone` in body uses linked Customer number cleanly for 3-photo PDF
    const send3Res = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcIndian._id,
      photoIds: ['ph_1', 'ph_2', 'ph_3'],
      action: 'send_pdf'
    }, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.strictEqual(send3Res.status, 200);
    assert.strictEqual(send3Res.data.pdfPageCount, 3, '3 selected photos must produce 1 3-page PDF');
    assert.strictEqual(docDispatchCalls.length, 4);
    assert.strictEqual(docDispatchCalls[3].to, '918008092742');
    assert.strictEqual(inspectPdfBuffer(docDispatchCalls[3].pdfBuffer).pageCount, 3);

    // Mismatched phone rejected cleanly
    const mismatchRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcIndian._id,
      photoIds: ['ph_1', 'ph_2'],
      phone: '+91 9999988888',
      action: 'send_pdf'
    }, { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true });
    assert.strictEqual(mismatchRes.status, 400, 'Spoofed/mismatched phone must be rejected');

    // 6B. Customer without mobile number -> clear error + missingPhone flag, zero fallback
    const jcNoPhone = wrapDoc({
      _id: 'jc_pdf_no_phone',
      jobCardNo: 'MVSS/JC/26-27/190',
      customerId: { _id: 'cust_nophone', name: 'No Phone Customer', mobile: '' },
      customerDetails: { name: 'No Phone Customer', mobile: '918008092742' }, // stale fallback must NOT be used when customerId exists with empty mobile!
      vehicleId: { _id: 'veh_nophone', vehicleNumber: 'TS09AF0000' },
      photos: testJc.photos,
      whatsappHistory: []
    });
    mockJobCards.set(jcNoPhone._id, jcNoPhone);

    const sessionNoPhoneRes = await axios.get(`${baseUrl}/api/jobcards/whatsapp-session?jobCardId=${jcNoPhone._id}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(sessionNoPhoneRes.data.valid, false);
    assert.strictEqual(sessionNoPhoneRes.data.missingPhone, true);
    assert.strictEqual(sessionNoPhoneRes.data.customerId, 'cust_nophone');

    const sendNoPhoneRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcNoPhone._id,
      photoIds: ['ph_1', 'ph_2'],
      action: 'send_pdf'
    }, { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true });
    assert.strictEqual(sendNoPhoneRes.status, 400);
    assert.strictEqual(sendNoPhoneRes.data.missingCustomerPhone, true);
    assert.strictEqual(docDispatchCalls.length, 4, 'Must not send any WhatsApp message without saved customer phone');

    // 6C. Sender disconnected/unregistered blocks outbound dispatch BEFORE calling Meta
    senderRegisteredFlag = false;
    const blockedRegRes = await axios.post(`${baseUrl}/api/jobcards/send-whatsapp-photos`, {
      jobCardId: jcIndian._id,
      photoIds: ['ph_1', 'ph_4'],
      action: 'send_pdf'
    }, { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true });
    assert.strictEqual(blockedRegRes.status, 400);
    assert.strictEqual(blockedRegRes.data.senderNotRegistered, true);
    assert.strictEqual(docDispatchCalls.length, 4, 'Unregistered sender must block sending BEFORE calling Meta API');
    senderRegisteredFlag = true;
    console.log('✔ TEST 6 PASSED: Customer mobile auto-fetch, Indian normalization, missing mobile guard, 3-photo PDF & sender registration guard passed.\n');

    server.close();
    console.log('ALL VEHICLE PHOTO PDF TESTS PASSED CLEANLY.');
  } finally {
    for (const filePath of testFiles) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch (_) {}
    }
  }
}

runTests().catch((err) => {
  console.error('❌ Test failure:', err);
  process.exit(1);
});

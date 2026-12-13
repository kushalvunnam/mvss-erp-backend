const express = require('express');
const axios = require('axios');
const router = express.Router();
const WhatsAppLog = require('../models/WhatsAppLog');
const Customer = require('../models/Customer');
const { auth, restrictTo } = require('../middleware/auth');
const { sendTemplateMessage, syncMetaTemplates, subscribeWebhookApp, maskPhoneNumber, createDocumentTemplate, getAutomationStatus, setAutomationEnabled, isAutomationEnabled, getEffectiveWabaId, getEffectivePhoneNumberId } = require('../services/whatsappService');
const { handleInboundFeedbackReply } = require('../services/feedbackReminderService');
const { handleInboundEstimateReply } = require('../services/estimateApprovalService');

// Automatically run startup Meta audit, webhook subscription check, & template synchronization
if (process.env.META_WA_ACCESS_TOKEN && (process.env.META_WA_PHONE_NUMBER_ID || process.env.META_WA_BUSINESS_ACCOUNT_ID)) {
    setTimeout(async () => {
        try {
            if (typeof syncMetaTemplates !== 'function') return;
            const audit = await syncMetaTemplates();
            if (audit?.wabaVerification?.verified && audit?.webhookSubscription?.subscribed === false && typeof subscribeWebhookApp === 'function') {
                const subRes = await subscribeWebhookApp();
                console.log('[WhatsApp] Startup WABA webhook auto-subscribe result:', JSON.stringify(subRes));
            }
        } catch (err) {
            console.warn('[WhatsApp] Startup Meta sync warning:', err.message);
        }
    }, 2000);
}

// Standalone check for customer 24-hour WhatsApp service window
router.get('/session-status', auth, async (req, res) => {
    try {
        const rawPhone = req.query.phone;
        if (!rawPhone) {
            return res.status(400).json({ error: 'Phone query parameter is required.' });
        }
        const { getCustomerSessionStatus, validateCustomerContact } = require('../services/whatsappService');
        const contactCheck = validateCustomerContact({}, rawPhone);
        if (!contactCheck.valid) {
            return res.json({
                valid: false,
                active: false,
                reason: contactCheck.reason
            });
        }
        const session = await getCustomerSessionStatus(contactCheck.phone);
        return res.json({
            valid: true,
            phone: contactCheck.phone,
            maskedPhone: contactCheck.masked,
            ...session
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =========================================================================
// PHASE 10: WEBHOOK VERIFICATION (GET)
// =========================================================================
router.get('/webhook', (req, res) => {
    const VERIFY_TOKEN = process.env.META_WA_VERIFY_TOKEN;

    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('[WhatsApp] Webhook verified successfully.');
            return res.status(200).send(challenge);
        } else {
            console.error('[WhatsApp] Webhook verification failed! Token mismatch.');
            return res.sendStatus(403);
        }
    }
    return res.status(400).send('Bad Request');
});

// =========================================================================
// PHASE 10 & 11: INCOMING WEBHOOK EVENTS (POST)
// =========================================================================
router.post('/webhook', async (req, res) => {
    try {
        const { verifyWebhookSignature } = require('../services/whatsappService');
        const sigCheck = verifyWebhookSignature(req.rawBody, req.headers['x-hub-signature-256']);
        if (!sigCheck.verified) {
            console.error(`[WhatsApp Webhook] Signature verification failed: ${sigCheck.reason}`);
            return res.status(401).json({ success: false, error: 'Invalid webhook signature' });
        }

        const body = req.body;

        if (body.object === 'whatsapp_business_account') {
            for (const entry of body.entry || []) {
                for (const change of entry.changes || []) {
                    const value = change.value;
                    const metadataPhoneId = value.metadata?.phone_number_id;
                    const metadataDisplayPhone = value.metadata?.display_phone_number;
                    if (metadataPhoneId) {
                        console.log(`[WhatsApp Webhook] Processing event for Phone Number ID: ${metadataPhoneId} (${metadataDisplayPhone || 'N/A'})`);
                    }

                    // 1. Handle Delivery Status Updates (sent, delivered, read, failed)
                    if (value.statuses && value.statuses.length > 0) {
                        for (const status of value.statuses) {
                            const messageId = status.id;
                            const statusString = status.status; // 'sent', 'delivered', 'read', 'failed'
                            const statusTimestamp = status.timestamp ? new Date(Number(status.timestamp) * 1000) : new Date();
                            
                            let updatePayload = { 
                                status: statusString,
                                lastAttemptAt: statusTimestamp
                            };
                            if (statusString === 'delivered') {
                                updatePayload.deliveredAt = statusTimestamp;
                            } else if (statusString === 'read') {
                                updatePayload.readAt = statusTimestamp;
                            } else if (statusString === 'failed') {
                                const errObj = status.errors?.[0];
                                updatePayload.errorMessage = errObj ? `${errObj.title ? `[${errObj.title}] ` : ''}${errObj.message || 'Unknown Meta Error'}${errObj.error_data?.details ? ` (${errObj.error_data.details})` : ''}` : 'Unknown Meta Error';
                                updatePayload.metaErrorCode = String(errObj?.code || '');
                            }

                            // Update our log asynchronously
                            await WhatsAppLog.findOneAndUpdate({ messageId }, { $set: updatePayload });

                            // Synchronize delivery status directly to Estimate.whatsappHistory and Invoice.whatsappHistory
                            const syncDocumentHistoryWebhook = async (Model, modelLabel, includeTrackingStatus = false) => {
                                try {
                                    const updateFields = {
                                        'whatsappHistory.$[elem].status': statusString
                                    };
                                    const trackingUpdate = includeTrackingStatus
                                        ? (statusString === 'sent' ? 'SENT'
                                            : statusString === 'delivered' ? 'DELIVERED'
                                            : statusString === 'read' ? 'READ'
                                            : statusString === 'failed' ? 'FAILED'
                                            : statusString === 'accepted' ? 'SUBMITTED' : null)
                                        : null;
                                    if (trackingUpdate) {
                                        updateFields['whatsappHistory.$[elem].trackingStatus'] = trackingUpdate;
                                    }
                                    if (statusString === 'delivered') {
                                        updateFields['whatsappHistory.$[elem].deliveredAt'] = statusTimestamp;
                                    } else if (statusString === 'read') {
                                        updateFields['whatsappHistory.$[elem].deliveredAt'] = statusTimestamp;
                                        updateFields['whatsappHistory.$[elem].readAt'] = statusTimestamp;
                                    } else if (statusString === 'failed') {
                                        const errObj = status.errors?.[0];
                                        const errorText = errObj
                                            ? `[Code ${errObj.code}] ${errObj.title || 'Error'}: ${errObj.message || ''}${errObj.error_data?.details ? ` (${errObj.error_data.details})` : ''}`
                                            : 'Meta Delivery Failed';
                                        updateFields['whatsappHistory.$[elem].error'] = errorText;
                                        updateFields['whatsappHistory.$[elem].failedAt'] = statusTimestamp;
                                    }

                                    let modifiedCount = 0;
                                    try {
                                        const updateResult = await Model.updateMany(
                                            { 'whatsappHistory.messageId': messageId },
                                            { $set: updateFields },
                                            { arrayFilters: [{ 'elem.messageId': messageId }] }
                                        );
                                        modifiedCount = updateResult?.modifiedCount || 0;
                                    } catch (arrayFilterErr) {
                                        // Fallback for mocked/older stores without arrayFilters support
                                        const matchedDocs = await Model.find({ 'whatsappHistory.messageId': messageId });
                                        for (const docItem of matchedDocs || []) {
                                            let changed = false;
                                            for (const histItem of docItem.whatsappHistory || []) {
                                                if (histItem.messageId === messageId) {
                                                    histItem.status = statusString;
                                                    if (trackingUpdate) histItem.trackingStatus = trackingUpdate;
                                                    if (statusString === 'delivered') histItem.deliveredAt = statusTimestamp;
                                                    else if (statusString === 'read') {
                                                        histItem.deliveredAt = histItem.deliveredAt || statusTimestamp;
                                                        histItem.readAt = statusTimestamp;
                                                    } else if (statusString === 'failed') {
                                                        const errObj = status.errors?.[0];
                                                        histItem.error = errObj
                                                            ? `[Code ${errObj.code}] ${errObj.title || 'Error'}: ${errObj.message || ''}`
                                                            : 'Meta Delivery Failed';
                                                        histItem.failedAt = statusTimestamp;
                                                    }
                                                    changed = true;
                                                }
                                            }
                                            if (changed && typeof docItem.save === 'function') {
                                                await docItem.save();
                                                modifiedCount++;
                                            }
                                        }
                                    }
                                    if (modifiedCount > 0) {
                                        console.log(`[WhatsApp Webhook] Synced status '${statusString}' for messageId ${messageId} to ${modifiedCount} ${modelLabel} record(s)`);
                                    }
                                } catch (syncErr) {
                                    console.warn(`[WhatsApp Webhook] Error syncing status to ${modelLabel}.whatsappHistory:`, syncErr.message);
                                }
                            };

                            await syncDocumentHistoryWebhook(require('../models/Estimate'), 'Estimate', false);
                            await syncDocumentHistoryWebhook(require('../models/Invoice'), 'Invoice', true);

                            // Synchronize delivery status directly to JobCard.whatsappHistory and individual items
                            try {
                                const JobCard = require('../models/JobCard');
                                const mapToTrackingStatus = (st) => {
                                    if (st === 'sent') return 'SENT';
                                    if (st === 'delivered') return 'DELIVERED';
                                    if (st === 'read') return 'READ';
                                    if (st === 'failed') return 'FAILED';
                                    if (st === 'accepted') return 'SUBMITTED';
                                    return null;
                                };
                                const trackingUpdate = mapToTrackingStatus(statusString);
                                const matchedJobCards = await JobCard.find({
                                    $or: [
                                        { 'whatsappHistory.items.messageId': messageId },
                                        { 'whatsappHistory.messageIds': messageId },
                                        { 'whatsappHistory.messageId': messageId }
                                    ]
                                });

                                for (const jobCard of matchedJobCards) {
                                    let jcModified = false;
                                    for (const h of jobCard.whatsappHistory || []) {
                                        let itemMatched = false;
                                        if (Array.isArray(h.items)) {
                                            for (const it of h.items) {
                                                if (it.messageId && it.messageId === messageId) {
                                                    itemMatched = true;
                                                    it.status = statusString;
                                                    if (trackingUpdate) it.trackingStatus = trackingUpdate;
                                                    if (statusString === 'sent') it.sentAt = it.sentAt || statusTimestamp;
                                                    else if (statusString === 'delivered') it.deliveredAt = statusTimestamp;
                                                    else if (statusString === 'read') it.readAt = statusTimestamp;
                                                    else if (statusString === 'failed') {
                                                        const errObj = status.errors?.[0];
                                                        it.error = errObj ? `[Code ${errObj.code}] ${errObj.title || 'Error'}: ${errObj.message || ''}` : 'Meta Delivery Failed';
                                                        it.failedAt = statusTimestamp;
                                                    }
                                                    jcModified = true;
                                                }
                                            }
                                        }

                                        // Check if webhook status is for the template notification message (not individual photos or final PDF)
                                        const isTemplateWebhook = Boolean(h.templateMessageId && h.templateMessageId === messageId && !itemMatched);
                                        if (isTemplateWebhook) {
                                            h.templateStatus = statusString;
                                            if (statusString === 'delivered') h.templateDeliveredAt = statusTimestamp;
                                            else if (statusString === 'read') h.templateReadAt = statusTimestamp;
                                            else if (statusString === 'failed') {
                                                const errObj = status.errors?.[0];
                                                h.templateError = errObj ? `[Code ${errObj.code}] ${errObj.title || 'Error'}: ${errObj.message || ''}` : 'Meta Template Delivery Failed';
                                                h.templateFailedAt = statusTimestamp;
                                                h.error = h.templateError;
                                                h.errorMessage = h.templateError;
                                                h.metaErrorCode = String(errObj?.code || '');
                                            }
                                            h.lastAttemptAt = statusTimestamp;
                                            jcModified = true;
                                            continue;
                                        }

                                        // Handle single combined PDF status updates across both batch entry and all contained photo items
                                        const isBatchPdfMatch = h.deliveryMode === 'pdf' && (
                                            h.messageId === messageId ||
                                            (Array.isArray(h.messageIds) && h.messageIds.includes(messageId))
                                        );

                                        if (isBatchPdfMatch && Array.isArray(h.items) && h.items.length > 0) {
                                            for (const it of h.items) {
                                                it.status = statusString;
                                                if (trackingUpdate) it.trackingStatus = trackingUpdate;
                                                it.messageId = it.messageId || messageId;
                                                if (statusString === 'sent') it.sentAt = it.sentAt || statusTimestamp;
                                                else if (statusString === 'delivered') it.deliveredAt = it.deliveredAt || statusTimestamp;
                                                else if (statusString === 'read') {
                                                    it.deliveredAt = it.deliveredAt || statusTimestamp;
                                                    it.readAt = it.readAt || statusTimestamp;
                                                } else if (statusString === 'failed') {
                                                    const errObj = status.errors?.[0];
                                                    it.error = errObj ? `[Code ${errObj.code}] ${errObj.title || 'Error'}: ${errObj.message || ''}` : 'Meta Delivery Failed';
                                                    it.failedAt = statusTimestamp;
                                                }
                                            }
                                            jcModified = true;
                                        }

                                        if (isBatchPdfMatch || itemMatched || h.messageId === messageId || (h.messageIds && h.messageIds.includes(messageId))) {
                                            if (Array.isArray(h.items) && h.items.length > 0) {
                                                const hasDispatchedPhoto = h.items.some(i => Boolean(i.messageId) || ['sent', 'accepted', 'delivered', 'read', 'failed'].includes(i.status));
                                                if (hasDispatchedPhoto) {
                                                    const allRead = h.items.every(i => i.status === 'read');
                                                    const allDelivered = h.items.every(i => ['delivered', 'read'].includes(i.status));
                                                    const allFailed = h.items.every(i => i.status === 'failed');
                                                    const anyFailed = h.items.some(i => i.status === 'failed');
                                                    const anyDelivered = h.items.some(i => ['delivered', 'read'].includes(i.status));
                                                    const anyPendingWebhook = h.items.some(i => ['sent', 'accepted', 'sending'].includes(i.status));

                                                    if (allRead) {
                                                        h.status = 'read';
                                                        h.trackingStatus = 'READ';
                                                        h.readAt = statusTimestamp;
                                                    } else if (allDelivered) {
                                                        h.status = 'delivered';
                                                        h.trackingStatus = 'DELIVERED';
                                                        h.deliveredAt = statusTimestamp;
                                                    } else if (allFailed) {
                                                        h.status = 'failed';
                                                        h.trackingStatus = 'FAILED';
                                                        h.failedAt = statusTimestamp;
                                                    } else if (anyFailed && anyDelivered) {
                                                        h.status = 'partial';
                                                        h.trackingStatus = 'FAILED';
                                                    } else if (anyFailed && !anyPendingWebhook) {
                                                        h.status = 'partial';
                                                        h.trackingStatus = 'FAILED';
                                                    } else if (h.status !== 'pending_session') {
                                                        h.status = anyPendingWebhook ? 'sent' : statusString;
                                                        h.trackingStatus = trackingUpdate || 'SENT';
                                                    }
                                                }
                                            } else if (h.status !== 'pending_session') {
                                                h.status = statusString;
                                                if (trackingUpdate) h.trackingStatus = trackingUpdate;
                                                if (statusString === 'delivered') h.deliveredAt = statusTimestamp;
                                                else if (statusString === 'read') h.readAt = statusTimestamp;
                                                else if (statusString === 'failed') {
                                                    const errObj = status.errors?.[0];
                                                    h.error = errObj ? `[Code ${errObj.code}] ${errObj.title || 'Error'}: ${errObj.message || ''}` : 'Meta Delivery Failed';
                                                    h.errorMessage = h.error;
                                                    h.metaErrorCode = String(errObj?.code || '');
                                                    h.failedAt = statusTimestamp;
                                                }
                                            }
                                            if (h.trackingStatus && h.status !== 'pending_session') {
                                                if (!Array.isArray(h.statusTimeline)) h.statusTimeline = [];
                                                if (!h.statusTimeline.some(tl => tl.stage === h.trackingStatus)) {
                                                    h.statusTimeline.push({ stage: h.trackingStatus, at: statusTimestamp, details: `Meta webhook status=${statusString}` });
                                                }
                                            }
                                            h.lastAttemptAt = statusTimestamp;
                                            jcModified = true;
                                        }
                                    }
                                    if (jcModified) {
                                        await jobCard.save();
                                        console.log(`[WhatsApp Webhook] Synced status '${statusString}' for messageId ${messageId} to JobCard ${jobCard.jobCardNo}`);
                                    }
                                }
                            } catch (jcSyncErr) {
                                console.warn('[WhatsApp Webhook] Error syncing status to JobCard.whatsappHistory:', jcSyncErr.message);
                            }

                            console.log(`[WhatsApp Webhook] [Stage 7] Webhook delivery status received: MessageId=${messageId}, Status=${statusString}${statusString === 'failed' ? `, Error=${updatePayload.errorMessage}` : ''}`);
                        }
                    }

                    // 2. Handle Incoming Messages (Customer replying to WABA)
                    if (value.messages && value.messages.length > 0) {
                        for (const message of value.messages) {
                            const fromPhone = message.from; // Customer's phone number
                            const messageId = message.id;
                            const messageType = message.type;
                            
                            // Check for duplicates
                            const existingInbound = await WhatsAppLog.findOne({ messageId });
                            if (existingInbound) continue;
                            
                            const maskedFrom = fromPhone ? fromPhone.substring(0, 3) + '****' + fromPhone.slice(-3) : 'unknown';
                            console.log(`[WhatsApp Webhook] Inbound message received from ${maskedFrom}`);

                            let recipientName = 'Inbound Customer';
                            let relatedEntity = null;
                            let onModel = undefined;

                            // 1. Process customer estimate approval / rejection reply
                            try {
                                const estReplyResult = await handleInboundEstimateReply({
                                    fromPhone,
                                    messageType,
                                    messageText: message.text?.body,
                                    interactiveData: message.interactive,
                                    buttonData: message.button,
                                    messageId
                                });

                                if (estReplyResult && estReplyResult.processed && estReplyResult.estimate) {
                                    relatedEntity = estReplyResult.estimate._id;
                                    onModel = 'Estimate';
                                    recipientName = estReplyResult.customerName || recipientName;
                                    console.log(`[WhatsApp Webhook] Successfully processed estimate ${estReplyResult.action} reply for Estimate ${estReplyResult.estimateNo}`);
                                }
                            } catch (estReplyErr) {
                                console.warn('[WhatsApp Webhook] Inbound estimate reply error:', estReplyErr.message || estReplyErr);
                            }

                            // 2. Process customer feedback reply if message is text and not already handled
                            if (!relatedEntity && messageType === 'text' && message.text?.body) {
                                try {
                                    const feedbackResult = await handleInboundFeedbackReply({
                                        fromPhone,
                                        messageText: message.text.body,
                                        messageId
                                    });

                                    if (feedbackResult && feedbackResult.processed && feedbackResult.reminder) {
                                        relatedEntity = feedbackResult.reminder._id;
                                        onModel = 'FeedbackReminder';
                                        recipientName = feedbackResult.reminder.customerName || recipientName;
                                    }
                                } catch (replyErr) {
                                    console.warn('[WhatsApp Webhook] Inbound feedback reply processing error:', replyErr.message || replyErr);
                                }
                            }

                            // If recipientName is still generic, attempt to resolve via Customer model
                            if (recipientName === 'Inbound Customer' && fromPhone) {
                                try {
                                    const digits = String(fromPhone).replace(/\D/g, '');
                                    const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
                                    const cust = await Customer.findOne({
                                        $or: [
                                            { mobile: fromPhone },
                                            { mobile: `+${fromPhone}` },
                                            { mobile: last10 },
                                            { mobile: `+91${last10}` },
                                            { mobile: new RegExp(last10 + '$') }
                                        ]
                                    });
                                    if (cust?.name) {
                                        recipientName = cust.name;
                                        if (!relatedEntity) {
                                            relatedEntity = cust._id;
                                            onModel = 'Customer';
                                        }
                                    }
                                } catch (custErr) {
                                    // Ignore customer lookup errors
                                }
                            }

                            // Store inbound message in WhatsAppLog using atomic upsert (prevents E11000 duplicate key error)
                            await WhatsAppLog.findOneAndUpdate(
                                { messageId },
                                {
                                    $setOnInsert: {
                                        recipientName,
                                        recipientPhone: fromPhone,
                                        senderPhone: metadataDisplayPhone || '919177177509',
                                        phoneNumberId: metadataPhoneId || '1372086429332074',
                                        messageType: 'text',
                                        direction: 'inbound',
                                        status: 'delivered',
                                        messageId: messageId,
                                        errorMessage: messageType === 'text' ? message.text.body : `Received non-text message: ${messageType}`,
                                        idempotencyKey: `inbound_${messageId}`,
                                        ...(relatedEntity && onModel ? { relatedEntity, onModel } : {}),
                                        createdAt: new Date()
                                    }
                                },
                                { upsert: true, new: true }
                            );

                            // 3. Auto-deliver queued Customer Estimate PDF now that customer has engaged (24h window open)
                            try {
                                const Estimate = require('../models/Estimate');
                                const { sendDocumentMessage } = require('../services/whatsappService');
                                const digits = String(fromPhone).replace(/\D/g, '');
                                const last10 = digits.length >= 10 ? digits.slice(-10) : digits;

                                const pendingEstimates = await Estimate.find({
                                    'whatsappHistory': {
                                        $elemMatch: {
                                            stage: 'DOCUMENT_ESTIMATE_PDF',
                                            status: 'pending_session'
                                        }
                                    }
                                }).sort({ updatedAt: -1 });

                                for (const est of pendingEstimates) {
                                    const matchingHist = est.whatsappHistory.find(h =>
                                        h.stage === 'DOCUMENT_ESTIMATE_PDF' &&
                                        h.status === 'pending_session' &&
                                        h.recipientPhone &&
                                        String(h.recipientPhone).replace(/\D/g, '').endsWith(last10)
                                    );

                                    if (matchingHist) {
                                        const mongoose = require('mongoose');
                                        const canAtomicEstLock = mongoose.isValidObjectId(est._id) &&
                                            mongoose.isValidObjectId(matchingHist._id) &&
                                            typeof Estimate.findOneAndUpdate === 'function';

                                        if (canAtomicEstLock) {
                                            const lockedEst = await Estimate.findOneAndUpdate(
                                                {
                                                    _id: est._id,
                                                    whatsappHistory: {
                                                        $elemMatch: {
                                                            _id: matchingHist._id,
                                                            status: 'pending_session'
                                                        }
                                                    }
                                                },
                                                { $set: { 'whatsappHistory.$.status': 'sending' } },
                                                { new: true }
                                            );
                                            if (!lockedEst) {
                                                console.log(`[WhatsApp Webhook] Queued Estimate PDF ${matchingHist._id} already locked by another worker. Skipping duplicate dispatch.`);
                                                continue;
                                            }
                                        } else {
                                            if (matchingHist.status !== 'pending_session') continue;
                                            matchingHist.status = 'sending';
                                            if (typeof est.save === 'function') await est.save();
                                        }

                                        console.log(`[WhatsApp Webhook] Auto-delivering queued PDF for Estimate ${est.estimateNo} to ${fromPhone} (24h window active)`);
                                        const serverBase = process.env.PUBLIC_API_URL || process.env.API_BASE_URL || 'https://mvss-erp-backend.onrender.com';
                                        const pdfUrl = est.pdfUrl || `${serverBase}/api/estimates/public/customer-pdf/${est._id}.pdf`;
                                        const cleanEstNo = String(est.estimateNo || 'EST').replace(/[^a-zA-Z0-9_-]/g, '_');
                                        const docFilename = `Customer_Estimate_${cleanEstNo}.pdf`;
                                        const estBatchKey = matchingHist._id || (matchingHist.sentAt ? new Date(matchingHist.sentAt).getTime() : 'queued');

                                        try {
                                            const docRes = await sendDocumentMessage({
                                                to: fromPhone,
                                                documentUrl: pdfUrl,
                                                filename: docFilename,
                                                caption: `Customer Estimate - ${est.estimateNo}`,
                                                recipientName: recipientName || 'Valued Customer',
                                                relatedEntity: est._id,
                                                onModel: 'Estimate',
                                                idempotencyKey: `auto_doc_${est._id}_${estBatchKey}`
                                            });

                                            if (docRes?.messageId) {
                                                const freshEst = canAtomicEstLock ? await Estimate.findById(est._id) : est;
                                                const targetHist = freshEst?.whatsappHistory?.find(h => String(h._id) === String(matchingHist._id)) || matchingHist;
                                                targetHist.status = 'sent';
                                                targetHist.messageId = docRes.messageId;
                                                targetHist.sentAt = new Date();
                                                await (freshEst || est).save();
                                                console.log(`[WhatsApp Webhook] Queued Customer Estimate PDF delivered successfully: wamid=${docRes.messageId}`);
                                            } else {
                                                const freshEst = canAtomicEstLock ? await Estimate.findById(est._id) : est;
                                                const targetHist = freshEst?.whatsappHistory?.find(h => String(h._id) === String(matchingHist._id)) || matchingHist;
                                                targetHist.status = 'pending_session';
                                                await (freshEst || est).save();
                                            }
                                        } catch (pdfSendErr) {
                                            const freshEst = canAtomicEstLock ? await Estimate.findById(est._id) : est;
                                            const targetHist = freshEst?.whatsappHistory?.find(h => String(h._id) === String(matchingHist._id)) || matchingHist;
                                            targetHist.status = 'pending_session';
                                            targetHist.error = pdfSendErr.message || String(pdfSendErr);
                                            await (freshEst || est).save();
                                            console.warn(`[WhatsApp Webhook] Failed to deliver queued PDF for Estimate ${est.estimateNo}:`, pdfSendErr.message || pdfSendErr);
                                        }
                                    }
                                }
                            } catch (queuedDocErr) {
                                console.warn('[WhatsApp Webhook] Error checking queued estimate documents:', queuedDocErr.message || queuedDocErr);
                            }

                            // 4. Auto-deliver queued Job Card photos (single PDF by default) now that customer has engaged (24h window open)
                            try {
                                const JobCard = require('../models/JobCard');
                                const { sendImageMessage, sendDocumentMessage, isCustomerSessionActive } = require('../services/whatsappService');
                                const { uploadPhotoFile, downloadPhotoStream, photoExists } = require('../utils/gridfs');
                                const { resolveJobCardPhotoMedia, streamToBuffer } = require('../utils/photoMedia');
                                const { generateVehiclePhotosPdf, buildVehiclePhotoPdfFilename } = require('../utils/vehiclePhotoPdf');
                                const mongoose = require('mongoose');
                                const digits = String(fromPhone).replace(/\D/g, '');
                                const last10 = digits.length >= 10 ? digits.slice(-10) : digits;

                                // Confirm 24-hour customer service window is active after customer reply
                                const windowOpen = await isCustomerSessionActive(fromPhone);
                                if (!windowOpen) {
                                    console.warn(`[WhatsApp Webhook] Inbound reply received from ${fromPhone}, but 24h session check returned inactive.`);
                                } else {
                                    const pendingJobCards = await JobCard.find({
                                        'whatsappHistory': {
                                            $elemMatch: {
                                                stage: 'VEHICLE_PHOTOS',
                                                status: 'pending_session'
                                            }
                                        }
                                    }).sort({ updatedAt: -1 });

                                    for (const jc of pendingJobCards) {
                                        const matchingEntries = (jc.whatsappHistory || []).filter(h =>
                                            h.stage === 'VEHICLE_PHOTOS' &&
                                            h.status === 'pending_session' &&
                                            h.recipientPhone &&
                                            String(h.recipientPhone).replace(/\D/g, '').endsWith(last10)
                                        );

                                        for (const queueItem of matchingEntries) {
                                            const replyNow = new Date();
                                            const canAtomicLock = mongoose.isValidObjectId(jc._id) &&
                                                mongoose.isValidObjectId(queueItem._id) &&
                                                typeof JobCard.findOneAndUpdate === 'function';

                                            if (canAtomicLock) {
                                                const lockedJc = await JobCard.findOneAndUpdate(
                                                    {
                                                        _id: jc._id,
                                                        whatsappHistory: {
                                                            $elemMatch: {
                                                                _id: queueItem._id,
                                                                status: 'pending_session'
                                                            }
                                                        }
                                                    },
                                                    {
                                                        $set: {
                                                            'whatsappHistory.$.status': 'sending',
                                                            'whatsappHistory.$.customerReplied': true,
                                                            'whatsappHistory.$.customerRepliedAt': replyNow
                                                        }
                                                    },
                                                    { new: true }
                                                );
                                                if (!lockedJc) {
                                                    console.log(`[WhatsApp Webhook] Queue ${queueItem._id} already locked by another worker. Skipping duplicate dispatch.`);
                                                    continue;
                                                }
                                            }
                                            // Update in-memory reference (and persist for non-ObjectId test mocks)
                                            queueItem.status = 'sending';
                                            queueItem.customerReplied = true;
                                            queueItem.customerRepliedAt = replyNow;
                                            if (!canAtomicLock) {
                                                await jc.save();
                                            }

                                            const vehNo = queueItem.vehicleNumber || jc.vehicleId?.vehicleNumber || jc.vehicleDetails?.vehicleNumber || 'Vehicle';
                                            const jcNo = queueItem.jobCardNo || jc.jobCardNo || 'Job Card';
                                            const custName = queueItem.recipientName || jc.customerDetails?.name || 'Valued Customer';
                                            const serverBase = process.env.PUBLIC_API_URL || process.env.API_BASE_URL || 'https://mvss-erp-backend.onrender.com';
                                            const sentWamids = [];

                                        // Ensure items array is populated
                                        if (!Array.isArray(queueItem.items) || queueItem.items.length === 0) {
                                            const rawPhotoIds = queueItem.photoIds || [];
                                            const rawUrls = queueItem.photoUrls || [];
                                            const count = Math.max(rawPhotoIds.length, rawUrls.length);
                                            queueItem.items = [];
                                            for (let i = 0; i < count; i++) {
                                                const pId = rawPhotoIds[i] || (jc.photos?.[i] ? String(jc.photos[i]._id || jc.photos[i].publicId) : `photo_${i}`);
                                                const u = rawUrls[i] || (jc.photos?.[i]?.url || '');
                                                queueItem.items.push({
                                                  photoId: String(pId),
                                                  url: u,
                                                  photoType: jc.photos?.find(p => String(p._id) === String(pId))?.photoType || 'Vehicle',
                                                  status: 'queued',
                                                  messageId: null,
                                                  caption: queueItem.caption || `Vehicle photo [${i + 1}/${count}] for Job Card ${jc.jobCardNo}`
                                                });
                                            }
                                        }

                                        const totalPhotos = queueItem.items.length;
                                        const batchKey = queueItem._id || queueItem.templateMessageId || (queueItem.templateSubmittedAt ? new Date(queueItem.templateSubmittedAt).getTime() : Date.now());
                                        const canAtomicPersist = mongoose.isValidObjectId(jc._id) && mongoose.isValidObjectId(queueItem._id);

                                        // Default PDF mode: deliver all queued photos in ONE WhatsApp document message
                                        if (queueItem.deliveryMode !== 'images') {
                                            console.log(`[WhatsApp Webhook] Auto-delivering queued PDF (${totalPhotos} photos) for Job Card ${jcNo} (${vehNo}) to ${fromPhone} (24h window active)`);
                                            let pdfBuffer = null;
                                            let pdfFilename = queueItem.pdfFilename || buildVehiclePhotoPdfFilename(jcNo);
                                            let pdfFileId = queueItem.pdfFileId || null;

                                            try {
                                                // Try loading pre-generated PDF from GridFS cache if available
                                                if (pdfFileId && mongoose.isValidObjectId(pdfFileId) && mongoose.connection?.readyState === 1) {
                                                    try {
                                                        const existsMeta = await photoExists(pdfFileId);
                                                        if (existsMeta) {
                                                            const stream = downloadPhotoStream(pdfFileId);
                                                            pdfBuffer = await streamToBuffer(stream);
                                                        }
                                                    } catch (gridReadErr) {
                                                        console.warn(`[WhatsApp Webhook] Could not read cached PDF '${pdfFileId}' from GridFS; regenerating:`, gridReadErr.message);
                                                        pdfBuffer = null;
                                                    }
                                                }

                                                // Fallback/Regenerate PDF cleanly from untouched original JobCard photos
                                                if (!pdfBuffer || pdfBuffer.length === 0) {
                                                    const orderedPhotos = [];
                                                    for (const item of queueItem.items) {
                                                        const matched = (jc.photos || []).find(p =>
                                                            String(p._id || p.publicId || p.url) === String(item.photoId) || (item.url && p.url === item.url)
                                                        );
                                                        if (matched) orderedPhotos.push(matched);
                                                        else if (item.url) orderedPhotos.push({ url: item.url, photoType: item.photoType });
                                                    }
                                                    const pdfResult = await generateVehiclePhotosPdf({
                                                        jobCardNo: jcNo,
                                                        vehicleNumber: vehNo,
                                                        customerName: custName,
                                                        photos: orderedPhotos,
                                                        serverBase,
                                                        mongoose,
                                                        downloadPhotoStream,
                                                        photoExists
                                                    });
                                                    pdfBuffer = pdfResult.buffer;
                                                    pdfFilename = pdfResult.filename || pdfFilename;
                                                    if (!pdfFileId && mongoose.connection?.readyState === 1 && mongoose.connection?.db) {
                                                        try {
                                                            const newId = await uploadPhotoFile(pdfBuffer, pdfFilename, 'application/pdf');
                                                            if (newId) pdfFileId = String(newId);
                                                        } catch (_) {}
                                                    }
                                                }

                                                let docCaption = String(queueItem.caption || `Hello ${custName}, please find all ${totalPhotos} vehicle photos in this PDF for Vehicle ${vehNo} (Job Card ${jcNo}) at MVSS Automobiles.`).trim();
                                                if (!docCaption.includes(jcNo) || !docCaption.includes(vehNo)) {
                                                    docCaption = `${docCaption} (Vehicle: ${vehNo} | Job Card: ${jcNo})`;
                                                }

                                                const docRes = await sendDocumentMessage({
                                                    to: fromPhone,
                                                    pdfBuffer,
                                                    documentUrl: pdfFileId ? `${serverBase}/api/jobcards/photo/${pdfFileId}` : undefined,
                                                    filename: pdfFilename,
                                                    caption: docCaption,
                                                    recipientName: custName,
                                                    relatedEntity: jc._id,
                                                    onModel: 'JobCard',
                                                    idempotencyKey: `auto_pdf_${jc._id}_${batchKey}`
                                                });

                                                if (docRes && docRes.messageId) {
                                                    const sentAt = new Date();
                                                    const freshJc = canAtomicPersist ? await JobCard.findById(jc._id) : null;
                                                    const freshQueue = (freshJc && typeof freshJc.whatsappHistory?.id === 'function' ? freshJc.whatsappHistory.id(queueItem._id) : null) || queueItem;

                                                    freshQueue.deliveryMode = 'pdf';
                                                    freshQueue.pdfFilename = pdfFilename;
                                                    freshQueue.pdfFileId = pdfFileId;
                                                    freshQueue.pdfPageCount = totalPhotos;
                                                    freshQueue.autoDeliveredAt = sentAt;
                                                    freshQueue.sentAt = sentAt;
                                                    freshQueue.lastAttemptAt = sentAt;
                                                    freshQueue.messageId = docRes.messageId;
                                                    freshQueue.messageIds = [docRes.messageId];
                                                    freshQueue.error = null;
                                                    freshQueue.errorMessage = null;

                                                    // Preserve delivered/read if webhook already arrived while upload completed
                                                    const curItems = freshQueue.items || queueItem.items || [];
                                                    curItems.forEach((it) => {
                                                        if (!['delivered', 'read'].includes(it.status)) {
                                                            it.status = 'sent';
                                                        }
                                                        it.messageId = docRes.messageId;
                                                        it.sentAt = it.sentAt || sentAt;
                                                        it.error = null;
                                                    });

                                                    const allRead = curItems.length > 0 && curItems.every(i => i.status === 'read');
                                                    const allDelivered = curItems.length > 0 && curItems.every(i => i.status === 'delivered' || i.status === 'read');
                                                    if (!['delivered', 'read'].includes(freshQueue.status)) {
                                                        freshQueue.status = allRead ? 'read' : (allDelivered ? 'delivered' : 'accepted');
                                                    }
                                                    freshQueue.trackingStatus = allRead ? 'READ' : (allDelivered ? 'DELIVERED' : 'SUBMITTED');
                                                    if (docRes.mediaId) freshQueue.mediaId = docRes.mediaId;
                                                    if (!Array.isArray(freshQueue.statusTimeline)) freshQueue.statusTimeline = [];
                                                    freshQueue.statusTimeline.push(
                                                        { stage: 'PDF_GENERATED', at: sentAt, details: `${pdfFilename} (${totalPhotos} page(s))` },
                                                        ...(docRes.mediaId ? [{ stage: 'MEDIA_UPLOADED', at: sentAt, details: `mediaId=${docRes.mediaId}` }] : []),
                                                        { stage: freshQueue.trackingStatus, at: sentAt, details: `wamid=${docRes.messageId}` }
                                                    );

                                                    await (freshJc || jc).save();
                                                    console.log(`[WhatsApp Webhook] Auto-delivered 1 PDF document (${pdfFilename}, ${totalPhotos} pages, wamid=${docRes.messageId}) for ${fromPhone} (Job Card ${jcNo}).`);
                                                } else {
                                                    throw new Error(docRes?.error || 'Meta API did not return a message ID for PDF document.');
                                                }
                                            } catch (pdfAutoErr) {
                                                console.error('[WhatsApp Webhook] Auto-deliver PDF error:', pdfAutoErr.message || pdfAutoErr);
                                                const failAt = new Date();
                                                queueItem.status = 'failed';
                                                queueItem.failedAt = failAt;
                                                queueItem.error = pdfAutoErr.message || 'Failed to send queued PDF after customer reply.';
                                                queueItem.errorMessage = queueItem.error;
                                                queueItem.items.forEach(it => {
                                                    it.status = 'failed';
                                                    it.failedAt = failAt;
                                                    it.error = queueItem.error;
                                                });
                                                await jc.save();
                                            }
                                            continue;
                                        }

                                        console.log(`[WhatsApp Webhook] Auto-delivering queued legacy image batch for Job Card ${jcNo} (${vehNo}) to ${fromPhone}`);

                                        for (let pIdx = 0; pIdx < totalPhotos; pIdx++) {
                                            const item = queueItem.items[pIdx];
                                            // Skip already submitted/delivered photos for webhook retry safety
                                            if (['sent', 'accepted', 'delivered', 'read'].includes(item.status) && item.messageId) {
                                                sentWamids.push(item.messageId);
                                                continue;
                                            }

                                            const matchingPhoto = (jc.photos || []).find(p =>
                                                String(p._id || p.publicId || p.url) === String(item.photoId) || (item.url && p.url === item.url)
                                            );

                                            item.status = 'sending';
                                            let captionText = item.caption || `${queueItem.caption || 'Vehicle Photo'}${totalPhotos > 1 ? ` [${pIdx + 1}/${totalPhotos}]` : ''}`;
                                            if (!captionText.includes(jcNo) || !captionText.includes(vehNo)) {
                                                captionText = `${captionText} (Vehicle: ${vehNo} | Job Card: ${jcNo})`;
                                            }

                                            try {
                                                const media = await resolveJobCardPhotoMedia({
                                                    photo: matchingPhoto,
                                                    photoUrl: item.url || matchingPhoto?.url || '',
                                                    serverBase,
                                                    mongoose,
                                                    downloadPhotoStream,
                                                    photoExists
                                                });

                                                const imgRes = await sendImageMessage({
                                                    to: fromPhone,
                                                    imageUrl: media.finalUrl,
                                                    imageBuffer: media.buffer,
                                                    filename: media.filename || matchingPhoto?.originalName || `vehicle_photo_${pIdx + 1}.jpg`,
                                                    mimeType: media.mimeType || 'image/jpeg',
                                                    caption: captionText,
                                                    recipientName: queueItem.recipientName || 'Valued Customer',
                                                    relatedEntity: jc._id,
                                                    onModel: 'JobCard',
                                                    idempotencyKey: `auto_photo_${jc._id}_${item.photoId || pIdx}_${batchKey}`
                                                });
                                                if (imgRes && imgRes.messageId) {
                                                    const itemSentAt = new Date();
                                                    item.status = 'sent';
                                                    item.messageId = imgRes.messageId;
                                                    item.sentAt = itemSentAt;
                                                    item.error = null;
                                                    sentWamids.push(imgRes.messageId);
                                                    // Persist item messageId & sent status immediately in MongoDB so early delivery webhooks never race with later uploads
                                                    if (canAtomicPersist) {
                                                        await JobCard.updateOne(
                                                            { _id: jc._id, 'whatsappHistory._id': queueItem._id },
                                                            {
                                                                $set: {
                                                                    [`whatsappHistory.$.items.${pIdx}.status`]: 'sent',
                                                                    [`whatsappHistory.$.items.${pIdx}.messageId`]: imgRes.messageId,
                                                                    [`whatsappHistory.$.items.${pIdx}.sentAt`]: itemSentAt,
                                                                    [`whatsappHistory.$.items.${pIdx}.error`]: null
                                                                },
                                                                $addToSet: { 'whatsappHistory.$.messageIds': imgRes.messageId }
                                                            }
                                                        );
                                                    }
                                                } else {
                                                    const failAt = new Date();
                                                    item.status = 'failed';
                                                    item.error = 'Meta API did not return a message ID.';
                                                    item.failedAt = failAt;
                                                    if (canAtomicPersist) {
                                                        await JobCard.updateOne(
                                                            { _id: jc._id, 'whatsappHistory._id': queueItem._id },
                                                            {
                                                                $set: {
                                                                    [`whatsappHistory.$.items.${pIdx}.status`]: 'failed',
                                                                    [`whatsappHistory.$.items.${pIdx}.error`]: item.error,
                                                                    [`whatsappHistory.$.items.${pIdx}.failedAt`]: failAt
                                                                }
                                                            }
                                                        );
                                                    }
                                                }
                                            } catch (autoSendErr) {
                                                console.error('[WhatsApp Webhook] Auto-deliver photo error:', autoSendErr.message);
                                                const failAt = new Date();
                                                item.status = 'failed';
                                                item.error = autoSendErr.message || 'Dispatch failed';
                                                item.failedAt = failAt;
                                                if (canAtomicPersist) {
                                                    await JobCard.updateOne(
                                                        { _id: jc._id, 'whatsappHistory._id': queueItem._id },
                                                        {
                                                            $set: {
                                                                [`whatsappHistory.$.items.${pIdx}.status`]: 'failed',
                                                                [`whatsappHistory.$.items.${pIdx}.error`]: item.error,
                                                                [`whatsappHistory.$.items.${pIdx}.failedAt`]: failAt
                                                            }
                                                        }
                                                    );
                                                }
                                            }
                                        }

                                        // Reload latest subdocument in real MongoDB so webhook delivered/read updates received during multi-photo upload are preserved
                                        const freshJc = canAtomicPersist ? await JobCard.findById(jc._id) : null;
                                        const freshQueue = (freshJc && typeof freshJc.whatsappHistory?.id === 'function' ? freshJc.whatsappHistory.id(queueItem._id) : null) || queueItem;
                                        const freshItems = freshQueue.items || queueItem.items || [];
                                        const failedItems = freshItems.filter(i => i.status === 'failed');
                                        const allItemsRead = freshItems.length > 0 && freshItems.every(i => i.status === 'read');
                                        const allItemsDelivered = freshItems.length > 0 && freshItems.every(i => i.status === 'delivered' || i.status === 'read');

                                        freshQueue.autoDeliveredAt = new Date();
                                        freshQueue.sentAt = new Date();
                                        freshQueue.messageIds = sentWamids;
                                        freshQueue.messageId = sentWamids[0] || freshQueue.messageId;

                                        if (sentWamids.length === totalPhotos && totalPhotos > 0 && failedItems.length === 0) {
                                            freshQueue.status = allItemsRead ? 'read' : (allItemsDelivered ? 'delivered' : 'accepted');
                                            freshQueue.error = null;
                                            freshQueue.errorMessage = null;
                                            await (freshJc || jc).save();
                                            console.log(`[WhatsApp Webhook] All ${sentWamids.length} queued photo(s) submitted to Meta for ${fromPhone} (Job Card ${jcNo}). Current status: ${freshQueue.status}.`);
                                        } else if (sentWamids.length > 0) {
                                            freshQueue.status = 'partial';
                                            freshQueue.error = `Submitted ${sentWamids.length} of ${totalPhotos} photos; ${failedItems.length} failed (${failedItems.map(f => f.error).filter(Boolean).join('; ')}).`;
                                            freshQueue.errorMessage = freshQueue.error;
                                            await (freshJc || jc).save();
                                            console.log(`[WhatsApp Webhook] Partially submitted ${sentWamids.length}/${totalPhotos} queued photo(s) to ${fromPhone} for Job Card ${jcNo}`);
                                        } else {
                                            freshQueue.status = 'failed';
                                            freshQueue.error = failedItems.map(f => f.error).filter(Boolean).join('; ') || 'Failed to deliver vehicle photos after customer reply.';
                                            freshQueue.errorMessage = freshQueue.error;
                                            freshQueue.failedAt = new Date();
                                            await (freshJc || jc).save();
                                            console.warn(`[WhatsApp Webhook] Failed to auto-deliver any photos to ${fromPhone} for Job Card ${jcNo}`);
                                        }
                                    }
                                }
                              }
                            } catch (autoPhotoErr) {
                                console.warn('[WhatsApp Webhook] Error processing queued photos on customer reply:', autoPhotoErr.message);
                            }
                        }
                    }
                }
            }
            return res.status(200).send('EVENT_RECEIVED');
        } else {
            return res.sendStatus(404);
        }
    } catch (error) {
        console.error('[WhatsApp Webhook] Processing error:', error);
        // Do not break the webhook acknowledgment
        return res.status(500).send('ERROR');
    }
});

// =========================================================================
// PHASE 12: META STATUS AUDIT ENDPOINTS
// =========================================================================
router.get('/audit-status', async (req, res) => {
    try {
        const result = await syncMetaTemplates();
        return res.json(result);
    } catch (error) {
        console.error('[WhatsApp] audit-status error:', error);
        return res.status(500).json({ error: error.message || 'Internal Server Error' });
    }
});

router.get('/meta-status', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const result = await syncMetaTemplates();
        return res.json(result);
    } catch (error) {
        console.error('[WhatsApp] meta-status error:', error);
        return res.status(500).json({ error: error.message || 'Internal Server Error' });
    }
});

// Deep diagnostic audit endpoint for Meta WhatsApp credentials and accounts
router.get('/deep-audit', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!token) {
        return res.status(500).json({ error: 'META_WA_ACCESS_TOKEN is missing on server' });
    }

    const safeGet = async (url) => {
        try {
            const resp = await axios.get(url, {
                headers: { 'Authorization': `Bearer ${token}` },
                timeout: 8000
            });
            return { success: true, status: resp.status, data: resp.data };
        } catch (err) {
            const errObj = err.response?.data?.error || {};
            return {
                success: false,
                status: err.response?.status || 0,
                code: errObj.code || err.code,
                subcode: errObj.error_subcode,
                type: errObj.type,
                message: errObj.message || err.message,
                fbtrace_id: errObj.fbtrace_id
            };
        }
    };

    try {
        const audit = {
            timestamp: new Date().toISOString(),
            configuredEnv: {
                phoneNumberId: process.env.META_WA_PHONE_NUMBER_ID || 'UNSET',
                businessAccountId: process.env.META_WA_BUSINESS_ACCOUNT_ID || 'UNSET',
                businessPhone: process.env.WHATSAPP_BUSINESS_PHONE || 'UNSET',
                hasToken: Boolean(token),
                tokenPrefix: token ? token.substring(0, 6) + '...' : 'NONE'
            }
        };

        // 1. debug_token
        audit.debugToken = await safeGet(`https://graph.facebook.com/debug_token?input_token=${token}&access_token=${token}`);

        // 2. /me & /me/permissions
        audit.me = await safeGet('https://graph.facebook.com/v22.0/me?fields=id,name');
        audit.permissions = await safeGet('https://graph.facebook.com/v22.0/me/permissions');

        // 3. /me account edges
        audit.meBusinesses = await safeGet('https://graph.facebook.com/v22.0/me/businesses?fields=id,name');
        audit.meOwnedWabas = await safeGet('https://graph.facebook.com/v22.0/me/owned_whatsapp_business_accounts?fields=id,name');
        audit.meAssignedWabas = await safeGet('https://graph.facebook.com/v22.0/me/assigned_whatsapp_business_accounts?fields=id,name');
        audit.meWabas = await safeGet('https://graph.facebook.com/v22.0/me/whatsapp_business_accounts?fields=id,name');

        const activeWabaId = getEffectiveWabaId();
        const activePhoneId = getEffectivePhoneNumberId();

        // 4. Introspect Active Configured WABA (e.g. 1185500474138946)
        audit.activeWaba = {
            wabaId: activeWabaId,
            metadata: await safeGet(`https://graph.facebook.com/v22.0/${activeWabaId}?metadata=1`),
            basic: await safeGet(`https://graph.facebook.com/v22.0/${activeWabaId}?fields=id,name,currency,timezone_id,account_review_status,message_template_namespace`),
            phoneNumbers: await safeGet(`https://graph.facebook.com/v22.0/${activeWabaId}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,status,code_verification_status,platform_type`),
            templates: await safeGet(`https://graph.facebook.com/v22.0/${activeWabaId}/message_templates?fields=id,name,status,language,category,components&limit=100`),
            assignedUsers: await safeGet(`https://graph.facebook.com/v22.0/${activeWabaId}/assigned_users?fields=id,name,tasks`),
            subscribedApps: await safeGet(`https://graph.facebook.com/v22.0/${activeWabaId}/subscribed_apps`)
        };

        // 5. Introspect Active Configured Phone Number ID (e.g. 1372086429332074)
        audit.activePhone = {
            phoneNumberId: activePhoneId,
            metadata: await safeGet(`https://graph.facebook.com/v22.0/${activePhoneId}?metadata=1`),
            basic: await safeGet(`https://graph.facebook.com/v22.0/${activePhoneId}?fields=id,display_phone_number,verified_name,code_verification_status,quality_rating,status,account_mode,name_status,new_name_status,platform_type,throughput`)
        };

        // 6. Legacy / Business Portfolio reference checks
        audit.businessPortfolios = {
            id_1983617422302091: {
                ownedWabas: await safeGet('https://graph.facebook.com/v22.0/1983617422302091/owned_whatsapp_business_accounts?fields=id,name,message_template_namespace'),
                clientWabas: await safeGet('https://graph.facebook.com/v22.0/1983617422302091/client_whatsapp_business_accounts?fields=id,name,message_template_namespace')
            }
        };

        return res.json(audit);
    } catch (err) {
        console.error('[WhatsApp] deep-audit unexpected error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// =========================================================================
// PHASE 13: AUTHENTICATED ADMIN PRODUCTION TEST ENDPOINT
// =========================================================================
router.post('/test', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const { phone, templateName, parameters } = req.body;
        
        if (!phone || !templateName) {
            return res.status(400).json({ error: 'phone and templateName are required.' });
        }

        // Convert simple string array to Meta components structure
        const components = parameters ? [
            {
                type: 'body',
                parameters: parameters.map(p => ({ type: 'text', text: String(p) }))
            }
        ] : [];

        const result = await sendTemplateMessage({
            to: phone,
            templateName,
            components,
            recipientName: req.user.name || 'Test Admin',
            idempotencyKey: `test_message_${Date.now()}`
        });

        return res.json({
            success: true,
            messageId: result.messageId,
            language: result.language,
            details: result.data
        });

    } catch (error) {
        const maskedRecipient = req.body?.phone ? req.body.phone.substring(0, 3) + '****' + req.body.phone.slice(-3) : 'unknown';
        console.error(`[WhatsApp] Test endpoint error for ${maskedRecipient}:`, error.message);
        return res.status(500).json({
            success: false,
            error: error.message || 'Internal Server Error'
        });
    }
});

// =========================================================================
// PHASE 14: FEEDBACK REMINDERS MANAGEMENT
// =========================================================================
router.post('/process-reminders', async (req, res) => {
    try {
        const { processPendingFeedbackReminders } = require('../services/feedbackReminderService');
        const stats = await processPendingFeedbackReminders();
        return res.json({ success: true, stats });
    } catch (error) {
        console.error('[WhatsApp] process-reminders error:', error);
        return res.status(500).json({ error: error.message || 'Failed to process feedback reminders' });
    }
});

router.get('/feedback-reminders', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const FeedbackReminder = require('../models/FeedbackReminder');
        const reminders = await FeedbackReminder.find()
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();
        return res.json({ success: true, count: reminders.length, reminders });
    } catch (error) {
        console.error('[WhatsApp] feedback-reminders error:', error);
        return res.status(500).json({ error: error.message || 'Failed to fetch reminders' });
    }
});

// =========================================================================
// PHASE 15: WHATSAPP MONITORING & LOGS AUDIT
// =========================================================================
router.get('/logs', auth, restrictTo('Admin', 'Super Admin', 'Service', 'Accounts'), async (req, res) => {
    try {
        const { status, templateName, search, page = 1, limit = 50 } = req.query;
        const query = {};

        if (status) {
            query.status = status;
        }

        if (templateName) {
            query.templateName = templateName;
        }

        if (search) {
            const regex = new RegExp(search.trim(), 'i');
            query.$or = [
                { recipientName: regex },
                { recipientPhone: regex },
                { messageId: regex },
                { templateName: regex },
                { errorMessage: regex }
            ];
        }

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
        const skip = (pageNum - 1) * limitNum;

        const [total, rawLogs] = await Promise.all([
            WhatsAppLog.countDocuments(query),
            WhatsAppLog.find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limitNum)
                .lean()
        ]);

        const logs = rawLogs.map(log => ({
            _id: log._id,
            recipientName: log.recipientName,
            recipientPhone: maskPhoneNumber(log.recipientPhone),
            templateName: log.templateName,
            messageType: log.messageType,
            direction: log.direction,
            status: log.status,
            messageId: log.messageId,
            relatedEntity: log.relatedEntity,
            onModel: log.onModel,
            errorMessage: log.errorMessage,
            metaErrorCode: log.metaErrorCode,
            attempts: log.attempts || 1,
            lastAttemptAt: log.lastAttemptAt || log.createdAt,
            language: log.language || 'en',
            idempotencyKey: log.idempotencyKey,
            createdAt: log.createdAt,
            updatedAt: log.updatedAt,
            eligibleRetry: log.status === 'failed' && (log.attempts || 1) < 3
        }));

        return res.json({
            success: true,
            count: logs.length,
            total,
            page: pageNum,
            pages: Math.ceil(total / limitNum) || 1,
            logs
        });
    } catch (error) {
        console.error('[WhatsApp] logs retrieval error:', error);
        return res.status(500).json({ error: error.message || 'Failed to retrieve WhatsApp logs' });
    }
});

// =========================================================================
// PHASE 16: AUTHORIZED WHATSAPP RETRY ENDPOINT
// =========================================================================
router.post('/logs/:id/retry', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const log = await WhatsAppLog.findById(req.params.id);
        if (!log) {
            return res.status(404).json({ error: 'WhatsApp log not found' });
        }

        if (log.status !== 'failed') {
            return res.status(400).json({ error: `Only failed messages can be retried. Current status: ${log.status}` });
        }

        if ((log.attempts || 1) >= 3) {
            return res.status(400).json({ error: `Maximum retry attempts reached (${log.attempts || 1}/3)` });
        }

        const { sendDocumentMessage, sendImageMessage, resolveTemplateSpec, TEMPLATE_CONFIG } = require('../services/whatsappService');

        if (log.messageType === 'template' && log.templateName && !isAutomationEnabled(log.templateName)) {
            return res.status(400).json({
                success: false,
                disabled: true,
                error: `Automation '${log.templateName}' is disabled and cannot be retried.`
            });
        }

        if (log.messageType === 'template') {
            const spec = resolveTemplateSpec(log.templateName) || TEMPLATE_CONFIG[log.templateName];
            const expectedParams = spec?.paramCount ?? 0;
            const bodyComp = Array.isArray(log.components)
                ? log.components.find(c => String(c?.type || '').toLowerCase() === 'body')
                : null;
            const actualParams = Array.isArray(bodyComp?.parameters) ? bodyComp.parameters.length : 0;
            if (expectedParams > 0 && actualParams === 0) {
                return res.status(400).json({
                    success: false,
                    missingComponents: true,
                    error: `Cannot retry template '${log.templateName}': saved template parameter components are missing from this legacy log.`
                });
            }
        }

        log.attempts = (log.attempts || 1) + 1;
        log.lastAttemptAt = new Date();

        try {
            const retryKey = `retry_${log._id}_attempt_${log.attempts}`;
            let result;
            if (log.messageType === 'document') {
                if (!log.pdfUrl) {
                    return res.status(400).json({ error: 'Cannot retry document log: missing documentUrl/pdfUrl.' });
                }
                result = await sendDocumentMessage({
                    to: log.recipientPhone,
                    documentUrl: log.pdfUrl,
                    filename: log.metadata?.filename || 'MVSS_Document.pdf',
                    caption: log.caption || '',
                    recipientName: log.recipientName,
                    relatedEntity: log.relatedEntity,
                    onModel: log.onModel || 'JobCard',
                    idempotencyKey: retryKey
                });
            } else if (log.messageType === 'image') {
                if (!log.imageUrl) {
                    return res.status(400).json({ error: 'Cannot retry image log: missing imageUrl.' });
                }
                result = await sendImageMessage({
                    to: log.recipientPhone,
                    imageUrl: log.imageUrl,
                    caption: log.caption || '',
                    recipientName: log.recipientName,
                    relatedEntity: log.relatedEntity,
                    onModel: log.onModel || 'JobCard',
                    idempotencyKey: retryKey
                });
            } else {
                result = await sendTemplateMessage({
                    to: log.recipientPhone,
                    templateName: log.templateName,
                    languageCode: log.language || 'en',
                    components: log.components || [],
                    recipientName: log.recipientName,
                    relatedEntity: log.relatedEntity,
                    onModel: log.onModel,
                    idempotencyKey: retryKey
                });
            }

            log.status = 'sent';
            log.messageId = result.messageId;
            log.errorMessage = undefined;
            log.metaErrorCode = undefined;
            await log.save();

            return res.json({
                success: true,
                message: 'WhatsApp message retried successfully',
                messageId: result.messageId,
                log: {
                    _id: log._id,
                    recipientName: log.recipientName,
                    recipientPhone: maskPhoneNumber(log.recipientPhone),
                    status: log.status,
                    attempts: log.attempts,
                    messageId: log.messageId,
                    lastAttemptAt: log.lastAttemptAt
                }
            });
        } catch (sendErr) {
            log.status = 'failed';
            log.errorMessage = sendErr.message || String(sendErr);
            log.metaErrorCode = String(sendErr.metaError?.code || '');
            await log.save();

            return res.status(502).json({
                success: false,
                error: 'Retry failed: ' + log.errorMessage,
                metaErrorCode: log.metaErrorCode,
                attempts: log.attempts
            });
        }
    } catch (error) {
        console.error('[WhatsApp] retry error:', error);
        return res.status(500).json({ error: error.message || 'Internal server error while retrying' });
    }
});

// Register / Setup Customer Estimate Document Template with Meta Graph API
router.post('/setup-document-template', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const result = await createDocumentTemplate();
        // Refresh Meta templates cache
        await syncMetaTemplates();
        if (result.success) {
            return res.json({ success: true, message: 'Document template submitted to Meta for approval.', result: result.data });
        } else {
            return res.status(400).json({ success: false, error: result.error, details: result.details });
        }
    } catch (err) {
        console.error('[WhatsApp] setup-document-template error:', err);
        return res.status(500).json({ error: err.message || 'Failed to setup document template' });
    }
});

// Register / Setup Document-Header Vehicle Photos Template (mvss_vehicle_photos_doc) with Meta Graph API
router.post('/setup-vehicle-photos-doc-template', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const { createVehiclePhotosDocTemplate, syncMetaTemplates: syncFn } = require('../services/whatsappService');
        const result = await createVehiclePhotosDocTemplate();
        await syncFn();
        if (result.success) {
            return res.json({
                success: true,
                alreadyExists: Boolean(result.alreadyExists),
                message: result.alreadyExists
                    ? 'mvss_vehicle_photos_doc template is already registered on Meta WABA.'
                    : 'mvss_vehicle_photos_doc template submitted to Meta for approval.',
                result: result.data
            });
        }
        return res.status(400).json({ success: false, error: result.error, details: result.details });
    } catch (err) {
        console.error('[WhatsApp] setup-vehicle-photos-doc-template error:', err);
        return res.status(500).json({ error: err.message || 'Failed to setup vehicle photos document template' });
    }
});

// Register / Setup Document-Header Invoice PDF Template (mvss_invoice_doc) with Meta Graph API
router.post('/setup-invoice-doc-template', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const { createInvoiceDocTemplate, syncMetaTemplates: syncFn } = require('../services/whatsappService');
        const result = await createInvoiceDocTemplate();
        await syncFn();
        if (result.success) {
            return res.json({
                success: true,
                alreadyExists: Boolean(result.alreadyExists),
                message: result.alreadyExists
                    ? 'mvss_invoice_doc template is already registered on Meta WABA.'
                    : 'mvss_invoice_doc template submitted to Meta for approval.',
                result: result.data
            });
        }
        return res.status(400).json({ success: false, error: result.error, details: result.details });
    } catch (err) {
        console.error('[WhatsApp] setup-invoice-doc-template error:', err);
        return res.status(500).json({ error: err.message || 'Failed to setup invoice document template' });
    }
});

// Register / Setup Direct Image-Header Vehicle Photo Template with Meta Graph API (no reply required)
router.post('/setup-direct-photo-template', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const { createDirectPhotoTemplate } = require('../services/whatsappService');
        const result = await createDirectPhotoTemplate();
        await syncMetaTemplates();
        if (result.success) {
            return res.json({ success: true, message: 'Direct image-header photo template submitted to Meta for approval.', result: result.data });
        } else {
            return res.status(400).json({ success: false, error: result.error, details: result.details });
        }
    } catch (err) {
        console.error('[WhatsApp] setup-direct-photo-template error:', err);
        return res.status(500).json({ error: err.message || 'Failed to setup direct photo template' });
    }
});

// Submit all missing canonical ERP templates to Meta WABA and synchronize statuses
router.post('/sync-missing-templates', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const { registerMissingTemplates, syncMetaTemplates } = require('../services/whatsappService');
        const regResult = await registerMissingTemplates();
        const audit = await syncMetaTemplates();
        return res.json({
            success: true,
            registration: regResult,
            audit
        });
    } catch (err) {
        console.error('[WhatsApp] sync-missing-templates error:', err);
        return res.status(500).json({ error: err.message || 'Failed to sync missing templates' });
    }
});

router.post('/register-missing-templates', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const { registerMissingTemplates, syncMetaTemplates } = require('../services/whatsappService');
        const regResult = await registerMissingTemplates();
        const audit = await syncMetaTemplates();
        return res.json({
            success: true,
            registration: regResult,
            audit
        });
    } catch (err) {
        console.error('[WhatsApp] register-missing-templates error:', err);
        return res.status(500).json({ error: err.message || 'Failed to register missing templates' });
    }
});

// Subscribe the Meta App to the verified WABA's webhook events
router.post('/subscribe-webhook', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const result = await subscribeWebhookApp();
        if (result.success) {
            return res.json(result);
        }
        return res.status(400).json(result);
    } catch (err) {
        console.error('[WhatsApp] subscribe-webhook error:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
});

// =========================================================================
// PHASE 17: AUTOMATION CONFIGURATION & AUDIT ENDPOINTS
// =========================================================================
router.get('/automations', auth, restrictTo('Admin', 'Super Admin'), (req, res) => {
    return res.json({
        success: true,
        automations: getAutomationStatus(),
        disabledByClientDirective: ['inspection_completed', 'work_started'],
        activeApprovedAutomations: [
            'welcome',
            'estimate_created',
            'estimate_approved',
            'invoice_generated',
            'vehicle_ready',
            'vehicle_delivered',
            'vehicle_received',
            'job_completed',
            'gate_pass',
            'payment_received',
            'payment_due',
            'feedback_request',
            'service_delay',
            'insurance_claim',
            'booking_confirmation'
        ]
    });
});

router.patch('/automations', auth, restrictTo('Admin', 'Super Admin'), (req, res) => {
    const { updates } = req.body;
    if (!updates || typeof updates !== 'object') {
        return res.status(400).json({ error: 'Request body must contain an "updates" object, e.g. { "inspection_completed": true }' });
    }

    const applied = {};
    for (const [key, value] of Object.entries(updates)) {
        const success = setAutomationEnabled(key, value);
        if (success) {
            applied[key] = value;
        }
    }

    return res.json({
        success: true,
        message: 'Automation flags updated successfully.',
        applied,
        automations: getAutomationStatus()
    });
});

// Standalone endpoint for live photo template & sender registration status (Meta approval & WABA verification)
router.get('/photo-template-status', async (req, res) => {
    try {
        const { getPhotoTemplateStatus, verifyLiveSenderRegistration } = require('../services/whatsappService');
        const token = process.env.META_WA_ACCESS_TOKEN;
        if (token && !token.startsWith('test_') && typeof verifyLiveSenderRegistration === 'function') {
            await verifyLiveSenderRegistration({ forceRefresh: req.query.refresh === 'true' });
        }
        const statusInfo = getPhotoTemplateStatus();
        return res.json({
            success: true,
            ...statusInfo
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

// Admin endpoint to register configured Phone Number ID on Cloud API using authorized 6-digit PIN from owner
router.post('/register-phone', auth, restrictTo('Admin', 'Super Admin'), async (req, res) => {
    try {
        const { registerPhoneWithPin } = require('../services/whatsappService');
        const pin = req.body?.pin;
        const result = await registerPhoneWithPin({ pin });
        return res.status(result.success ? 200 : 400).json({
            success: result.success,
            phoneConnection: result.phoneConnection,
            message: result.success
                ? 'WhatsApp sender phone number is registered and CONNECTED on Cloud API.'
                : 'Cloud API registration did not complete.'
        });
    } catch (err) {
        return res.status(err.code === 'OTP_VERIFICATION_REQUIRED' ? 400 : 500).json({
            success: false,
            code: err.code || null,
            phoneConnection: err.phoneConnection || null,
            error: err.message
        });
    }
});

module.exports = router;

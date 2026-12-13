const express = require('express');
const Invoice = require('../models/Invoice');
const JobCard = require('../models/JobCard');
const Estimate = require('../models/Estimate');
const Customer = require('../models/Customer');
const Vehicle = require('../models/Vehicle');
const Inventory = require('../models/Inventory');
const { auth, restrictTo } = require('../middleware/auth');
const { logAction } = require('../utils/logger');
const { generateInvoicePDF, generateInvoicePDFBuffer, generateGatePassPDF } = require('../utils/pdfGenerator');
const numberToWords = require('../utils/numberToWords');
const { getNextSequence } = require('../utils/documentNumbering');
const { resolvePaymentDetails, resolveAuthoritativeDeliveryDate, normalizePaymentMode } = require('../services/paymentResolutionService');
const router = express.Router();

/**
 * Generates the Invoice PDF buffer, uploads it to Meta Cloud API, and dispatches
 * it via mvss_invoice_doc (DOCUMENT header, works 24/7) with active-session /
 * text-template fallbacks while mvss_invoice_doc awaits Meta approval.
 */
async function sendCustomerInvoiceWhatsApp({ invoiceId, user, force = false }) {
  const {
    sendTemplateMessage,
    sendDocumentMessage,
    uploadMediaToMeta,
    validateCustomerContact,
    isAutomationEnabled,
    isCustomerSessionActive,
    getInvoiceTemplateStatus
  } = require('../services/whatsappService');

  if (!isAutomationEnabled('mvss_invoice_generated')) {
    return {
      success: false,
      skipped: true,
      disabled: true,
      status: 400,
      error: "Automation 'mvss_invoice_generated' is currently disabled."
    };
  }

  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) {
    return { success: false, status: 404, error: 'Invoice not found.' };
  }

  const custId = (invoice.customerId && invoice.customerId._id) ? invoice.customerId._id : invoice.customerId;
  const vehId = (invoice.vehicleId && invoice.vehicleId._id) ? invoice.vehicleId._id : invoice.vehicleId;
  const [customer, vehicle, jc] = await Promise.all([
    custId ? Customer.findById(custId).lean() : null,
    vehId ? Vehicle.findById(vehId).lean() : null,
    invoice.jobCardId ? JobCard.findById(invoice.jobCardId).lean() : null
  ]);

  const rawPhone = customer ? (customer.mobile || customer.phone || customer.contactNumber) : null;
  const contactCheck = validateCustomerContact(customer, rawPhone);
  if (!contactCheck.valid) {
    return {
      success: false,
      status: 400,
      missingPhone: true,
      error: contactCheck.reason || 'Valid customer WhatsApp mobile number is required.'
    };
  }

  const customerName = String(customer?.name || 'Valued Customer').trim();
  const vehicleNumber = String(vehicle?.vehicleNumber || vehicle?.regNo || 'your vehicle').trim().toUpperCase();
  const invoiceNumber = String(invoice.invoiceNo || 'N/A').trim();
  const jobCardNumber = String(jc?.jobCardNo || invoice.roNumber || invoice.jobCardId?.toString() || 'N/A').trim();
  const grandTotalNum = Number(invoice.totals?.roundedGrandTotal || invoice.totals?.grandTotal || 0);
  const grandTotalFormatted = grandTotalNum.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const revCount = invoice.revisionHistory?.length || 0;

  if (!Array.isArray(invoice.whatsappHistory)) invoice.whatsappHistory = [];
  if (!force) {
    const priorAccepted = invoice.whatsappHistory.find(h =>
      h.stage === 'INVOICE_GENERATED' &&
      ['sent', 'delivered', 'read', 'accepted'].includes(h.status) &&
      h.messageId
    );
    if (priorAccepted) {
      return {
        success: true,
        alreadySent: true,
        status: 200,
        messageId: priorAccepted.messageId,
        templateName: priorAccepted.templateName,
        mediaId: priorAccepted.mediaId || null,
        invoice
      };
    }
  }

  const safeInvSlug = invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
  const pdfFilename = `MVSS_Invoice_${safeInvSlug}.pdf`;
  const pdfCustomer = customer || { name: customerName, mobile: contactCheck.phone };
  const pdfVehicle = vehicle || { vehicleNumber, make: 'N/A', model: 'N/A' };
  const pdfBuffer = await generateInvoicePDFBuffer(invoice, pdfCustomer, pdfVehicle);
  if (!pdfBuffer || pdfBuffer.length === 0) {
    return { success: false, status: 500, error: 'Generated Invoice PDF is empty.' };
  }

  const invoiceTemplateStatus = typeof getInvoiceTemplateStatus === 'function'
    ? getInvoiceTemplateStatus()
    : { approved: false, fallbackTextTemplate: { approved: true } };

  let mediaId = null;
  if (invoiceTemplateStatus?.approved || (await isCustomerSessionActive(contactCheck.phone)).active) {
    try {
      const uploadRes = await uploadMediaToMeta({
        buffer: pdfBuffer,
        filename: pdfFilename,
        mimeType: 'application/pdf'
      });
      if (uploadRes?.success && uploadRes?.mediaId) {
        mediaId = uploadRes.mediaId;
      }
    } catch (uploadErr) {
      console.warn(`[Invoice Automation] Meta PDF media pre-upload failed for ${invoiceNumber}:`, uploadErr.message);
    }
  }

  const correlationKey = force
    ? `invoice_pdf_${invoice._id}_rev${revCount}_${Date.now()}`
    : `invoice_pdf_${invoice._id}_rev${revCount}`;

  let waResult = null;
  let usedTemplateName = 'mvss_invoice_doc';
  let usedDeliveryMode = 'pdf_template';

  if (invoiceTemplateStatus?.approved && mediaId) {
    waResult = await sendTemplateMessage({
      to: contactCheck.phone,
      templateName: invoiceTemplateStatus.templateName || 'mvss_invoice_doc',
      components: [
        {
          type: 'header',
          parameters: [{ type: 'document', document: { id: mediaId, filename: pdfFilename } }]
        },
        {
          type: 'body',
          parameters: [
            { type: 'text', text: customerName },
            { type: 'text', text: vehicleNumber },
            { type: 'text', text: invoiceNumber },
            { type: 'text', text: jobCardNumber },
            { type: 'text', text: grandTotalFormatted }
          ]
        }
      ],
      recipientName: customerName,
      relatedEntity: invoice._id,
      onModel: 'Invoice',
      idempotencyKey: correlationKey
    });
    usedTemplateName = invoiceTemplateStatus.templateName || 'mvss_invoice_doc';
    usedDeliveryMode = 'pdf_template';
  } else {
    const sessionState = await isCustomerSessionActive(contactCheck.phone);
    if (sessionState?.active) {
      const caption = `Dear ${customerName}, please find attached your Invoice PDF (${invoiceNumber}) for Vehicle ${vehicleNumber} (Job Card: ${jobCardNumber}) of amount Rs. ${grandTotalFormatted} from MVSS Automobiles.`;
      waResult = await sendDocumentMessage({
        to: contactCheck.phone,
        pdfBuffer,
        filename: pdfFilename,
        caption,
        recipientName: customerName,
        relatedEntity: invoice._id,
        onModel: 'Invoice',
        idempotencyKey: correlationKey
      });
      mediaId = waResult?.mediaId || mediaId;
      usedTemplateName = 'document_attachment';
      usedDeliveryMode = 'session_pdf';
    } else {
      waResult = await sendTemplateMessage({
        to: contactCheck.phone,
        templateName: 'mvss_invoice_generated',
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: customerName },
              { type: 'text', text: vehicleNumber },
              { type: 'text', text: invoiceNumber },
              { type: 'text', text: jobCardNumber },
              { type: 'text', text: grandTotalFormatted }
            ]
          }
        ],
        recipientName: customerName,
        relatedEntity: invoice._id,
        onModel: 'Invoice',
        idempotencyKey: force ? `invoice_generated_${invoice._id}_rev${revCount}_${Date.now()}` : `invoice_generated_${invoice._id}_rev${revCount}`
      });
      usedTemplateName = 'mvss_invoice_generated';
      usedDeliveryMode = 'text_template_fallback';
    }
  }

  const sentAt = new Date();
  const messageId = waResult?.messageId || '';
  invoice.whatsappHistory.push({
    stage: 'INVOICE_GENERATED',
    recipientPhone: contactCheck.phone,
    templateName: usedTemplateName,
    deliveryMode: usedDeliveryMode,
    pdfFilename,
    mediaId: mediaId || '',
    messageId,
    finalAmount: grandTotalNum,
    status: 'sent',
    trackingStatus: 'SUBMITTED',
    sentAt,
    sentBy: user?._id,
    sentByName: user?.name || user?.username || 'Authorized User'
  });
  invoice.isSent = true;
  invoice.sentStatus = 'Sent';
  await invoice.save();

  return {
    success: true,
    status: 200,
    messageId,
    mediaId,
    pdfFilename,
    templateName: usedTemplateName,
    deliveryMode: usedDeliveryMode,
    recipientPhone: contactCheck.masked,
    invoice
  };
}

// Helper to auto-generate Invoice Number
const generateInvoiceNo = async () => {
  return await getNextSequence('INV', 'Invoice');
};

// Recalculate Invoice totals with GST splits
const recalculateInvoice = (parts = [], labour = [], isInterstate = false) => {
  const roundToTwo = (num) => {
    return Math.round((num + Number.EPSILON) * 100) / 100;
  };

  let partsTotal = 0; // Net taxable sum
  let labourTotal = 0; // Net taxable sum
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;
  let gstTotal = 0;
  let discountTotal = 0;

  const processedParts = parts.map(part => {
    const qty = Math.max(0, Number(part.qty) || 0);
    const rate = Math.max(0, Number(part.rate) || 0);
    const gstPercent = (part.gstPercent !== undefined && part.gstPercent !== null && part.gstPercent !== '') ? Number(part.gstPercent) : 18;
    
    const grossAmount = roundToTwo(qty * rate);
    
    let discountAmount = 0;
    let discountPercent = 0;
    const discountType = part.discountType || 'Percent';

    if (discountType === 'Fixed') {
      discountAmount = roundToTwo(Number(part.discountAmount) || 0);
      discountPercent = grossAmount > 0 ? roundToTwo((discountAmount / grossAmount) * 100) : 0;
    } else {
      discountPercent = Number(part.discountPercent) || 0;
      discountAmount = roundToTwo(grossAmount * (discountPercent / 100));
    }

    if (discountAmount > grossAmount) discountAmount = grossAmount;
    if (discountAmount < 0) discountAmount = 0;

    const amount = roundToTwo(grossAmount - discountAmount); // taxable amount
    const gstAmount = roundToTwo(amount * (gstPercent / 100));
    const total = roundToTwo(amount + gstAmount);

    partsTotal += amount;
    discountTotal += discountAmount;
    gstTotal += gstAmount;

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (isInterstate) {
      igstAmount = gstAmount;
      igstTotal += gstAmount;
    } else {
      cgstAmount = roundToTwo(gstAmount / 2);
      sgstAmount = roundToTwo(gstAmount - cgstAmount); // prevent split loss
      cgstTotal += cgstAmount;
      sgstTotal += sgstAmount;
    }

    const partId = (part.partId && typeof part.partId === 'string' && part.partId.trim().length === 24) ? part.partId.trim() : undefined;

    return {
      partId,
      name: part.name,
      partNo: part.partNo,
      hsnCode: part.hsnCode,
      qty,
      rate,
      discountType,
      discountPercent,
      discountAmount,
      gstPercent,
      amount,
      gstAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      total
    };
  });

  const processedLabour = labour.map(lab => {
    const qty = Math.max(0, Number(lab.qty) !== undefined && lab.qty !== null && lab.qty !== '' ? Number(lab.qty) : 1);
    const rate = Math.max(0, Number(lab.rate) || 0);
    const gstPercent = (lab.gstPercent !== undefined && lab.gstPercent !== null && lab.gstPercent !== '') ? Number(lab.gstPercent) : 18;
    
    const grossAmount = roundToTwo(qty * rate);

    let discountAmount = 0;
    let discountPercent = 0;
    const discountType = lab.discountType || 'Percent';

    if (discountType === 'Fixed') {
      discountAmount = roundToTwo(Number(lab.discountAmount) || 0);
      discountPercent = grossAmount > 0 ? roundToTwo((discountAmount / grossAmount) * 100) : 0;
    } else {
      discountPercent = Number(lab.discountPercent) || 0;
      discountAmount = roundToTwo(grossAmount * (discountPercent / 100));
    }

    if (discountAmount > grossAmount) discountAmount = grossAmount;
    if (discountAmount < 0) discountAmount = 0;

    const amount = roundToTwo(grossAmount - discountAmount); // taxable amount
    const gstAmount = roundToTwo(amount * (gstPercent / 100));
    const total = roundToTwo(amount + gstAmount);

    labourTotal += amount;
    discountTotal += discountAmount;
    gstTotal += gstAmount;

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (isInterstate) {
      igstAmount = gstAmount;
      igstTotal += gstAmount;
    } else {
      cgstAmount = roundToTwo(gstAmount / 2);
      sgstAmount = roundToTwo(gstAmount - cgstAmount);
      cgstTotal += cgstAmount;
      sgstTotal += sgstAmount;
    }

    return {
      description: lab.description,
      qty,
      rate,
      discountType,
      discountPercent,
      discountAmount,
      gstPercent,
      amount,
      gstAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      total
    };
  });

  const rawGrandTotal = partsTotal + labourTotal + gstTotal;
  const grandTotal = roundToTwo(rawGrandTotal);
  const roundedGrandTotal = Math.round(grandTotal);

  return {
    parts: processedParts,
    labour: processedLabour,
    totals: {
      partsTotal: roundToTwo(partsTotal),
      labourTotal: roundToTwo(labourTotal),
      cgstTotal: roundToTwo(cgstTotal),
      sgstTotal: roundToTwo(sgstTotal),
      igstTotal: roundToTwo(igstTotal),
      gstTotal: roundToTwo(gstTotal),
      discountTotal: roundToTwo(discountTotal),
      grandTotal,
      roundedGrandTotal
    },
    grandTotalWords: numberToWords(roundedGrandTotal)
  };
};

// Enforce permissions for all Invoice routes
router.use(auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive'));

// List invoices
router.get('/', async (req, res) => {
  try {
    const { status, paymentStatus, search } = req.query;
    let query = {};
    if (status) query.status = status;
    if (paymentStatus) query.paymentStatus = paymentStatus;

    if (search && search.trim() !== '') {
      const term = search.trim();
      const Customer = require('../models/Customer');
      const Vehicle = require('../models/Vehicle');

      const [customers, vehicles] = await Promise.all([
        Customer.find({
          $or: [
            { name: { $regex: term, $options: 'i' } },
            { mobile: { $regex: term, $options: 'i' } }
          ]
        }).select('_id').lean(),
        Vehicle.find({
          $or: [
            { vehicleNumber: { $regex: term, $options: 'i' } },
            { chassisNumber: { $regex: term, $options: 'i' } }
          ]
        }).select('_id').lean()
      ]);

      const customerIds = customers.map(c => c._id);
      const vehicleIds = vehicles.map(v => v._id);

      query.$or = [
        { invoiceNo: { $regex: term, $options: 'i' } },
        { customerId: { $in: customerIds } },
        { vehicleId: { $in: vehicleIds } }
      ];
    }

    const invoices = await Invoice.find(query)
      .select('invoiceNo jobCardId customerId vehicleId totals parts labour invoiceType paymentStatus paymentMethod paymentBreakdown actualDeliveryDate amountPaid advanceReceived balanceDue isSent sentStatus status date createdAt')
      .populate('customerId')
      .populate('vehicleId')
      .populate({
        path: 'jobCardId',
        select: 'jobCardNo advancePayments finalPayments status paymentStatus deliveredBy actualDeliveryDate statusHistory'
      })
      .sort({ createdAt: -1 })
      .lean();

    const enrichedInvoices = invoices.map(inv => {
      const payDetails = resolvePaymentDetails(inv, inv.jobCardId);
      if (payDetails && payDetails.transactions.length > 0) {
        inv.paymentMethod = payDetails.paymentMethod;
        inv.paymentBreakdown = payDetails.paymentBreakdown;
        inv.paymentTransactions = payDetails.transactions;
      } else if (!inv.paymentMethod || inv.amountPaid <= 0.05) {
        inv.paymentMethod = inv.amountPaid > 0.05 ? 'Unknown / Not Recorded' : 'Pending / Not Paid';
        inv.paymentBreakdown = inv.paymentMethod;
        inv.paymentTransactions = [];
      } else {
        inv.paymentMethod = normalizePaymentMode(inv.paymentMethod);
        inv.paymentBreakdown = inv.paymentMethod;
      }

      if (inv.jobCardId) {
        const authDelDate = resolveAuthoritativeDeliveryDate(inv.jobCardId);
        if (authDelDate) {
          inv.actualDeliveryDate = authDelDate;
        }
      }
      return inv;
    });

    res.send(enrichedInvoices);
  } catch (error) {
    res.status(500).send({ error: 'Failed to fetch invoices.' });
  }
});

// Get single invoice
router.get('/:id', auth, async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id)
      .populate('customerId')
      .populate('vehicleId')
      .populate('jobCardId');
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    // Enrich payment details and delivery date
    const invObj = invoice.toObject ? invoice.toObject() : invoice;
    const payDetails = resolvePaymentDetails(invObj, invObj.jobCardId);
    if (payDetails && payDetails.transactions.length > 0) {
      invObj.paymentMethod = payDetails.paymentMethod;
      invObj.paymentBreakdown = payDetails.paymentBreakdown;
      invObj.paymentTransactions = payDetails.transactions;
    } else if (!invObj.paymentMethod || invObj.amountPaid <= 0.05) {
      invObj.paymentMethod = invObj.amountPaid > 0.05 ? 'Unknown / Not Recorded' : 'Pending / Not Paid';
      invObj.paymentBreakdown = invObj.paymentMethod;
    } else {
      invObj.paymentMethod = normalizePaymentMode(invObj.paymentMethod);
      invObj.paymentBreakdown = invObj.paymentMethod;
    }

    if (invObj.jobCardId) {
      const authDelDate = resolveAuthoritativeDeliveryDate(invObj.jobCardId);
      if (authDelDate) {
        invObj.actualDeliveryDate = authDelDate;
      }
    }

    // Log Invoice Viewed
    await logAction(req.user, 'INVOICE_VIEW', `Viewed Invoice ${invoice.invoiceNo}`, req);

    res.send(invObj);
  } catch (error) {
    res.status(500).send({ error: 'Failed to fetch invoice.' });
  }
});

// Create Invoice (can link to estimate)
router.post('/', auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive'), async (req, res) => {
  try {
    const { jobCardId, estimateId, parts, labour, gstDetails, insuranceClaimDetails, invoiceType, billingNameOption, poNumber, roNumber, preparedBy, manualInvoiceRef } = req.body;
    
    // Find customer & vehicle
    const jobCard = await JobCard.findById(jobCardId);
    if (!jobCard) return res.status(404).send({ error: 'Job Card not found.' });

    // Duplicate invoice prevention: ensure no active invoice already exists for this Job Card
    const existingActiveInvoice = await Invoice.findOne({ jobCardId, status: { $ne: 'Cancelled' } });
    if (existingActiveInvoice) {
      return res.status(400).send({
        error: `An active invoice (${existingActiveInvoice.invoiceNo}) already exists for this Job Card.`
      });
    }

    // Customer estimate approval check: If an estimate exists, ensure it is Approved
    const Estimate = require('../models/Estimate');
    let estimateObj = null;
    if (estimateId) {
      estimateObj = await Estimate.findById(estimateId);
    } else {
      estimateObj = await Estimate.findOne({ jobCardId, status: { $ne: 'Cancelled' } });
    }
    if (estimateObj && estimateObj.status !== 'Approved') {
      return res.status(400).send({
        error: `Customer estimate (${estimateObj.estimateNo}) must be Approved before invoice generation. Current status: ${estimateObj.status}`
      });
    }

    const customer = await Customer.findById(jobCard.customerId);
    const vehicle = await Vehicle.findById(jobCard.vehicleId);

    const invoiceNo = await generateInvoiceNo();
    
    // Check if interstate based on customer and shop state (we assume shop is in Telangana code 36)
    let isInterstate = false;
    if (typeof gstDetails?.isInterstate === 'boolean') {
      isInterstate = gstDetails.isInterstate;
    } else if (typeof gstDetails?.isInterstate === 'string' && gstDetails.isInterstate.trim() !== '') {
      isInterstate = gstDetails.isInterstate.trim().toLowerCase() === 'true';
    } else if (gstDetails?.customerGSTIN) {
      isInterstate = !gstDetails.customerGSTIN.startsWith('36');
    } else if (customer?.gstNumber) {
      isInterstate = !customer.gstNumber.startsWith('36');
    }

    const calculations = recalculateInvoice(parts, labour, isInterstate);

    const finalRoNumber = roNumber || jobCard.jobCardNo;
    const finalPreparedBy = preparedBy || (req.user && req.user.name) || 'Staff Incharge';

    const invoiceData = {
      invoiceNo,
      jobCardId,
      estimateId,
      customerId: customer._id,
      vehicleId: vehicle._id,
      poNumber: poNumber || '',
      roNumber: finalRoNumber,
      preparedBy: finalPreparedBy,
      manualInvoiceRef: manualInvoiceRef || '',
      gstDetails: {
        companyGSTIN: '36AAJCM4778P1ZI',
        customerGSTIN: gstDetails?.customerGSTIN || customer.gstNumber || '',
        isInterstate: Boolean(isInterstate)
      },
      parts: calculations.parts,
      labour: calculations.labour,
      totals: calculations.totals,
      grandTotalWords: calculations.grandTotalWords,
      advanceReceived: jobCard.advancePayments ? jobCard.advancePayments.reduce((sum, p) => sum + p.amount, 0) : 0,
      balanceDue: Math.max(0, calculations.totals.roundedGrandTotal - (jobCard.advancePayments ? jobCard.advancePayments.reduce((sum, p) => sum + p.amount, 0) : 0)),
      insuranceClaimDetails: {
        claimNo: insuranceClaimDetails?.claimNo || '',
        insuranceCompany: insuranceClaimDetails?.insuranceCompany || '',
        surveyorName: insuranceClaimDetails?.surveyorName || '',
        surveyDate: insuranceClaimDetails?.surveyDate,
        approvedAmount: Number(insuranceClaimDetails?.approvedAmount) || 0,
        customerPayableAmount: Math.max(0, calculations.totals.roundedGrandTotal - (Number(insuranceClaimDetails?.approvedAmount) || 0))
      },
      invoiceType: invoiceType || 'Tax Invoice',
      billingNameOption: billingNameOption || 'CompanyName',
      status: 'Draft'
    };

    const invoice = new Invoice(invoiceData);
    await invoice.save();

    try {
      const { recalculateJobCardFinancials } = require('../services/financialCalculationService');
      await recalculateJobCardFinancials(jobCard, { invoice });
      await jobCard.save();
    } catch (err) {
      console.error('Failed to update job card payment status:', err);
    }

    // Automatically create a notification
    try {
      const Customer = require('../models/Customer');
      const VehicleModel = require('../models/Vehicle');
      const Notification = require('../models/Notification');
      
      const customer = await Customer.findById(invoice.customerId);
      const vehicle = await VehicleModel.findById(invoice.vehicleId);

      const notification = new Notification({
        type: 'invoice',
        title: 'Bill Generated',
        message: `Invoice ${invoice.invoiceNo} of amount Rs. ${invoice.totals ? invoice.totals.grandTotal : 0} has been generated.`,
        vehicleNumber: vehicle ? vehicle.vehicleNumber : undefined,
        customerName: customer ? customer.name : undefined
      });
      await notification.save();
    } catch (notifErr) {
      console.error('Failed to create invoice notification:', notifErr);
    }

    await logAction(req.user, 'INVOICE_CREATE', `Created Invoice ${invoiceNo} for Job Card ${jobCard.jobCardNo}`, req);
    res.status(201).send(invoice);
  } catch (error) {
    res.status(400).send({ error: 'Failed to create invoice: ' + error.message });
  }
});

// Update / Finalize Invoice (Triggers Inventory stock deduction)
router.put('/:id', auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive'), async (req, res) => {
  try {
    const { parts, labour, status, paymentStatus, paymentMethod, amountPaid, insuranceClaimDetails, invoiceType, billingNameOption, poNumber, roNumber, preparedBy, manualInvoiceRef } = req.body;
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    const isFinalizing = status === 'Finalized' && invoice.status !== 'Finalized';

    // Prevent reverting a finalized invoice back to Draft
    if (invoice.status === 'Finalized' && status === 'Draft') {
      return res.status(400).send({ error: 'Cannot revert a finalized invoice to Draft status.' });
    }

    if (isFinalizing) {
      const partsToCheck = parts || invoice.parts;
      for (const part of partsToCheck) {
        if (part.partId) {
          const invItem = await Inventory.findById(part.partId);
          if (!invItem) {
            return res.status(400).send({ error: `Inventory item for part "${part.name}" not found.` });
          }
          if (Number(part.qty) > invItem.stockQuantity) {
            return res.status(400).send({ error: `Insufficient stock for "${part.name}". Available: ${invItem.stockQuantity}, Required: ${part.qty}.` });
          }
        }
      }
    }

    if (parts || labour) {
      const calculations = recalculateInvoice(
        parts || invoice.parts,
        labour || invoice.labour,
        invoice.gstDetails.isInterstate
      );

      // Record a historical revision snapshot if modifying an already finalized invoice
      if (invoice.status === 'Finalized') {
        const nextVersion = (invoice.revisionHistory?.length || 0) + 1;
        if (!invoice.revisionHistory) invoice.revisionHistory = [];
        invoice.revisionHistory.push({
          version: nextVersion,
          date: new Date(),
          status: invoice.status,
          totals: invoice.totals,
          parts: invoice.parts,
          labour: invoice.labour,
          previousAmount: invoice.totals?.roundedGrandTotal || invoice.totals?.grandTotal || 0,
          newAmount: calculations.totals?.roundedGrandTotal || calculations.totals?.grandTotal || 0,
          user: req.user?._id,
          userName: req.user?.name || req.user?.username || 'Authorized User',
          reason: req.body.reason || req.body.revisionReason || 'Post-finalization update'
        });
      }

      invoice.parts = calculations.parts;
      invoice.labour = calculations.labour;
      invoice.totals = calculations.totals;
      invoice.grandTotalWords = calculations.grandTotalWords;
    }

    if (isFinalizing) {
      invoice.status = 'Finalized';
      invoice.date = new Date();
      invoice.finalizedMetadata = {
        finalizedBy: req.user?._id,
        finalizedByName: req.user?.name || req.user?.username || 'Authorized User',
        finalizedAt: new Date(),
        finalAmount: invoice.totals?.roundedGrandTotal || invoice.totals?.grandTotal || 0
      };
    } else if (invoice.status === 'Finalized') {
      // Must remain Finalized if already finalized
      invoice.status = 'Finalized';
    } else if (status) {
      invoice.status = status;
    }

    if (paymentStatus) {
      invoice.paymentStatus = paymentStatus;
      if (paymentStatus === 'Paid') {
        invoice.amountPaid = invoice.totals.roundedGrandTotal || invoice.totals.grandTotal;
      }
    }

    if (amountPaid !== undefined) {
      invoice.amountPaid = amountPaid;
    }

    if (paymentMethod) {
      invoice.paymentMethod = paymentMethod;
    }

    if (insuranceClaimDetails) {
      const approvedAmount = Number(insuranceClaimDetails.approvedAmount) || 0;
      invoice.insuranceClaimDetails = {
        ...insuranceClaimDetails,
        approvedAmount,
        customerPayableAmount: Math.max(0, (invoice.totals.roundedGrandTotal || invoice.totals.grandTotal || 0) - approvedAmount)
      };
    } else if (invoice.insuranceClaimDetails) {
      const approvedAmount = invoice.insuranceClaimDetails.approvedAmount || 0;
      invoice.insuranceClaimDetails.customerPayableAmount = Math.max(0, (invoice.totals.roundedGrandTotal || invoice.totals.grandTotal || 0) - approvedAmount);
    }

    if (invoiceType) {
      invoice.invoiceType = invoiceType;
    }

    if (billingNameOption !== undefined) {
      invoice.billingNameOption = billingNameOption;
    }

    if (poNumber !== undefined) {
      invoice.poNumber = poNumber;
    }

    if (roNumber !== undefined) {
      invoice.roNumber = roNumber;
    }

    if (preparedBy !== undefined) {
      invoice.preparedBy = preparedBy;
    }

    if (manualInvoiceRef !== undefined) {
      invoice.manualInvoiceRef = manualInvoiceRef;
    }

    const { recalculateJobCardFinancials } = require('../services/financialCalculationService');
    const jc = await JobCard.findById(invoice.jobCardId);
    if (jc) {
      const res = await recalculateJobCardFinancials(jc, { invoice, saveInvoice: false });
      if (res && res.summary) {
        invoice.advanceReceived = res.summary.totalAdvance;
        invoice.amountPaid = res.summary.totalReceived;
        invoice.balanceDue = res.summary.pendingAmount;
        invoice.customerCredit = res.summary.customerCredit;
        invoice.paymentStatus = res.summary.invoicePaymentStatus;
      }
      await jc.save();
    } else {
      const grandTot = invoice.totals.roundedGrandTotal || invoice.totals.grandTotal || 0;
      const adv = Number(invoice.advanceReceived) || 0;
      const paid = Number(invoice.amountPaid) || 0;
      const totalRec = adv + paid;
      invoice.balanceDue = Math.max(0, grandTot - totalRec);
      invoice.customerCredit = totalRec > grandTot ? (totalRec - grandTot) : 0;
      if (invoice.balanceDue <= 0.05) {
        invoice.paymentStatus = totalRec > grandTot ? 'Overpaid' : 'Paid';
      } else if (totalRec > 0) {
        invoice.paymentStatus = 'Partially Paid';
      } else {
        invoice.paymentStatus = 'Unpaid';
      }
    }

    await invoice.save();

    // Trigger stock deduction and job card updates upon finalization
    if (isFinalizing) {
      // Deduct from Inventory
      for (const part of invoice.parts) {
        if (part.partId) {
          const invItem = await Inventory.findById(part.partId);
          if (invItem) {
            invItem.stockQuantity = Math.max(0, invItem.stockQuantity - part.qty);
            await invItem.save();
          }
        }
      }

      // Update Job Card and calculate billing summary without prematurely forcing Delivered status
      const targetJc = await JobCard.findById(invoice.jobCardId);
      if (targetJc) {
        const { recalculateJobCardFinancials } = require('../services/financialCalculationService');
        await recalculateJobCardFinancials(targetJc, { invoice });
        await targetJc.save();
      }
      const { calculateBillingSummary } = require('../utils/billing');
      await calculateBillingSummary(invoice.jobCardId);
      await logAction(req.user, 'INVOICE_FINALIZE', `Finalized Invoice ${invoice.invoiceNo} & deducted inventory items`, req);

      // [Stage 2] Invoice finalized
      console.log(`[Invoice] [Stage 2] Invoice finalized successfully: ID=${invoice._id}, InvoiceNo=${invoice.invoiceNo}, JobCard=${invoice.jobCardId}`);

      // WhatsApp Integration: Automatic Invoice PDF dispatch on Finalization
      try {
        const waOutcome = await sendCustomerInvoiceWhatsApp({
          invoiceId: invoice._id,
          user: req.user,
          force: false
        });
        if (waOutcome?.invoice) {
          invoice.whatsappHistory = waOutcome.invoice.whatsappHistory;
          invoice.isSent = waOutcome.invoice.isSent;
          invoice.sentStatus = waOutcome.invoice.sentStatus;
        }
        if (waOutcome?.skipped) {
          console.log(`[Invoice Automation] Skipped WhatsApp dispatch for ${invoice.invoiceNo}: ${waOutcome.error}`);
        } else if (waOutcome?.success) {
          console.log(`[Invoice Automation] Dispatched Invoice PDF/notification for ${invoice.invoiceNo}: template=${waOutcome.templateName}, wamid=${waOutcome.messageId || 'duplicate'}`);
        } else if (waOutcome?.error) {
          console.warn(`[Invoice Automation] Dispatch warning for ${invoice.invoiceNo}: ${waOutcome.error}`);
        }
      } catch (waError) {
        console.error('[Invoice Automation] Unexpected error in WhatsApp invoice generated hook:', waError.message || waError);
      }
    } else {
      const { calculateBillingSummary } = require('../utils/billing');
      await calculateBillingSummary(invoice.jobCardId);
      await logAction(req.user, 'INVOICE_EDIT', `Updated Invoice ${invoice.invoiceNo}`, req);
    }

    res.send(invoice);
  } catch (error) {
    res.status(400).send({ error: 'Failed to update invoice: ' + error.message });
  }
});

// Dedicated finalize endpoint for invoices
router.put('/:id/finalize', auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive'), async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    // Idempotent: If already finalized, return current invoice without re-deducting stock or resending WhatsApp
    if (invoice.status === 'Finalized') {
      return res.send(invoice);
    }

    // Set status to Finalized and pass to update handler
    req.body = { ...req.body, status: 'Finalized' };
    
    // Check stock for invoice parts
    for (const part of invoice.parts) {
      if (part.partId) {
        const invItem = await Inventory.findById(part.partId);
        if (!invItem) {
          return res.status(400).send({ error: `Inventory item for part "${part.name}" not found.` });
        }
        if (Number(part.qty) > invItem.stockQuantity) {
          return res.status(400).send({ error: `Insufficient stock for "${part.name}". Available: ${invItem.stockQuantity}, Required: ${part.qty}.` });
        }
      }
    }

    invoice.status = 'Finalized';
    invoice.date = new Date();
    invoice.finalizedMetadata = {
      finalizedBy: req.user?._id,
      finalizedByName: req.user?.name || req.user?.username || 'Authorized User',
      finalizedAt: new Date(),
      finalAmount: invoice.totals?.roundedGrandTotal || invoice.totals?.grandTotal || 0
    };

    if (req.body.paymentStatus) {
      invoice.paymentStatus = req.body.paymentStatus;
      if (req.body.paymentStatus === 'Paid') {
        invoice.amountPaid = invoice.totals.roundedGrandTotal || invoice.totals.grandTotal;
      }
    }

    await invoice.save();

    // Deduct stock from Inventory
    for (const part of invoice.parts) {
      if (part.partId) {
        const invItem = await Inventory.findById(part.partId);
        if (invItem) {
          invItem.stockQuantity = Math.max(0, invItem.stockQuantity - part.qty);
          await invItem.save();
        }
      }
    }

    // Update Job Card and calculate billing summary without prematurely forcing Delivered status
    const targetJc = await JobCard.findById(invoice.jobCardId);
    if (targetJc) {
      const { recalculateJobCardFinancials } = require('../services/financialCalculationService');
      await recalculateJobCardFinancials(targetJc, { invoice });
      await targetJc.save();
    }
    const { calculateBillingSummary } = require('../utils/billing');
    await calculateBillingSummary(invoice.jobCardId);
    await logAction(req.user, 'INVOICE_FINALIZE', `Finalized Invoice ${invoice.invoiceNo} & deducted inventory items`, req);

    // WhatsApp Notification (Automatic Invoice PDF dispatch)
    try {
      const waOutcome = await sendCustomerInvoiceWhatsApp({
        invoiceId: invoice._id,
        user: req.user,
        force: false
      });
      if (waOutcome?.invoice) {
        invoice.whatsappHistory = waOutcome.invoice.whatsappHistory;
        invoice.isSent = waOutcome.invoice.isSent;
        invoice.sentStatus = waOutcome.invoice.sentStatus;
      }
      if (waOutcome?.error && !waOutcome?.skipped) {
        console.warn(`[Invoice Automation] Finalize WhatsApp warning for ${invoice.invoiceNo}: ${waOutcome.error}`);
      }
    } catch (waError) {
      console.error('[Invoice Automation] Unexpected error in WhatsApp invoice finalize hook:', waError.message || waError);
    }

    res.send(invoice);
  } catch (error) {
    res.status(400).send({ error: 'Failed to finalize invoice: ' + error.message });
  }
});

// Download Invoice PDF
router.get('/:id/pdf', auth, async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    const customer = (invoice.customerId ? await Customer.findById(invoice.customerId) : null) || { name: 'Walk-in Customer', mobile: 'N/A' };
    const vehicle = (invoice.vehicleId ? await Vehicle.findById(invoice.vehicleId) : null) || { vehicleNumber: 'N/A', make: 'N/A', model: 'N/A' };

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=invoice-${invoice.invoiceNo}.pdf`);

    await logAction(req.user, 'REPORT_EXPORTED', `Exported PDF for Invoice ${invoice.invoiceNo}`, req);

    generateInvoicePDF(invoice, customer, vehicle, res);
  } catch (error) {
    res.status(500).send({ error: 'Failed to generate PDF: ' + error.message });
  }
});

// Download Gate Pass PDF from Invoice
router.get('/:id/gatepass/pdf', auth, async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    if (invoice.paymentStatus !== 'Paid') {
      return res.status(400).send({ error: 'Gate Pass can be generated only if Payment Status is Paid.' });
    }

    const customer = (invoice.customerId ? await Customer.findById(invoice.customerId) : null) || { name: 'Walk-in Customer', mobile: 'N/A' };
    const vehicle = (invoice.vehicleId ? await Vehicle.findById(invoice.vehicleId) : null) || { vehicleNumber: 'N/A', make: 'N/A', model: 'N/A' };

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=gatepass-${invoice.invoiceNo}.pdf`);

    await logAction(req.user, 'REPORT_EXPORTED', `Exported Gate Pass PDF for Invoice ${invoice.invoiceNo}`, req);

    generateGatePassPDF(invoice, customer, vehicle, res);
  } catch (error) {
    res.status(500).send({ error: 'Failed to generate Gate Pass PDF: ' + error.message });
  }
});

// DELETE: Remove an invoice record permanently (Admin only)
router.delete('/:id', auth, restrictTo('Super Admin', 'Admin'), async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    await Invoice.findByIdAndDelete(req.params.id);

    // Create deletion notification entry
    try {
      const mongoose = require('mongoose');
      const Customer = require('../models/Customer');
      const Notification = require('../models/Notification');
      const customer = await Customer.findById(invoice.customerId);

      const notification = new Notification({
        type: 'invoice',
        title: 'Invoice Deleted',
        message: `Invoice ${invoice.invoiceNo} has been deleted.`,
        vehicleNumber: invoice.vehicleId ? (await mongoose.model('Vehicle').findById(invoice.vehicleId))?.vehicleNumber : undefined,
        customerName: customer ? customer.name : undefined
      });
      await notification.save();
    } catch (notifErr) {
      console.error('Failed to create invoice deletion notification:', notifErr);
    }

    await logAction(req.user, 'INVOICE_DELETE', `Deleted Invoice ${invoice.invoiceNo}`, req);
    res.send({ message: 'Invoice deleted successfully.' });
  } catch (error) {
    res.status(500).send({ error: 'Failed to delete invoice: ' + error.message });
  }
});

// POST: Log invoice printed
router.post('/:id/print', auth, async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    await logAction(req.user, 'INVOICE_PRINT', `Printed Invoice ${invoice.invoiceNo}`, req);
    res.send({ message: 'Print logged successfully.' });
  } catch (error) {
    res.status(500).send({ error: 'Failed to log print action.' });
  }
});

// POST: Send invoice via email (updates status, notifies, logs audit)
router.post('/:id/send', auth, async (req, res) => {
  try {
    const { email } = req.body;
    const invoice = await Invoice.findById(req.params.id).populate('customerId');
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    // Store sent status in MongoDB
    invoice.isSent = true;
    invoice.sentStatus = 'Sent';
    await invoice.save();

    // Create notification entry
    try {
      const mongoose = require('mongoose');
      const Notification = require('../models/Notification');
      const notification = new Notification({
        type: 'invoice',
        title: 'Invoice Sent',
        message: `Invoice ${invoice.invoiceNo} of amount Rs. ${invoice.totals.grandTotal} has been sent to ${email || invoice.customerId?.email || 'customer'}.`,
        vehicleNumber: invoice.vehicleId ? (await mongoose.model('Vehicle').findById(invoice.vehicleId))?.vehicleNumber : undefined,
        customerName: invoice.customerId ? invoice.customerId.name : undefined
      });
      await notification.save();
    } catch (notifErr) {
      console.error('Failed to create invoice sent notification:', notifErr);
    }

    // Create audit log entry
    await logAction(req.user, 'INVOICE_SEND', `Sent Invoice ${invoice.invoiceNo} to ${email || invoice.customerId?.email}`, req);

    res.send({ message: 'Invoice sent successfully.', invoice });
  } catch (error) {
    res.status(500).send({ error: 'Failed to send invoice: ' + error.message });
  }
});

// POST: Send / Resend Invoice PDF directly via WhatsApp Cloud API
router.post('/:id/send-whatsapp', auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive', 'Service'), async (req, res) => {
  try {
    const force = Boolean(req.body?.force);
    const result = await sendCustomerInvoiceWhatsApp({
      invoiceId: req.params.id,
      user: req.user,
      force
    });
    if (!result.success) {
      return res.status(result.status || 400).send({
        success: false,
        error: result.error,
        missingPhone: Boolean(result.missingPhone),
        disabled: Boolean(result.disabled)
      });
    }
    await logAction(req.user, 'INVOICE_WHATSAPP_SEND', `Sent Invoice ${result.invoice?.invoiceNo} PDF on WhatsApp (${result.templateName})`, req);
    return res.send(result);
  } catch (error) {
    console.error('[Invoice] send-whatsapp error:', error);
    return res.status(500).send({ success: false, error: 'Failed to send Invoice PDF via WhatsApp: ' + error.message });
  }
});

// PUT: Mark invoice as paid (updates payment status and logs audit/notifications)
router.put('/:id/pay', auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive'), async (req, res) => {
  try {
    const { paymentMethod, amountPaid } = req.body;
    const invoice = await Invoice.findById(req.params.id).populate('customerId');
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    const { recalculateJobCardFinancials } = require('../services/financialCalculationService');
    const JobCard = require('../models/JobCard');
    const jc = invoice.jobCardId ? await JobCard.findById(invoice.jobCardId) : null;

    const grandTotal = invoice.totals?.roundedGrandTotal || invoice.totals?.grandTotal || 0;
    let cleanMethod = paymentMethod ? normalizePaymentMode(paymentMethod) : null;

    if (jc) {
      const totalAdv = (jc.advancePayments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const totalFinAlready = (jc.finalPayments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const currentPaid = totalAdv + totalFinAlready;
      const outstandingDue = Math.max(0, grandTotal - currentPaid);

      const paymentToRecord = amountPaid !== undefined ? Number(amountPaid) : outstandingDue;

      if (!cleanMethod) {
        cleanMethod = invoice.paymentMethod ? normalizePaymentMode(invoice.paymentMethod) : 'Unknown / Not Recorded';
      }

      if (paymentToRecord > 0) {
        jc.finalPayments.push({
          amount: paymentToRecord,
          paymentType: cleanMethod,
          transactionId: req.body.transactionId || '',
          referenceNumber: req.body.referenceNumber || '',
          remarks: req.body.remarks || `Payment recorded for Invoice ${invoice.invoiceNo}`,
          paymentDate: req.body.paymentDate ? new Date(req.body.paymentDate) : new Date(),
          recordedBy: req.user ? (req.user.name || req.user.username) : 'System'
        });
      }

      invoice.status = 'Finalized';

      const resCalc = await recalculateJobCardFinancials(jc, { invoice, saveInvoice: false });
      if (resCalc && resCalc.summary) {
        invoice.advanceReceived = resCalc.summary.totalAdvance;
        invoice.amountPaid = resCalc.summary.totalReceived;
        invoice.balanceDue = resCalc.summary.pendingAmount;
        invoice.customerCredit = resCalc.summary.customerCredit;
        invoice.paymentStatus = resCalc.summary.invoicePaymentStatus;
      }
      await invoice.save();
      await jc.save();
    } else {
      if (!cleanMethod) {
        cleanMethod = invoice.paymentMethod ? normalizePaymentMode(invoice.paymentMethod) : 'Unknown / Not Recorded';
      }
      const payAmount = amountPaid !== undefined ? Number(amountPaid) : grandTotal;
      invoice.paymentStatus = payAmount >= grandTotal ? 'Paid' : 'Partially Paid';
      invoice.status = 'Finalized';
      invoice.paymentMethod = cleanMethod;
      invoice.paymentBreakdown = cleanMethod;
      invoice.amountPaid = payAmount;
      invoice.balanceDue = Math.max(0, grandTotal - payAmount);
      invoice.customerCredit = payAmount > grandTotal ? (payAmount - grandTotal) : 0;
      await invoice.save();
    }

    // Create notification entry
    try {
      const mongoose = require('mongoose');
      const Notification = require('../models/Notification');
      const notification = new Notification({
        type: 'invoice',
        title: 'Invoice Paid',
        message: `Invoice ${invoice.invoiceNo} of amount Rs. ${invoice.totals.grandTotal} has been marked as Paid.`,
        vehicleNumber: invoice.vehicleId ? (await mongoose.model('Vehicle').findById(invoice.vehicleId))?.vehicleNumber : undefined,
        customerName: invoice.customerId ? invoice.customerId.name : undefined
      });
      await notification.save();
    } catch (notifErr) {
      console.error('Failed to create invoice paid notification:', notifErr);
    }

    // [Stage 2] Invoice payment recorded
    console.log(`[Invoice] [Stage 2] Invoice payment recorded successfully: ID=${invoice._id}, InvoiceNo=${invoice.invoiceNo}, AmountPaid=${invoice.amountPaid || invoice.totals?.grandTotal}`);

    // WhatsApp Integration: Payment Received
    try {
      const Customer = require('../models/Customer');
      const VehicleModel = require('../models/Vehicle');
      const { sendTemplateMessage, validateCustomerContact } = require('../services/whatsappService');

      const custId = (invoice.customerId && invoice.customerId._id) ? invoice.customerId._id : invoice.customerId;
      const vehId = (invoice.vehicleId && invoice.vehicleId._id) ? invoice.vehicleId._id : invoice.vehicleId;

      const customer = (invoice.customerId && invoice.customerId.name && (invoice.customerId.mobile || invoice.customerId.phone))
        ? invoice.customerId
        : (custId ? await Customer.findById(custId).lean() : null);

      const vehicle = (invoice.vehicleId && (invoice.vehicleId.vehicleNumber || invoice.vehicleId.regNo))
        ? invoice.vehicleId
        : (vehId ? await VehicleModel.findById(vehId).lean() : null);

      const rawPhone = customer ? (customer.mobile || customer.phone || customer.contactNumber) : null;
      const customerName = String(customer?.name || 'Valued Customer').trim();
      const vehicleNumber = String(vehicle?.vehicleNumber || vehicle?.regNo || 'your vehicle').trim();
      const invoiceNumber = String(invoice.invoiceNo || 'N/A').trim();
      const amountPaid = String(invoice.amountPaid || invoice.totals?.grandTotal || '0').trim();
      const paymentStatus = String(invoice.paymentStatus || 'Paid').trim();

      const contactCheck = validateCustomerContact(customer, rawPhone);
      const templateName = 'mvss_payment_received';
      const correlationKey = `payment_received_${invoice._id}_full`;

      // [Stage 3] Automation event triggered
      console.log(`[Invoice Automation] [Stage 3] Automation event triggered: Event="Payment Received", InvoiceNo=${invoiceNumber}, Amount=${amountPaid}`);

      // [Stage 4] Customer contact/template validation result
      console.log(`[Invoice Automation] [Stage 4] Contact/template validation result: Customer="${customerName}", Phone="${contactCheck.masked}", Valid=${contactCheck.valid}, Template="${templateName}"${!contactCheck.valid ? `, Reason="${contactCheck.reason}"` : ''}`);

      if (contactCheck.valid) {
        // [Stage 5] WhatsApp send attempted
        console.log(`[Invoice Automation] [Stage 5] WhatsApp send attempted: To=${contactCheck.masked}, Template=${templateName}, CorrelationKey=${correlationKey}`);

        try {
          const waResult = await sendTemplateMessage({
            to: contactCheck.phone,
            templateName,
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: customerName },
                  { type: 'text', text: vehicleNumber },
                  { type: 'text', text: invoiceNumber },
                  { type: 'text', text: amountPaid },
                  { type: 'text', text: paymentStatus }
                ]
              }
            ],
            recipientName: customerName,
            relatedEntity: invoice._id,
            onModel: 'Invoice',
            idempotencyKey: correlationKey
          });

          // [Stage 6] Meta response accepted
          console.log(`[Invoice Automation] [Stage 6] Meta response accepted: Invoice=${invoiceNumber}, wamid=${waResult.messageId || 'duplicate_skipped'}, Status=${waResult.status || 'accepted'}`);
        } catch (waSendErr) {
          // [Stage 6] Meta response failed (isolated, does not fail payment update)
          console.error(`[Invoice Automation] [Stage 6] Meta response failed: Invoice=${invoiceNumber}, Error=${waSendErr.message || waSendErr}`);
        }
      } else {
        console.warn(`[Invoice Automation] [Stage 4] Skipping WhatsApp dispatch: ${contactCheck.reason}`);
      }
    } catch (waError) {
      console.error('[Invoice Automation] Unexpected error in payment received WhatsApp hook:', waError.message || waError);
    }

    // Create audit log entry
    await logAction(req.user, 'INVOICE_PAY', `Marked Invoice ${invoice.invoiceNo} as Paid`, req);

    res.send({ message: 'Invoice marked as paid successfully.', invoice });
  } catch (error) {
    res.status(500).send({ error: 'Failed to mark invoice as paid: ' + error.message });
  }
});

// POST: Duplicate Invoice
router.post('/:id/duplicate', auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive'), async (req, res) => {
  try {
    const sourceInvoice = await Invoice.findById(req.params.id);
    if (!sourceInvoice) return res.status(404).send({ error: 'Source invoice not found.' });

    // Generate new unique invoice number
    const newInvoiceNo = await generateInvoiceNo();

    // Create duplicate data
    const duplicateData = sourceInvoice.toObject();
    delete duplicateData._id;
    delete duplicateData.createdAt;
    delete duplicateData.updatedAt;
    duplicateData.invoiceNo = newInvoiceNo;
    duplicateData.status = 'Draft';
    duplicateData.paymentStatus = 'Unpaid';
    duplicateData.amountPaid = 0;

    const newInvoice = new Invoice(duplicateData);
    await newInvoice.save();

    // Create audit log entry
    await logAction(req.user, 'INVOICE_DUPLICATE', `Duplicated Invoice ${sourceInvoice.invoiceNo} as ${newInvoiceNo}`, req);

    res.status(201).send(newInvoice);
  } catch (error) {
    res.status(500).send({ error: 'Failed to duplicate invoice: ' + error.message });
  }
});

// POST: Log invoice shared
router.post('/:id/share', auth, async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id).populate('customerId');
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    // Create notification entry
    try {
      const mongoose = require('mongoose');
      const Notification = require('../models/Notification');
      const notification = new Notification({
        type: 'invoice',
        title: 'Invoice Shared',
        message: `Invoice ${invoice.invoiceNo} has been shared.`,
        vehicleNumber: invoice.vehicleId ? (await mongoose.model('Vehicle').findById(invoice.vehicleId))?.vehicleNumber : undefined,
        customerName: invoice.customerId ? invoice.customerId.name : undefined
      });
      await notification.save();
    } catch (notifErr) {
      console.error('Failed to create invoice shared notification:', notifErr);
    }

    await logAction(req.user, 'INVOICE_SHARE', `Shared Invoice ${invoice.invoiceNo}`, req);
    res.send({ message: 'Share logged successfully.' });
  } catch (error) {
    res.status(500).send({ error: 'Failed to log share action: ' + error.message });
  }
});

// POST: Send payment due reminder via WhatsApp
router.post('/:id/send-payment-due', auth, restrictTo('Super Admin', 'Admin', 'Accounts', 'Accounts Executive', 'Service'), async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id)
      .populate('customerId')
      .populate('vehicleId');
    if (!invoice) return res.status(404).send({ error: 'Invoice not found.' });

    const Customer = require('../models/Customer');
    const VehicleModel = require('../models/Vehicle');
    const JobCard = require('../models/JobCard');
    const { sendTemplateMessage, validateCustomerContact } = require('../services/whatsappService');

    const customer = invoice.customerId;
    const vehicle = invoice.vehicleId;
    const jc = invoice.jobCardId ? await JobCard.findById(invoice.jobCardId).lean() : null;

    const rawPhone = customer ? (customer.mobile || customer.phone || customer.contactNumber) : null;
    const customerName = String(customer?.name || 'Valued Customer').trim();
    const vehicleNumber = String(vehicle?.vehicleNumber || vehicle?.regNo || 'your vehicle').trim();
    const invoiceNumber = String(invoice.invoiceNo || 'N/A').trim();
    const balanceDue = String(invoice.balanceDue || (invoice.totals?.roundedGrandTotal || invoice.totals?.grandTotal || '0')).trim();

    const contactCheck = validateCustomerContact(customer, rawPhone);
    if (!contactCheck.valid) {
      return res.status(400).send({ error: `Cannot send WhatsApp reminder: ${contactCheck.reason}` });
    }

    const templateName = 'mvss_payment_due';
    const correlationKey = `payment_due_${invoice._id}_${Date.now()}`;

    const waResult = await sendTemplateMessage({
      to: contactCheck.phone,
      templateName,
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: customerName },
            { type: 'text', text: vehicleNumber },
            { type: 'text', text: invoiceNumber },
            { type: 'text', text: balanceDue }
          ]
        }
      ],
      recipientName: customerName,
      relatedEntity: invoice._id,
      onModel: 'Invoice',
      idempotencyKey: correlationKey
    });

    await logAction(req.user, 'INVOICE_PAYMENT_DUE_WHATSAPP', `Sent payment due reminder WhatsApp for Invoice ${invoice.invoiceNo}`, req);

    res.send({
      success: true,
      message: 'Payment due reminder sent successfully via WhatsApp',
      messageId: waResult.messageId
    });
  } catch (error) {
    res.status(500).send({ error: 'Failed to send payment due reminder: ' + error.message });
  }
});

module.exports = router;

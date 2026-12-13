const PDFDocument = require('pdfkit');
const numberToWords = require('./numberToWords');
const fs = require('fs');
const path = require('path');

function addPageNumbers(doc) {
  try {
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fillColor('#333333').font('Helvetica').fontSize(7)
         .text(`Page ${i + 1} of ${range.count}`, 480, 796, { width: 85, align: 'right' });
    }
  } catch (err) {
    console.error('Error adding page numbers:', err);
  }
}

const checkIsInterstate = (customer) => {
  if (!customer) return false;
  if (customer.gstNumber && customer.gstNumber.trim() !== '') {
    return !customer.gstNumber.trim().startsWith('36');
  }
  if (customer.address && customer.address.trim() !== '') {
    const addr = customer.address.toLowerCase();
    if (addr.includes('telangana') || addr.includes('hyderabad') || addr.includes('secunderabad')) {
      return false;
    }
    const otherStates = [
      'andhra', 'karnataka', 'maharashtra', 'bangalore', 'mumbai', 'pune', 'delhi', 
      'tamil nadu', 'chennai', 'kerala', 'goa', 'gujarat', 'rajasthan', 'madhya pradesh',
      'ap', 'ka', 'mh', 'dl', 'tn'
    ];
    return otherStates.some(state => addr.includes(state));
  }
  return false;
};

// Helper to draw horizontal lines
function drawLine(doc, y) {
  doc.strokeColor('#000000')
     .lineWidth(1.5)
     .moveTo(30, y)
     .lineTo(565, y)
     .stroke();
}

// Helper to draw section header
function drawSectionHeader(doc, title, y) {
  doc.fillColor('#1e293b')
     .rect(30, y, 535, 18)
     .fill();
  doc.fillColor('#ffffff')
     .font('Helvetica-Bold')
     .fontSize(10)
     .text(title, 35, y + 4);
}

// Draw invoice/estimate header
function drawDocumentHeader(doc, title, number, date, isInvoice = false) {
  // Brand Header
  doc.fillColor('#1e293b')
     .font('Helvetica-Bold')
     .fontSize(18)
     .text('MVSS Automobiles Private Limited', 30, 30);
  
  doc.fillColor('#64748b')
     .font('Helvetica')
     .fontSize(8)
     .text('Sy. No. 25/1, Opp. Cine Planet, Beside PSR Convention, Kompally, Hyderabad - 500014.', 30, 50)
     .text('PH. No. 9949479765 | Email: accounts@auto4m.in', 30, 60)
     .text('GSTIN: 36AAJCM4778P1ZI', 30, 70);

  // Document Title & Metadata Box
  doc.rect(400, 30, 165, 50)
     .strokeColor('#1e293b')
     .lineWidth(1.5)
     .stroke();

  doc.fillColor('#1e293b')
     .font('Helvetica-Bold')
     .fontSize(12)
     .text(title, 405, 36, { width: 155, align: 'center' });
  
  doc.fillColor('#334155')
     .font('Helvetica')
     .fontSize(9)
     .text(`No: ${number}`, 405, 52, { width: 155, align: 'center' })
     .text(`Date: ${new Date(date).toLocaleDateString('en-IN')}`, 405, 66, { width: 155, align: 'center' });

  drawLine(doc, 90);
}

// Generate Job Card PDF
function generateJobCardPDF(jobCard, customer, vehicle, stream) {
  const doc = new PDFDocument({ margin: 30, size: 'A4', bufferPages: true });
  doc.pipe(stream);

  drawDocumentHeader(doc, 'DIGITAL JOB CARD', jobCard.jobCardNo, jobCard.date);

  // Customer & Vehicle Info Grid
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(10).text('Customer Details', 35, 100);
  
  const getWorkCategoryName = (cat) => {
    if (cat === 'RR') return 'RR (Running repair)';
    if (cat === 'PMS') return 'PMS (Periodical maintenance)';
    if (cat === 'B/P') return 'Body Shop';
    if (cat === 'Insurance Jobs') return 'Insurance';
    if (cat === 'Corporate') return 'Corporate';
    if (cat === 'General Service') return 'General Service';
    return cat || 'N/A';
  };

  doc.font('Helvetica').fontSize(9)
     .text(`Name: ${customer.name}`, 35, 115)
     .text(`Mobile: ${customer.mobile}`, 35, 128)
     .text(`Address: ${customer.address || 'N/A'}`, 35, 141)
     .text(`Contact Person: ${jobCard.contactPerson || 'N/A'}`, 35, 154)
     .text(`Customer Type: ${getWorkCategoryName(jobCard.workCategory)}`, 35, 167);

  doc.font('Helvetica-Bold').text('Vehicle Details', 300, 100);
  doc.font('Helvetica').fontSize(9)
     .text(`Reg No: ${vehicle.vehicleNumber}`, 300, 115)
     .text(`Make & Model: ${vehicle.make} ${vehicle.model}`, 300, 128)
     .text(`Chassis No: ${vehicle.chassisNumber || 'N/A'}`, 300, 141)
     .text(`Engine No: ${vehicle.engineNumber || 'N/A'}`, 300, 154)
     .text(`Odometer Reading: ${jobCard.odometerReading} km`, 300, 167)
     .text(`Fuel Level: ${jobCard.fuelLevel}`, 300, 180);

  drawLine(doc, 195);

  let currentY = 205;

  const checkPageOverflow = (neededHeight) => {
    if (currentY + neededHeight > 750) {
      doc.addPage();
      drawDocumentHeader(doc, 'DIGITAL JOB CARD', jobCard.jobCardNo, jobCard.date);
      currentY = 100;
      return true;
    }
    return false;
  };

  // Format check keys nicely
  const formatKey = (str) => str.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());

  // 1. Accessories Checklist Box
  checkPageOverflow(50);
  drawSectionHeader(doc, 'Accessories checklist & complaints', currentY);
  currentY += 20;

  doc.font('Helvetica-Bold').fontSize(8.5).text('Accessories Provided:', 35, currentY);
  doc.font('Helvetica').fontSize(8);
  let accText = Object.entries(jobCard.accessories || {})
    .filter(([_, v]) => v === 'Yes' || (v && v !== 'No' && v !== '0'))
    .map(([k, v]) => `${formatKey(k)}: ${v}`)
    .join(', ');
  
  const accHeight = doc.heightOfString(accText || 'None recorded', { width: 520 }) + 10;
  doc.text(accText || 'None recorded', 35, currentY + 12, { width: 520 });
  currentY += accHeight + 15;

  // 2. Complaints
  const compLines = (jobCard.complaints && jobCard.complaints.length > 0) ? jobCard.complaints.length : 1;
  const compHeightNeeded = compLines * 12 + 25;
  checkPageOverflow(compHeightNeeded);
  
  doc.font('Helvetica-Bold').fontSize(8.5).text('Customer Complaints:', 35, currentY);
  doc.font('Helvetica').fontSize(8);
  let compY = currentY + 12;
  if (jobCard.complaints && jobCard.complaints.length > 0) {
    jobCard.complaints.forEach((comp, idx) => {
      doc.text(`${idx + 1}. ${comp}`, 35, compY, { width: 520 });
      compY += 12;
    });
  } else {
    doc.text('No complaints registered.', 35, compY);
    compY += 12;
  }
  currentY = compY + 15;

  // 3. Damage Markings
  const damageLines = (jobCard.damageMarkings && jobCard.damageMarkings.length > 0) ? jobCard.damageMarkings.length : 1;
  const damageHeightNeeded = damageLines * 12 + 25;
  checkPageOverflow(damageHeightNeeded);

  doc.font('Helvetica-Bold').fontSize(8.5).text('Reported Damage Markings:', 35, currentY);
  doc.font('Helvetica').fontSize(8);
  let damageText = jobCard.damageMarkings.map(d => `${d.type} (${d.description || 'No notes'})`).join(' | ');
  const dmgTextHeight = doc.heightOfString(damageText || 'No external damage markings recorded.', { width: 520 }) + 10;
  doc.text(damageText || 'No external damage markings recorded.', 35, currentY + 12, { width: 520 });
  currentY += dmgTextHeight + 15;

  // 4. 32 point Checklist summary (Listing items with Yes/No status and remarks)
  checkPageOverflow(40);
  drawSectionHeader(doc, '32 Servicing and Maintenance Checklist', currentY);
  currentY += 20;
  
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#1e293b');
  doc.text('Check Item', 35, currentY);
  doc.text('Status', 200, currentY);
  doc.text('Check Item', 290, currentY);
  doc.text('Status', 460, currentY);
  drawLine(doc, currentY + 10);
  currentY += 15;

  doc.font('Helvetica').fillColor('#000000');
  
  const checklistItems = Object.entries(jobCard.inspectionChecklist || {});
  const midPoint = Math.ceil(checklistItems.length / 2);
  
  for (let i = 0; i < midPoint; i++) {
    const left = checklistItems[i];
    const right = checklistItems[i + midPoint];

    let leftStatus = 'Pending';
    let leftRemarks = '';
    if (left) {
      const val = left[1];
      if (typeof val === 'string') {
        leftStatus = val === 'OK' ? 'Yes' : val === 'Not OK' ? 'No' : (val || 'Pending');
      } else if (val && typeof val === 'object') {
        leftStatus = val.status || 'Pending';
        leftRemarks = val.remarks || '';
      }
    }

    let rightStatus = 'Pending';
    let rightRemarks = '';
    if (right) {
      const val = right[1];
      if (typeof val === 'string') {
        rightStatus = val === 'OK' ? 'Yes' : val === 'Not OK' ? 'No' : (val || 'Pending');
      } else if (val && typeof val === 'object') {
        rightStatus = val.status || 'Pending';
        rightRemarks = val.remarks || '';
      }
    }

    const hasRemarksRow = leftRemarks || rightRemarks;
    const rowHeight = hasRemarksRow ? 22 : 14;

    const overflowed = checkPageOverflow(rowHeight);
    if (overflowed) {
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#1e293b');
      doc.text('Check Item', 35, currentY);
      doc.text('Status', 200, currentY);
      doc.text('Check Item', 290, currentY);
      doc.text('Status', 460, currentY);
      drawLine(doc, currentY + 10);
      currentY += 15;
      doc.font('Helvetica').fillColor('#000000');
    }

    if (left) {
      doc.fontSize(8).text(formatKey(left[0]), 35, currentY, { width: 160, height: 10, ellipsis: true });
      doc.fillColor(leftStatus === 'No' || leftStatus === 'Not OK' ? '#b91c1c' : leftStatus === 'Yes' || leftStatus === 'OK' ? '#15803d' : '#64748b');
      doc.font('Helvetica-Bold').text(leftStatus, 200, currentY);
      doc.font('Helvetica').fillColor('#000000');
      if (leftRemarks) {
        doc.fillColor('#64748b').fontSize(7.5).text(`* ${leftRemarks}`, 35, currentY + 10, { width: 160, height: 9, ellipsis: true });
        doc.fontSize(8).fillColor('#000000');
      }
    }

    if (right) {
      doc.fontSize(8).text(formatKey(right[0]), 290, currentY, { width: 160, height: 10, ellipsis: true });
      doc.fillColor(rightStatus === 'No' || rightStatus === 'Not OK' ? '#b91c1c' : rightStatus === 'Yes' || rightStatus === 'OK' ? '#15803d' : '#64748b');
      doc.font('Helvetica-Bold').text(rightStatus, 460, currentY);
      doc.font('Helvetica').fillColor('#000000');
      if (rightRemarks) {
        doc.fillColor('#64748b').fontSize(7.5).text(`* ${rightRemarks}`, 290, currentY + 10, { width: 160, height: 9, ellipsis: true });
        doc.fontSize(8).fillColor('#000000');
      }
    }

    currentY += rowHeight;
  }
  currentY += 15;

  // 5. Notes & Remarks (Advisor, Technician, Internal, QC, Est Details)
  checkPageOverflow(40);
  drawSectionHeader(doc, 'Remarks & Workshop Logs', currentY);
  currentY += 20;

  const noteItems = [
    { label: 'Advisor Notes', val: jobCard.advisorNotes },
    { label: 'Technician Notes', val: jobCard.technicianNotes },
    { label: 'Internal Remarks', val: jobCard.internalRemarks },
    { label: 'Technician Remarks', val: jobCard.technicianRemarks },
    { label: 'Pre-Delivery Inspection (PDI) Remarks', val: jobCard.qcRemarks }
  ];

  noteItems.forEach(note => {
    if (note.val) {
      const textHeight = doc.heightOfString(`${note.label}: ${note.val}`, { width: 520 }) + 10;
      checkPageOverflow(textHeight);
      doc.font('Helvetica-Bold').fontSize(8.5).text(`${note.label}:`, 35, currentY);
      doc.font('Helvetica').fontSize(8).text(note.val, 150, currentY, { width: 400 });
      currentY += textHeight - 2;
    }
  });
  currentY += 10;

  // Estimated Work details & QC Status info Box
  checkPageOverflow(85);
  doc.rect(35, currentY, 520, 75).strokeColor('#000000').lineWidth(1.5).stroke();
  
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#1e293b').text('Estimated Work details:', 45, currentY + 8);
  doc.font('Helvetica').fontSize(8).fillColor('#000000')
     .text(`Est. Amount: Rs. ${jobCard.estAmt || 0}`, 45, currentY + 22)
     .text(`Promised Date: ${jobCard.promDate ? new Date(jobCard.promDate).toLocaleDateString('en-IN') : 'TBD'}`, 45, currentY + 36)
     .text(`Promised Time: ${jobCard.promTime || 'TBD'}`, 45, currentY + 50);
 
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#1e293b').text('Workshop & PDI Status details:', 300, currentY + 8);
  doc.font('Helvetica').fontSize(8).fillColor('#000000')
     .text(`Job Progress: ${jobCard.jobProgress || 0}% Completed`, 300, currentY + 22)
     .text(`PDI Status: ${jobCard.qcStatus || 'Pending Inspection'}`, 300, currentY + 36)
     .text(`Est. Completion: ${jobCard.estimatedCompletionDate ? new Date(jobCard.estimatedCompletionDate).toLocaleDateString('en-IN') : 'TBD'}`, 300, currentY + 50);
 
  currentY += 95;
 
  // 6. Signatures Section
  checkPageOverflow(65);
  doc.font('Helvetica').fontSize(8.5);
  doc.text('Customer Signature', 50, currentY + 45);
  doc.text('Technician Signature', 230, currentY + 45);
  doc.text('Service Advisor Signature', 415, currentY + 45);
 
  if (jobCard.signatures && jobCard.signatures.customer) {
    try {
      doc.image(jobCard.signatures.customer, 40, currentY + 5, { width: 80, height: 35 });
    } catch(e) {}
  } else {
    doc.strokeColor('#000000').lineWidth(1.5).dash(3, {space: 3}).moveTo(30, currentY + 38).lineTo(130, currentY + 38).stroke().undash();
  }
 
  if (jobCard.signatures && jobCard.signatures.technician) {
    try {
      doc.image(jobCard.signatures.technician, 220, currentY + 5, { width: 80, height: 35 });
    } catch(e) {}
  } else {
    doc.strokeColor('#000000').lineWidth(1.5).dash(3, {space: 3}).moveTo(210, currentY + 38).lineTo(310, currentY + 38).stroke().undash();
  }
  
  if (jobCard.signatures && jobCard.signatures.advisor) {
    try {
      doc.image(jobCard.signatures.advisor, 430, currentY + 5, { width: 80, height: 35 });
    } catch(e) {}
  } else {
    doc.strokeColor('#000000').lineWidth(1.5).dash(3, {space: 3}).moveTo(400, currentY + 38).lineTo(500, currentY + 38).stroke().undash();
  }

  addPageNumbers(doc);
  doc.end();
}

function drawVerticalLines(doc, yStart, yEnd, gstMode = 'cgst_sgst') {
  let xCoords;
  if (gstMode === 'cgst_sgst') {
    xCoords = [30, 50, 175, 210, 235, 255, 295, 340, 385, 410, 445, 470, 505, 565];
  } else if (gstMode === 'igst') {
    xCoords = [30, 50, 175, 210, 235, 255, 295, 340, 385, 425, 505, 565];
  } else {
    // none mode
    xCoords = [30, 50, 175, 210, 235, 255, 295, 340, 385, 565];
  }
  doc.strokeColor('#000000').lineWidth(1.5);
  xCoords.forEach(x => {
    doc.moveTo(x, yStart).lineTo(x, yEnd).stroke();
  });
}

function drawCompanyHeader(doc, title, companyGstin = '36AAJCM4778P1ZI') {
  // Border box of the header starts at x: 30, y: 30, width: 535
  doc.fillColor('#000000')
     .font('Helvetica-Bold')
     .fontSize(11)
     .text('MVSS Automobiles Private Limited', 30, 36, { width: 535, align: 'center' });
     
  doc.font('Helvetica')
     .fontSize(7.5)
     .text('Sy. No. 25/1, Opp. Cine Planet, Beside PSR Convention, Kompally, Hyderabad - 500014.', 30, 48, { width: 535, align: 'center' })
     .text('PH. No. 9949479765 | Email: accounts@auto4m.in', 30, 58, { width: 535, align: 'center' });

  // Line separating Company info and Banner
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, 72).lineTo(565, 72).stroke();

  // Banner with dark background
  doc.fillColor('#1e293b')
     .rect(30, 72, 535, 16)
     .fill();
     
  doc.fillColor('#ffffff')
     .font('Helvetica-Bold')
     .fontSize(9.5)
     .text(title.toUpperCase(), 30, 76, { width: 535, align: 'center' });

  // GSTIN line
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, 88).lineTo(565, 88).stroke();
     
  doc.fillColor('#000000')
     .font('Helvetica-Bold')
     .fontSize(8.5)
     .text(`GSTIN: ${companyGstin}`, 30, 93, { width: 535, align: 'center' });

  // Line separating GSTIN and Customer/Vehicle metadata
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, 105).lineTo(565, 105).stroke();
}

function drawMetadataGrid(doc, y, customer, vehicle, docNo, docDate, isInvoice, invoice) {
  doc.fillColor('#000000').font('Helvetica').fontSize(7.5);
  
  // Left Column: Customer & Vehicle Details
  let leftY = y + 5;
  const leftXLabel = 35;
  const leftXValue = 110;
  
  // Right Column: Invoice / Document Details
  let rightY = y + 5;
  const rightXLabel = 302.5;
  const rightXValue = 375;

  // Section Header Titles
  doc.font('Helvetica-Bold').fontSize(7).fillColor('#475569');
  doc.text('CUSTOMER & VEHICLE DETAILS', leftXLabel, leftY);
  const docSectionTitle = isInvoice ? 'INVOICE DETAILS' : 'ESTIMATE DETAILS';
  doc.text(docSectionTitle, rightXLabel, rightY);
  leftY += 10;
  rightY += 10;

  // --- LEFT COLUMN: Customer & Vehicle Details ---
  doc.fillColor('#000000');
  doc.font('Helvetica-Bold').fontSize(7.5).text('Customer Name:', leftXLabel, leftY);
  let nameToDisplay = customer.name || 'N/A';
  if (customer.type === 'Corporate') {
    if (invoice && invoice.billingNameOption === 'ContactPerson') {
      nameToDisplay = customer.name || 'N/A';
    } else if (customer.companyName) {
      nameToDisplay = customer.companyName;
    }
  }
  doc.font('Helvetica').fontSize(7.5).text(nameToDisplay, leftXValue, leftY, { width: 180 });
  leftY += 11;
  
  doc.font('Helvetica-Bold').fontSize(7.5).text('Address:', leftXLabel, leftY);
  doc.font('Helvetica').fontSize(7.5).text(customer.address || 'N/A', leftXValue, leftY, { width: 180, height: 20, ellipsis: true });
  leftY += 21;
  
  doc.font('Helvetica-Bold').fontSize(7.5).text('Mobile:', leftXLabel, leftY);
  let phoneStr = customer.mobile || 'N/A';
  if (customer.alternateNumber) phoneStr += `, ${customer.alternateNumber}`;
  doc.font('Helvetica').fontSize(7.5).text(phoneStr, leftXValue, leftY);
  leftY += 12;

  // VEHICLE REGISTRATION NUMBER (14.5pt / ~19px, Bold, Uppercase)
  const regNumber = (vehicle.vehicleNumber || 'N/A').toUpperCase();
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#0f172a').text('Vehicle Reg No:', leftXLabel, leftY + 3.5);
  doc.font('Helvetica-Bold').fontSize(14.5).fillColor('#0f172a').text(regNumber, leftXValue, leftY);
  leftY += 17;

  doc.fillColor('#000000');
  doc.font('Helvetica-Bold').fontSize(7.5).text('Make / Model:', leftXLabel, leftY);
  const makeModelStr = `${vehicle.make || ''} ${vehicle.model || ''}`.trim() || 'N/A';
  doc.font('Helvetica').fontSize(7.5).text(makeModelStr, leftXValue, leftY, { width: 180 });
  leftY += 11;

  // Only show GSTIN if it exists and is not N/A
  const hasCustGst = customer.gstNumber && customer.gstNumber.trim() !== '' && customer.gstNumber.toUpperCase() !== 'N/A';
  if (hasCustGst) {
    doc.font('Helvetica-Bold').fontSize(7.5).text('Customer GSTIN:', leftXLabel, leftY);
    doc.font('Helvetica').fontSize(7.5).text(customer.gstNumber, leftXValue, leftY);
    leftY += 11;
  }

  // --- RIGHT COLUMN: Document / Invoice Details ---
  // INVOICE NUMBER (14.5pt / ~19px, Bold)
  const docTypeLabel = isInvoice ? (invoice?.invoiceType === 'Proforma invoice' ? 'Proforma No:' : 'Invoice No:') : 'Estimate No:';
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#0f172a').text(docTypeLabel, rightXLabel, rightY + 3.5);
  doc.font('Helvetica-Bold').fontSize(14.5).fillColor('#0f172a').text(docNo || 'N/A', rightXValue, rightY);
  rightY += 17;

  doc.fillColor('#000000');

  if (isInvoice && invoice && invoice.manualInvoiceRef) {
    doc.font('Helvetica-Bold').fontSize(7.5).text('Manual Ref No:', rightXLabel, rightY);
    doc.font('Helvetica').fontSize(7.5).text(invoice.manualInvoiceRef, rightXValue, rightY);
    rightY += 11;
  }
  
  const dateLabel = isInvoice ? 'Invoice Date:' : 'Estimate Date:';
  doc.font('Helvetica-Bold').fontSize(7.5).text(dateLabel, rightXLabel, rightY);
  doc.font('Helvetica').fontSize(7.5).text(new Date(docDate).toLocaleDateString('en-IN'), rightXValue, rightY);
  rightY += 11;

  doc.font('Helvetica-Bold').fontSize(7.5).text('Odometer:', rightXLabel, rightY);
  const odo = invoice?.jobCardId?.odometerReading || vehicle.odometerReading || 0;
  doc.font('Helvetica').fontSize(7.5).text(`${odo} km`, rightXValue, rightY);
  rightY += 11;

  // Only show Chassis No if it exists and is not N/A
  const hasChassis = vehicle.chassisNumber && vehicle.chassisNumber.trim() !== '' && vehicle.chassisNumber.toUpperCase() !== 'N/A';
  if (hasChassis) {
    doc.font('Helvetica-Bold').fontSize(7.5).text('Chassis No:', rightXLabel, rightY);
    doc.font('Helvetica').fontSize(7.5).text(vehicle.chassisNumber, rightXValue, rightY);
    rightY += 11;
  }
  
  // Only show Engine No if it exists and is not N/A
  const hasEngine = vehicle.engineNumber && vehicle.engineNumber.trim() !== '' && vehicle.engineNumber.toUpperCase() !== 'N/A';
  if (hasEngine) {
    doc.font('Helvetica-Bold').fontSize(7.5).text('Engine No:', rightXLabel, rightY);
    doc.font('Helvetica').fontSize(7.5).text(vehicle.engineNumber, rightXValue, rightY);
    rightY += 11;
  }

  // Only show PO Number if it exists and is not N/A
  const hasPo = invoice?.poNumber && invoice.poNumber.trim() !== '' && invoice.poNumber.toUpperCase() !== 'N/A';
  if (hasPo) {
    doc.font('Helvetica-Bold').fontSize(7.5).text('PO Number:', rightXLabel, rightY);
    doc.font('Helvetica').text(invoice.poNumber, rightXValue, rightY);
    rightY += 11;
  }

  // Only show RO Number if it exists and is not N/A
  const roNumber = invoice?.roNumber || invoice?.jobCardId?.jobCardNo;
  const hasRo = roNumber && roNumber.trim() !== '' && roNumber.toUpperCase() !== 'N/A';
  if (hasRo) {
    doc.font('Helvetica-Bold').fontSize(7.5).text('RO Number:', rightXLabel, rightY);
    doc.font('Helvetica').text(roNumber, rightXValue, rightY);
    rightY += 11;
  }

  if (isInvoice && invoice && invoice.insuranceClaimDetails) {
    if (invoice.insuranceClaimDetails.insuranceCompany) {
      doc.font('Helvetica-Bold').fontSize(7.5).text('Insurance Co:', rightXLabel, rightY);
      doc.font('Helvetica').fontSize(7.5).text(invoice.insuranceClaimDetails.insuranceCompany, rightXValue, rightY, { width: 185, height: 10, ellipsis: true });
      rightY += 11;
    }
    if (invoice.insuranceClaimDetails.claimNo) {
      doc.font('Helvetica-Bold').fontSize(7.5).text('Claim No:', rightXLabel, rightY);
      doc.font('Helvetica').fontSize(7.5).text(invoice.insuranceClaimDetails.claimNo, rightXValue, rightY);
      rightY += 11;
    }
  }

  const gridBottom = Math.max(leftY + 5, rightY + 5, y + 115);

  // Vertical Separator Line between metadata columns
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(297.5, y).lineTo(297.5, gridBottom).stroke();

  return gridBottom;
}

function drawTableHeader(doc, y, gstMode = 'cgst_sgst') {
  doc.fillColor('#f8fafc').rect(30, y, 535, 25).fill();
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(6.5);
  
  doc.text('S.No', 30, y + 9, { width: 20, align: 'center' });
  doc.text('Description', 50, y + 9, { width: 125, align: 'center' });
  doc.text('HSN Code', 175, y + 9, { width: 35, align: 'center' });
  doc.text('UOM', 210, y + 9, { width: 25, align: 'center' });
  doc.text('Qty', 235, y + 9, { width: 20, align: 'center' });
  doc.text('Rate (Rs.)', 255, y + 9, { width: 40, align: 'center' });
  doc.text('Parts Taxable', 295, y + 5, { width: 45, align: 'center' });
  doc.text('Labour Taxable', 340, y + 5, { width: 45, align: 'center' });
  
  if (gstMode === 'cgst_sgst') {
    doc.text('CGST %', 385, y + 9, { width: 25, align: 'center' });
    doc.text('CGST Amt', 410, y + 9, { width: 35, align: 'center' });
    doc.text('SGST %', 445, y + 9, { width: 25, align: 'center' });
    doc.text('SGST Amt', 470, y + 9, { width: 35, align: 'center' });
    doc.text('Total (Rs.)', 505, y + 9, { width: 60, align: 'center' });
  } else if (gstMode === 'igst') {
    doc.text('IGST %', 385, y + 9, { width: 40, align: 'center' });
    doc.text('IGST Amt', 425, y + 9, { width: 80, align: 'center' });
    doc.text('Total (Rs.)', 505, y + 9, { width: 60, align: 'center' });
  } else {
    // none mode
    doc.text('Total (Rs.)', 385, y + 9, { width: 180, align: 'center' });
  }
  
  doc.strokeColor('#000000').lineWidth(2.0)
     .moveTo(30, y).lineTo(565, y).stroke()
     .moveTo(30, y + 25).lineTo(565, y + 25).stroke();
     
  drawVerticalLines(doc, y, y + 25, gstMode);
}

function drawTableRow(doc, y, index, desc, hsn, uom, qty, rate, partsTaxable, labourTaxable, cgstRate, cgstAmt, sgstRate, sgstAmt, total, gstMode = 'cgst_sgst', igstRate = '', igstAmt = '') {
  doc.fillColor('#000000').font('Helvetica').fontSize(7);
  
  doc.text(index, 30, y + 4, { width: 20, align: 'center' });
  doc.text(desc, 53, y + 4, { width: 119, height: 10, ellipsis: true });
  doc.text(hsn, 175, y + 4, { width: 35, align: 'center' });
  doc.text(uom, 210, y + 4, { width: 25, align: 'center' });
  doc.text(qty, 235, y + 4, { width: 20, align: 'center' });
  doc.text(rate, 255, y + 4, { width: 37, align: 'right' });
  doc.text(partsTaxable, 295, y + 4, { width: 42, align: 'right' });
  doc.text(labourTaxable, 340, y + 4, { width: 42, align: 'right' });
  
  if (gstMode === 'cgst_sgst') {
    doc.text(cgstRate, 385, y + 4, { width: 25, align: 'center' });
    doc.text(cgstAmt, 410, y + 4, { width: 32, align: 'right' });
    doc.text(sgstRate, 445, y + 4, { width: 25, align: 'center' });
    doc.text(sgstAmt, 470, y + 4, { width: 32, align: 'right' });
    doc.text(total, 505, y + 4, { width: 57, align: 'right' });
  } else if (gstMode === 'igst') {
    doc.text(igstRate, 385, y + 4, { width: 40, align: 'center' });
    doc.text(igstAmt, 425, y + 4, { width: 77, align: 'right' });
    doc.text(total, 505, y + 4, { width: 57, align: 'right' });
  } else {
    // none mode
    doc.text(total, 385, y + 4, { width: 177, align: 'right' });
  }
  
  doc.strokeColor('#000000').lineWidth(2.0)
     .moveTo(30, y + 16).lineTo(565, y + 16).stroke();
  
  drawVerticalLines(doc, y, y + 16, gstMode);
}

function drawPartsTotalRow(doc, y, taxableSum, cgstSum, sgstSum, totalSum, gstMode = 'cgst_sgst', igstSum = 0) {
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7);
  doc.text('PARTS TOTAL', 53, y + 4, { width: 119 });
  doc.text(taxableSum.toFixed(2), 295, y + 4, { width: 42, align: 'right' });
  
  if (gstMode === 'cgst_sgst') {
    doc.text(cgstSum.toFixed(2), 410, y + 4, { width: 32, align: 'right' });
    doc.text(sgstSum.toFixed(2), 470, y + 4, { width: 32, align: 'right' });
    doc.text(totalSum.toFixed(2), 505, y + 4, { width: 57, align: 'right' });
  } else if (gstMode === 'igst') {
    doc.text(igstSum.toFixed(2), 425, y + 4, { width: 77, align: 'right' });
    doc.text(totalSum.toFixed(2), 505, y + 4, { width: 57, align: 'right' });
  } else {
    // none mode
    doc.text(totalSum.toFixed(2), 385, y + 4, { width: 177, align: 'right' });
  }

  doc.strokeColor('#000000').lineWidth(2.0)
     .moveTo(30, y + 16).lineTo(565, y + 16).stroke();
  drawVerticalLines(doc, y, y + 16, gstMode);
}

function drawLabourTotalRow(doc, y, taxableSum, cgstSum, sgstSum, totalSum, gstMode = 'cgst_sgst', igstSum = 0) {
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7);
  doc.text('LABOUR TOTAL', 53, y + 4, { width: 119 });
  doc.text(taxableSum.toFixed(2), 340, y + 4, { width: 42, align: 'right' });
  
  if (gstMode === 'cgst_sgst') {
    doc.text(cgstSum.toFixed(2), 410, y + 4, { width: 32, align: 'right' });
    doc.text(sgstSum.toFixed(2), 470, y + 4, { width: 32, align: 'right' });
    doc.text(totalSum.toFixed(2), 505, y + 4, { width: 57, align: 'right' });
  } else if (gstMode === 'igst') {
    doc.text(igstSum.toFixed(2), 425, y + 4, { width: 77, align: 'right' });
    doc.text(totalSum.toFixed(2), 505, y + 4, { width: 57, align: 'right' });
  } else {
    // none mode
    doc.text(totalSum.toFixed(2), 385, y + 4, { width: 177, align: 'right' });
  }

  doc.strokeColor('#000000').lineWidth(2.0)
     .moveTo(30, y + 16).lineTo(565, y + 16).stroke();
  drawVerticalLines(doc, y, y + 16, gstMode);
}

function checkPageOverflow(doc, currentY, gstMode = 'cgst_sgst') {
  if (currentY > 730) {
    doc.addPage();
    // draw new page borders
    doc.strokeColor('#000000').lineWidth(1.5)
       .rect(30, 30, 535, 782).stroke();
     // mini company name header
     doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8.5)
        .text('MVSS Automobiles Private Limited (Continued)', 30, 36, { width: 535, align: 'center' });
    doc.strokeColor('#000000').lineWidth(1.5)
       .moveTo(30, 50).lineTo(565, 50).stroke();
    
    // redraw table header
    drawTableHeader(doc, 55, gstMode);
    return 80; // new Y coordinate
  }
  return currentY;
}

function drawSummaryBlock(doc, y, totals, isInterstate, grandTotalWords) {
  if (y > 570) {
    doc.addPage();
    doc.strokeColor('#000000').lineWidth(1.5)
       .rect(30, 30, 535, 782).stroke();
    y = 40;
  }
  
  // Outer border of the summary block (ends at y + 100)
  doc.strokeColor('#000000').lineWidth(1.5)
     .rect(30, y, 535, 100).stroke();
     
  // Vertical separator line
  doc.moveTo(297.5, y).lineTo(297.5, y + 100).stroke();
  
  const partsBeforeTax = totals.partsTotal || 0;
  const partsCgst = totals.cgstTotalParts || 0;
  const partsSgst = totals.sgstTotalParts || 0;
  const partsIgst = totals.igstTotalParts || 0;
  const partsTaxTotal = partsCgst + partsSgst + partsIgst;
  const partsTotalVal = partsBeforeTax + partsTaxTotal;

  const labourBeforeTax = totals.labourTotal || 0;
  const labourCgst = totals.cgstTotalLabour || 0;
  const labourSgst = totals.sgstTotalLabour || 0;
  const labourIgst = totals.igstTotalLabour || 0;
  const labourTaxTotal = labourCgst + labourSgst + labourIgst;
  const labourTotalVal = labourBeforeTax + labourTaxTotal;

  const discount = totals.discount || 0;
  const totalBeforeDiscount = partsTotalVal + labourTotalVal;
  const grandTotal = totalBeforeDiscount - discount;

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
  
  // Left Side PARTS Summary
  doc.text('PARTS SUMMARY', 35, y + 5);
  doc.font('Helvetica').fontSize(7);
  
  let leftY = y + 18;
  doc.text('Total Parts Amount Before Tax:', 35, leftY);
  doc.text(partsBeforeTax.toFixed(2), 220, leftY, { width: 70, align: 'right' });
  leftY += 12;

  if (!isInterstate) {
    doc.text('Add: CGST:', 35, leftY);
    doc.text(partsCgst.toFixed(2), 220, leftY, { width: 70, align: 'right' });
    leftY += 12;
    
    doc.text('Add: SGST:', 35, leftY);
    doc.text(partsSgst.toFixed(2), 220, leftY, { width: 70, align: 'right' });
    leftY += 12;
  } else {
    doc.text('Add: IGST:', 35, leftY);
    doc.text(partsIgst.toFixed(2), 220, leftY, { width: 70, align: 'right' });
    leftY += 15;
  }
  
  doc.text('Total Parts Tax Amount:', 35, leftY);
  doc.text(partsTaxTotal.toFixed(2), 220, leftY, { width: 70, align: 'right' });
  leftY += 16;
  
  doc.font('Helvetica-Bold');
  doc.text('Total Parts Amount After Tax:', 35, leftY);
  doc.text(partsTotalVal.toFixed(2), 220, leftY, { width: 70, align: 'right' });

  // Right Side LABOUR Summary
  doc.font('Helvetica-Bold').fontSize(7.5);
  doc.text('LABOUR SUMMARY', 302.5, y + 5);
  doc.font('Helvetica').fontSize(7);
  
  let rightY = y + 18;
  doc.text('Total Labour Amount Before Tax:', 302.5, rightY);
  doc.text(labourBeforeTax.toFixed(2), 485, rightY, { width: 70, align: 'right' });
  rightY += 12;
  
  if (!isInterstate) {
    doc.text('Add: CGST:', 302.5, rightY);
    doc.text(labourCgst.toFixed(2), 485, rightY, { width: 70, align: 'right' });
    rightY += 12;
    
    doc.text('Add: SGST:', 302.5, rightY);
    doc.text(labourSgst.toFixed(2), 485, rightY, { width: 70, align: 'right' });
    rightY += 12;
  } else {
    doc.text('Add: IGST:', 302.5, rightY);
    doc.text(labourIgst.toFixed(2), 485, rightY, { width: 70, align: 'right' });
    rightY += 15;
  }
  
  doc.text('Total Labour Tax Amount:', 302.5, rightY);
  doc.text(labourTaxTotal.toFixed(2), 485, rightY, { width: 70, align: 'right' });
  rightY += 16;
  
  doc.font('Helvetica-Bold');
  doc.text('Total Labour Amount After Tax:', 302.5, rightY);
  doc.text(labourTotalVal.toFixed(2), 485, rightY, { width: 70, align: 'right' });
  
  y += 100;
  
  // Total Grand Box
  doc.strokeColor('#000000').lineWidth(1.5)
     .rect(30, y, 535, 30).stroke();
      
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8.5);
  doc.text('TOTAL VALUE:', 35, y + 10);
  
  const roundedGrandTotal = Math.round(grandTotal);
  doc.text(`Rs. ${roundedGrandTotal.toFixed(2)}`, 130, y + 10);
  
  const computedWords = numberToWords(roundedGrandTotal);
  doc.fontSize(7).text(`(${computedWords})`, 220, y + 11, { width: 340, height: 16, ellipsis: true });
  
  y += 30;

  // Discount box if applicable
  if (discount > 0) {
    doc.strokeColor('#000000').lineWidth(1.5)
       .rect(30, y, 535, 20).stroke();
    doc.fillColor('#dc2626').font('Helvetica-Bold').fontSize(7.5);
    doc.text(`Less: Discount: Rs. ${discount.toFixed(2)}`, 35, y + 6);
    doc.text(`Net Payable: Rs. ${grandTotal.toFixed(2)}`, 302.5, y + 6);
    y += 20;
  }

  // Insurance box mappings
  if (totals.approvedAmount > 0) {
    doc.strokeColor('#000000').lineWidth(1.5)
       .rect(30, y, 535, 20).stroke();
    doc.fillColor('#1e3a8a').font('Helvetica-Bold').fontSize(7.5);
    doc.text(`Insurance Claim Approved: Rs. ${totals.approvedAmount.toFixed(2)}`, 35, y + 6);
    doc.text(`Customer Net Payable: Rs. ${totals.customerPayableAmount.toFixed(2)}`, 302.5, y + 6);
    y += 20;
  }

  // Invoice Payment & Settlement Breakdown
  if (totals.isInvoice) {
    const adv = Number(totals.advanceReceived) || 0;
    const paid = Number(totals.amountPaid) || 0;
    const due = Number(totals.balanceDue !== undefined ? totals.balanceDue : Math.max(0, roundedGrandTotal - paid));
    const credit = Number(totals.customerCredit) || 0;
    const statusText = String(totals.paymentStatus || (due <= 0.05 ? 'PAID' : (paid > 0 ? 'PARTIALLY PAID' : 'UNPAID'))).toUpperCase();

    doc.strokeColor('#000000').lineWidth(1.5).rect(30, y, 535, 22).stroke();
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
    
    let leftInfo = `Advance: Rs. ${adv.toFixed(2)}   |   Total Paid: Rs. ${paid.toFixed(2)}`;
    if (credit > 0) {
      leftInfo += `   |   Customer Credit: Rs. ${credit.toFixed(2)}`;
    }
    doc.text(leftInfo, 35, y + 6);

    const dueColor = due <= 0.05 ? '#059669' : '#dc2626';
    doc.fillColor(dueColor).text(`Balance Due: Rs. ${due.toFixed(2)}  (${statusText})`, 302.5, y + 6, { width: 255, align: 'right' });
    y += 22;
  }

  return y;
}

function drawInvoiceFooter(doc, y, isInvoice = false, invoice = null) {
  // Generous gap above Terms & Conditions / Footer section
  y += 25;

  if (y > 650) {
    doc.addPage();
    doc.strokeColor('#000000').lineWidth(2.0)
       .rect(30, 30, 535, 782).stroke();
    y = 40;
  }
  
  doc.strokeColor('#000000').lineWidth(2.0)
     .moveTo(30, y).lineTo(565, y).stroke();
      
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
  
  if (isInvoice) {
    doc.text('Declaration:', 35, y + 12);
    doc.font('Helvetica').fontSize(6.5).fillColor('#64748b')
       .text('We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.', 35, y + 24, { width: 250 });
    if (invoice) {
      doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7)
         .text(`Prepared By: ${invoice.preparedBy || 'Staff Incharge'}`, 50, y + 47);
    }
  } else {
    doc.font('Helvetica-Bold').text('TERMS AND CONDITIONS:', 35, y + 12);
    doc.font('Helvetica').fontSize(6.5).fillColor('#64748b')
       .text('1. All estimates are valid for 15 days only.', 35, y + 24)
       .text('2. Subject to changes in spare parts price at the time of delivery.', 35, y + 34)
       .text('3. Demurrage charges applicable if vehicle not picked up within 3 days of ready alert.', 35, y + 44);
  }
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5)
      .text('For MVSS Automobiles Private Limited', 350, y + 12);

  // Draw the admin signature if it exists
  try {
    const signaturePath = path.join(__dirname, '../uploads/admin_signature.png');
    if (fs.existsSync(signaturePath)) {
      doc.image(signaturePath, 390, y + 72, { fit: [90, 36], align: 'center' });
    }
  } catch (sigErr) {
    console.error('Error drawing admin signature on PDF:', sigErr);
  }
       
  // Customer Signature & Authorized Signatory section with gap above
  const sigY = y + 120;

  doc.strokeColor('#000000').lineWidth(1.5).dash(3, {space: 3})
     .moveTo(350, sigY).lineTo(520, sigY).stroke().undash();
      
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#000000')
     .text('Authorized Signatory', 350, sigY + 7);
        
  doc.strokeColor('#000000').lineWidth(1.5).dash(3, {space: 3})
     .moveTo(50, sigY).lineTo(200, sigY).stroke().undash();
        
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#000000')
     .text('Customer Signature', 50, sigY + 7);
}

// Generate Estimate PDF
function generateEstimatePDF(estimate, customer, vehicle, stream, jobCard) {
  const doc = new PDFDocument({ margin: 30, size: 'A4', bufferPages: true });
  doc.pipe(stream);

  // draw Page 1 outer border
  doc.strokeColor('#000000').lineWidth(1.5)
     .rect(30, 30, 535, 782).stroke();

  // Company and title header
  drawCompanyHeader(doc, 'GST ESTIMATE', '36AAJCM4778P1ZI');

  // Customer & Vehicle metadata
  const docDate = estimate.date || new Date();
  const isInvoice = false;
  const gridBottomY = drawMetadataGrid(doc, 105, customer, vehicle, estimate.estimateNo, docDate, isInvoice, { jobCardId: jobCard });

  const isInterstate = checkIsInterstate(customer);
  const gstMode = isInterstate ? 'igst' : 'cgst_sgst';

  // Table header
  let y = Math.max(gridBottomY || 220, 220);
  drawTableHeader(doc, y, gstMode);
  y += 25;

  let sNo = 1;
  
  // Calculate dynamic parts and labour GST sums
  let partsTaxableSum = 0;
  let partsCgstSum = 0;
  let partsSgstSum = 0;
  let partsIgstSum = 0;
  let partsTotalSum = 0;

  // Parts List
  if (estimate.parts && estimate.parts.length > 0) {
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
    doc.text('PARTS', 53, y + 4);
    
    // draw horizontal line at y + 16
    doc.strokeColor('#000000').lineWidth(1.5)
       .moveTo(30, y + 16).lineTo(565, y + 16).stroke();
    drawVerticalLines(doc, y, y + 16, gstMode);
    y += 16;
    
    estimate.parts.forEach(part => {
      y = checkPageOverflow(doc, y, gstMode);
      
      const qty = part.qty || 1;
      const rate = part.rate || 0;
      const amount = part.taxableValue !== undefined ? part.taxableValue : (qty * rate);
      const gstPercent = (part.gstPercent !== undefined && part.gstPercent !== null && part.gstPercent !== '') ? Number(part.gstPercent) : 18;
      const gstAmount = part.gstAmount !== undefined ? part.gstAmount : (amount * (gstPercent / 100));
      const total = part.total !== undefined ? part.total : (amount + gstAmount);

      const cgstAmt = part.cgstAmount !== undefined ? part.cgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const sgstAmt = part.sgstAmount !== undefined ? part.sgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const igstAmt = part.igstAmount !== undefined ? part.igstAmount : (isInterstate ? gstAmount : 0);
      
      partsTaxableSum += amount;
      partsCgstSum += cgstAmt;
      partsSgstSum += sgstAmt;
      partsIgstSum += igstAmt;
      partsTotalSum += total;

      const cgstRateStr = isInterstate ? '0%' : `${(gstPercent / 2).toFixed(1)}%`;
      const cgstAmtStr = cgstAmt.toFixed(2);
      const sgstRateStr = isInterstate ? '0%' : `${(gstPercent / 2).toFixed(1)}%`;
      const sgstAmtStr = sgstAmt.toFixed(2);
      const igstRateStr = isInterstate ? `${gstPercent.toFixed(1)}%` : '0%';
      const igstAmtStr = igstAmt.toFixed(2);

      drawTableRow(
        doc,
        y,
        sNo.toString(),
        part.name,
        part.hsnCode || 'N/A',
        part.unit || 'Pcs',
        qty.toString(),
        rate.toFixed(2),
        amount.toFixed(2),
        '',
        cgstRateStr,
        cgstAmtStr,
        sgstRateStr,
        sgstAmtStr,
        total.toFixed(2),
        gstMode,
        igstRateStr,
        igstAmtStr
      );
      y += 16;
      sNo++;
    });

    // Parts Subtotal Row
    y = checkPageOverflow(doc, y, gstMode);
    doc.strokeColor('#000000').lineWidth(1.5)
       .moveTo(30, y).lineTo(565, y).stroke();
    drawPartsTotalRow(doc, y, partsTaxableSum, partsCgstSum, partsSgstSum, partsTotalSum, gstMode, partsIgstSum);
    y += 16;
  }

  let labourTaxableSum = 0;
  let labourCgstSum = 0;
  let labourSgstSum = 0;
  let labourIgstSum = 0;
  let labourTotalSum = 0;

  // Labour List
  if (estimate.labour && estimate.labour.length > 0) {
    y = checkPageOverflow(doc, y, gstMode);
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
    doc.text('LABOUR CHARGES', 53, y + 4);
    
    doc.strokeColor('#000000').lineWidth(1.5)
       .moveTo(30, y + 16).lineTo(565, y + 16).stroke();
    drawVerticalLines(doc, y, y + 16, gstMode);
    y += 16;

    estimate.labour.forEach(item => {
      y = checkPageOverflow(doc, y, gstMode);
      
      const qty = item.qty || 1;
      const rate = item.rate || 0;
      const amount = item.taxableValue !== undefined ? item.taxableValue : (qty * rate);
      const gstPercent = (item.gstPercent !== undefined && item.gstPercent !== null && item.gstPercent !== '') ? Number(item.gstPercent) : 18;
      const gstAmount = item.gstAmount !== undefined ? item.gstAmount : (amount * (gstPercent / 100));
      const total = item.total !== undefined ? item.total : (amount + gstAmount);

      const cgstAmt = item.cgstAmount !== undefined ? item.cgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const sgstAmt = item.sgstAmount !== undefined ? item.sgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const igstAmt = item.igstAmount !== undefined ? item.igstAmount : (isInterstate ? gstAmount : 0);

      labourTaxableSum += amount;
      labourCgstSum += cgstAmt;
      labourSgstSum += sgstAmt;
      labourIgstSum += igstAmt;
      labourTotalSum += total;

      const cgstRateStr = isInterstate ? '0%' : `${(gstPercent / 2).toFixed(1)}%`;
      const cgstAmtStr = cgstAmt.toFixed(2);
      const sgstRateStr = isInterstate ? '0%' : `${(gstPercent / 2).toFixed(1)}%`;
      const sgstAmtStr = sgstAmt.toFixed(2);
      const igstRateStr = isInterstate ? `${gstPercent.toFixed(1)}%` : '0%';
      const igstAmtStr = igstAmt.toFixed(2);

      drawTableRow(
        doc,
        y,
        sNo.toString(),
        item.description,
        '998729',
        'ACT',
        qty.toString(),
        rate.toFixed(2),
        '',
        amount.toFixed(2),
        cgstRateStr,
        cgstAmtStr,
        sgstRateStr,
        sgstAmtStr,
        total.toFixed(2),
        gstMode,
        igstRateStr,
        igstAmtStr
      );
      y += 16;
      sNo++;
    });

    // Labour Subtotal Row
    y = checkPageOverflow(doc, y, gstMode);
    doc.strokeColor('#000000').lineWidth(1.5)
       .moveTo(30, y).lineTo(565, y).stroke();
    drawLabourTotalRow(doc, y, labourTaxableSum, labourCgstSum, labourSgstSum, labourTotalSum, gstMode, labourIgstSum);
    y += 16;
  }

  // Draw vertical line borders to close the table cells bottom
  doc.strokeColor('#000000').lineWidth(2.0)
     .moveTo(30, y).lineTo(565, y).stroke();

  // Calculate gross parts and labour discount
  const partsGross = (estimate.parts || []).reduce((sum, p) => sum + (p.qty * p.rate), 0);
  const labourGross = (estimate.labour || []).reduce((sum, l) => sum + (l.rate), 0);
  const partsDiscount = (estimate.parts || []).reduce((sum, p) => sum + (p.discount || 0), 0);
  const labourDiscount = (estimate.labour || []).reduce((sum, l) => sum + (l.discount || 0), 0);
  const discountAmount = partsDiscount + labourDiscount;
  
  // Summary box totals representation using gross values
  const summaryTotals = {
    partsTotal: partsGross,
    labourTotal: labourGross,
    cgstTotalParts: partsCgstSum,
    sgstTotalParts: partsSgstSum,
    igstTotalParts: partsIgstSum,
    gstTotalParts: partsCgstSum + partsSgstSum + partsIgstSum,
    cgstTotalLabour: labourCgstSum,
    sgstTotalLabour: labourSgstSum,
    igstTotalLabour: labourIgstSum,
    gstTotalLabour: labourCgstSum + labourSgstSum + labourIgstSum,
    discount: discountAmount,
    grandTotal: (estimate.manualOverride && estimate.manualGrandTotal !== undefined && estimate.manualGrandTotal !== null)
      ? Number(estimate.manualGrandTotal)
      : (estimate.status === 'Approved' && estimate.approvalMetadata?.finalAmount !== undefined && estimate.approvalMetadata?.finalAmount !== null && Number(estimate.approvalMetadata.finalAmount) > 0
        ? Number(estimate.approvalMetadata.finalAmount)
        : (estimate.totals?.grandTotal !== undefined ? estimate.totals.grandTotal : (partsTaxableSum + partsCgstSum + partsSgstSum + partsIgstSum + labourTaxableSum + labourCgstSum + labourSgstSum + labourIgstSum)))
  };
  
  const grandTotalWords = numberToWords(summaryTotals.grandTotal);

  y = drawSummaryBlock(doc, y, summaryTotals, isInterstate, grandTotalWords);
  drawInvoiceFooter(doc, y, false);

  addPageNumbers(doc);
  doc.end();
}

// Generate GST Tax Invoice PDF
function generateInvoicePDF(invoice, customer, vehicle, stream) {
  const doc = new PDFDocument({ margin: 30, size: 'A4', bufferPages: true });
  doc.pipe(stream);

  // Page 1 border
  doc.strokeColor('#000000').lineWidth(1.5)
     .rect(30, 30, 535, 782).stroke();



  const isInterstate = invoice.gstDetails.isInterstate || false;
  const gstMode = isInterstate ? 'igst' : 'cgst_sgst';

  const docTitle = invoice.invoiceType ? invoice.invoiceType.toUpperCase() : 'TAX INVOICE';
  drawCompanyHeader(doc, docTitle, '36AAJCM4778P1ZI');

  // Customer & Vehicle metadata
  const docDate = invoice.date || new Date();
  const gridBottomY = drawMetadataGrid(doc, 105, customer, vehicle, invoice.invoiceNo, docDate, true, invoice);

  // Table header
  let y = Math.max(gridBottomY || 220, 220);
  drawTableHeader(doc, y, gstMode);
  y += 25;

  let sNo = 1;
  
  // Calculate dynamic parts and labour GST sums
  let partsTaxableSum = 0;
  let partsCgstSum = 0;
  let partsSgstSum = 0;
  let partsIgstSum = 0;
  let partsTotalSum = 0;

  // Parts List
  if (invoice.parts && invoice.parts.length > 0) {
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
    doc.text('PARTS', 53, y + 4);
    
    // draw horizontal line at y + 16
    doc.strokeColor('#000000').lineWidth(1.5)
       .moveTo(30, y + 16).lineTo(565, y + 16).stroke();
    drawVerticalLines(doc, y, y + 16, gstMode);
    y += 16;
    
    invoice.parts.forEach(part => {
      y = checkPageOverflow(doc, y, gstMode);
      
      const qty = part.qty || 1;
      const rate = part.rate || 0;
      const amount = part.amount !== undefined ? part.amount : (qty * rate);
      const gstPercent = part.gstPercent !== undefined ? part.gstPercent : 0;
      const gstAmount = part.gstAmount !== undefined ? part.gstAmount : (amount * (gstPercent / 100));
      const total = part.total !== undefined ? part.total : (amount + gstAmount);

      const cgstAmt = part.cgstAmount !== undefined ? part.cgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const sgstAmt = part.sgstAmount !== undefined ? part.sgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const igstAmt = part.igstAmount !== undefined ? part.igstAmount : (isInterstate ? gstAmount : 0);
      
      partsTaxableSum += amount;
      partsCgstSum += cgstAmt;
      partsSgstSum += sgstAmt;
      partsIgstSum += igstAmt;
      partsTotalSum += total;

      let cgstRateStr, sgstRateStr, igstRateStr;
      if (isInterstate) {
        cgstRateStr = '0%';
        sgstRateStr = '0%';
        igstRateStr = `${gstPercent.toFixed(1)}%`;
      } else {
        cgstRateStr = `${(gstPercent / 2).toFixed(1)}%`;
        sgstRateStr = `${(gstPercent / 2).toFixed(1)}%`;
        igstRateStr = '0%';
      }

      drawTableRow(
        doc,
        y,
        sNo.toString(),
        part.name,
        part.hsnCode || 'N/A',
        'NOS',
        qty.toString(),
        rate.toFixed(2),
        amount.toFixed(2),
        '',
        cgstRateStr,
        cgstAmt.toFixed(2),
        sgstRateStr,
        sgstAmt.toFixed(2),
        total.toFixed(2),
        gstMode,
        igstRateStr,
        igstAmt.toFixed(2)
      );
      y += 16;
      sNo++;
    });

    // Parts Subtotal Row
    y = checkPageOverflow(doc, y, gstMode);
    drawPartsTotalRow(doc, y, partsTaxableSum, partsCgstSum, partsSgstSum, partsTotalSum, gstMode, partsIgstSum);
    y += 16;
  }

  let labourTaxableSum = 0;
  let labourCgstSum = 0;
  let labourSgstSum = 0;
  let labourIgstSum = 0;
  let labourTotalSum = 0;

  // Labour List
  if (invoice.labour && invoice.labour.length > 0) {
    y = checkPageOverflow(doc, y, gstMode);
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
    doc.text('LABOUR CHARGES', 53, y + 4);
    
    doc.strokeColor('#000000').lineWidth(1.5)
       .moveTo(30, y + 16).lineTo(565, y + 16).stroke();
    drawVerticalLines(doc, y, y + 16, gstMode);
    y += 16;

    invoice.labour.forEach(item => {
      y = checkPageOverflow(doc, y, gstMode);
      
      const qty = item.qty || 1;
      const rate = item.rate || 0;
      const amount = item.amount !== undefined ? item.amount : (qty * rate);
      const gstPercent = item.gstPercent !== undefined ? item.gstPercent : 0;
      const gstAmount = item.gstAmount !== undefined ? item.gstAmount : (amount * (gstPercent / 100));
      const total = item.total !== undefined ? item.total : (amount + gstAmount);

      const cgstAmt = item.cgstAmount !== undefined ? item.cgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const sgstAmt = item.sgstAmount !== undefined ? item.sgstAmount : (isInterstate ? 0 : (gstAmount / 2));
      const igstAmt = item.igstAmount !== undefined ? item.igstAmount : (isInterstate ? gstAmount : 0);

      labourTaxableSum += amount;
      labourCgstSum += cgstAmt;
      labourSgstSum += sgstAmt;
      labourIgstSum += igstAmt;
      labourTotalSum += total;

      let cgstRateStr, sgstRateStr, igstRateStr;
      if (isInterstate) {
        cgstRateStr = '0%';
        sgstRateStr = '0%';
        igstRateStr = `${gstPercent.toFixed(1)}%`;
      } else {
        cgstRateStr = `${(gstPercent / 2).toFixed(1)}%`;
        sgstRateStr = `${(gstPercent / 2).toFixed(1)}%`;
        igstRateStr = '0%';
      }

      drawTableRow(
        doc,
        y,
        sNo.toString(),
        item.description,
        '998729',
        'ACT',
        qty.toString(),
        rate.toFixed(2),
        '',
        amount.toFixed(2),
        cgstRateStr,
        cgstAmt.toFixed(2),
        sgstRateStr,
        sgstAmt.toFixed(2),
        total.toFixed(2),
        gstMode,
        igstRateStr,
        igstAmt.toFixed(2)
      );
      y += 16;
      sNo++;
    });

    // Labour Subtotal Row
    y = checkPageOverflow(doc, y, gstMode);
    drawLabourTotalRow(doc, y, labourTaxableSum, labourCgstSum, labourSgstSum, labourTotalSum, gstMode, labourIgstSum);
    y += 16;
  }

  // Draw vertical line borders to close the table cells bottom
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, y).lineTo(565, y).stroke();

  // Calculate discount from invoice totals
  const discountAmount = invoice.totals.discount || 0;

  // Compute gross part and labour totals to fix the double discount subtraction bug
  let partsGrossSum = 0;
  if (invoice.parts && invoice.parts.length > 0) {
    invoice.parts.forEach(part => {
      partsGrossSum += (part.qty || 1) * (part.rate || 0);
    });
  }
  let labourGrossSum = 0;
  if (invoice.labour && invoice.labour.length > 0) {
    invoice.labour.forEach(item => {
      labourGrossSum += (item.qty || 1) * (item.rate || 0);
    });
  }

  // Summary box totals representation using gross values
  const grandTot = invoice.totals.roundedGrandTotal || invoice.totals.grandTotal || 0;
  const advRec = invoice.advanceReceived || 0;
  const amtPaid = invoice.amountPaid || 0;
  const balDue = (invoice.balanceDue !== undefined && invoice.balanceDue !== null)
    ? invoice.balanceDue
    : Math.max(0, grandTot - amtPaid);

  const summaryTotals = {
    isInvoice: true,
    partsTotal: partsGrossSum,
    labourTotal: labourGrossSum,
    cgstTotalParts: partsCgstSum,
    sgstTotalParts: partsSgstSum,
    igstTotalParts: partsIgstSum,
    gstTotalParts: partsCgstSum + partsSgstSum + partsIgstSum,
    cgstTotalLabour: labourCgstSum,
    sgstTotalLabour: labourSgstSum,
    igstTotalLabour: labourIgstSum,
    gstTotalLabour: labourCgstSum + labourSgstSum + labourIgstSum,
    discount: discountAmount,
    grandTotal: grandTot,
    approvedAmount: invoice.insuranceClaimDetails?.approvedAmount || 0,
    customerPayableAmount: invoice.insuranceClaimDetails?.customerPayableAmount || grandTot,
    advanceReceived: advRec,
    amountPaid: amtPaid,
    balanceDue: balDue,
    customerCredit: invoice.customerCredit || 0,
    paymentStatus: invoice.paymentStatus || (balDue <= 0.05 ? 'Paid' : (amtPaid > 0 ? 'Partially Paid' : 'Unpaid'))
  };
  
  const grandTotalWords = invoice.grandTotalWords || numberToWords(invoice.totals.roundedGrandTotal || invoice.totals.grandTotal);

  y = drawSummaryBlock(doc, y, summaryTotals, isInterstate, grandTotalWords);
  drawInvoiceFooter(doc, y, true, invoice);

  addPageNumbers(doc);
  doc.end();
}

// Generate Gate Pass PDF
function generateGatePassPDF(docData, customer, vehicle, stream) {
  const doc = new PDFDocument({ margin: 30, size: 'A4', bufferPages: true });
  doc.pipe(stream);

  // Page 1 border
  doc.strokeColor('#000000').lineWidth(1)
     .rect(30, 30, 535, 782).stroke();

  // Company Header
  drawCompanyHeader(doc, 'VEHICLE GATE EXIT PASS', '36AAJCM4778P1ZI');

  // Metadata / Details Table Grid
  let y = 115;
  doc.strokeColor('#000000').lineWidth(1)
     .rect(30, y, 535, 230).stroke();

  // Vertical separator
  doc.moveTo(200, y).lineTo(200, y + 230).stroke();

  const isInvoice = docData.invoiceNo !== undefined;
  const gpNo = isInvoice ? `GP-${docData.invoiceNo}` : `GP-${docData.jobCardNo}`;
  const refNo = isInvoice ? docData.invoiceNo : docData.jobCardNo;
  const refType = isInvoice ? 'Reference Invoice:' : 'Reference Job Card:';
  
  const dateStr = new Date(docData.date || new Date()).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric'
  });
  const timeStr = new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit', minute: '2-digit'
  });

  const fields = [
    { label: 'Gate Pass Number:', value: gpNo, isBold: true },
    { label: 'Date & Time:', value: `${dateStr} | ${timeStr}` },
    { label: refType, value: refNo, isBold: true },
    { label: 'Customer Name:', value: customer.name || 'N/A' },
    { label: 'Contact Phone:', value: customer.mobile || 'N/A' },
    { label: 'Vehicle Number:', value: vehicle.vehicleNumber || 'N/A', isBold: true },
    { label: 'Vehicle Model & Make:', value: `${vehicle.make || ''} ${vehicle.model || ''}` },
    { label: 'Odometer Reading:', value: `${docData.odometerReading || vehicle.odometerReading || 0} km` },
    { label: 'Service Advisor:', value: docData.serviceAdvisorName || 'Demo Advisor' }
  ];

  fields.forEach((f, idx) => {
    let rowY = y + (idx * 25) + 5;
    
    // Label (left column)
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8.5);
    doc.text(f.label, 45, rowY);
    
    // Value (right column)
    doc.font(f.isBold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    doc.text(f.value, 215, rowY);

    if (idx < fields.length - 1) {
      doc.strokeColor('#000000').lineWidth(1.5)
         .moveTo(30, y + ((idx + 1) * 25)).lineTo(565, y + ((idx + 1) * 25)).stroke();
    }
  });

  y += 230;

  // Status Box
  doc.strokeColor('#000000').lineWidth(1.5)
     .rect(30, y + 20, 535, 40).stroke();

  doc.fillColor('#15803d')
     .rect(31, y + 21, 533, 38)
     .fill();

  doc.fillColor('#ffffff')
     .font('Helvetica-Bold')
     .fontSize(10)
     .text('RELEASED - PAYMENT RECEIVED & VEHICLE DELIVERED', 30, y + 35, { width: 535, align: 'center' });

  y += 90;

  // Signatures Section
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8.5);
  doc.text('Customer Signature', 50, y + 100);
  doc.text('Security Sign-off', 240, y + 100);
  doc.text('Authorized Signatory', 415, y + 100);

  // Draw the admin signature if it exists
  try {
    const signaturePath = path.join(__dirname, '../uploads/admin_signature.png');
    if (fs.existsSync(signaturePath)) {
      doc.image(signaturePath, 430, y + 55, { fit: [80, 30], align: 'center' });
    }
  } catch (sigErr) {
    console.error('Error drawing admin signature on Gate Pass PDF:', sigErr);
  }

  doc.strokeColor('#666666').dash(2, {space: 2})
     .moveTo(50, y + 90).lineTo(170, y + 90).stroke()
     .moveTo(230, y + 90).lineTo(350, y + 90).stroke()
     .moveTo(410, y + 90).lineTo(530, y + 90).stroke()
     .undash();

  addPageNumbers(doc);
  doc.end();
}

const CUSTOMER_TABLE_COLS = [30, 55, 255, 290, 350, 410, 480, 565];

function drawCustomerVerticalLines(doc, yStart, yEnd) {
  doc.strokeColor('#000000').lineWidth(1.2);
  CUSTOMER_TABLE_COLS.forEach(x => {
    doc.moveTo(x, yStart).lineTo(x, yEnd).stroke();
  });
}

function checkCustomerPageOverflow(doc, currentY) {
  if (currentY > 700) {
    doc.addPage();
    doc.strokeColor('#000000').lineWidth(1.5)
       .rect(30, 30, 535, 782).stroke();
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8.5)
       .text('MVSS Automobiles Private Limited (Continued)', 30, 36, { width: 535, align: 'center' });
    doc.strokeColor('#000000').lineWidth(1)
       .moveTo(30, 50).lineTo(565, 50).stroke();
    
    return drawCustomerTableHeader(doc, 55);
  }
  return currentY;
}

function drawCustomerCompanyHeader(doc, title) {
  const logoPath = path.join(__dirname, '../uploads/logo.png');
  try {
    if (fs.existsSync(logoPath)) {
      doc.image(logoPath, 36, 34, { fit: [55, 34], align: 'left' });
    }
  } catch (e) {}

  const textStartX = 30;
  const textWidth = 535;

  doc.fillColor('#0f172a')
     .font('Helvetica-Bold')
     .fontSize(11.5)
     .text('MVSS Automobiles Private Limited', textStartX, 34, { width: textWidth, align: 'center' });

  doc.fillColor('#475569')
     .font('Helvetica-Bold')
     .fontSize(7.5)
     .text('Workshop Management System • Multi-Brand Car Service & Care', textStartX, 47, { width: textWidth, align: 'center' });

  doc.font('Helvetica')
     .fontSize(7)
     .fillColor('#334155')
     .text('Sy. No. 25/1, Opp. Cine Planet, Beside PSR Convention, Kompally, Hyderabad - 500014.', textStartX, 57, { width: textWidth, align: 'center' })
     .text('Phone: +91 9949479765 | Email: accounts@auto4m.in', textStartX, 66, { width: textWidth, align: 'center' });

  // Banner
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, 77).lineTo(565, 77).stroke();

  doc.fillColor('#1e293b')
     .rect(30, 77, 535, 18)
     .fill();

  doc.fillColor('#ffffff')
     .font('Helvetica-Bold')
     .fontSize(9.5)
     .text(title.toUpperCase(), 30, 81.5, { width: 535, align: 'center' });

  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, 95).lineTo(565, 95).stroke();
}

function drawCustomerMetadataGrid(doc, y, customer, vehicle, docNo, docDate, estimate, jobCard) {
  doc.fillColor('#000000').font('Helvetica').fontSize(7.5);

  const jc = jobCard || estimate?.jobCardId || {};
  const jobCardNo = jc.jobCardNo || (typeof estimate?.jobCardId === 'object' ? estimate.jobCardId?.jobCardNo : '') || 'N/A';
  const custName = customer?.name || customer?.companyName || 'Valued Customer';
  let phoneStr = customer?.mobile || customer?.phone || customer?.contactNumber || 'N/A';
  if (customer?.alternateNumber) phoneStr += `, ${customer.alternateNumber}`;
  const addressStr = customer?.address || 'N/A';
  const advisorStr = estimate?.serviceAdvisorName || jc.serviceAdvisor || 'Service Team';
  const regNo = vehicle?.vehicleNumber || vehicle?.regNo || 'N/A';
  const makeModel = `${vehicle?.make || ''} ${vehicle?.model || ''}`.trim() || 'N/A';
  const odo = jc.odometerReading || vehicle?.odometerReading || 0;

  // Left Column Customer Details
  let leftY = y + 4;
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#1e293b').text('CUSTOMER DETAILS', 35, leftY);
  leftY += 13;

  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#000000').text('Customer Name:', 35, leftY);
  doc.font('Helvetica').text(custName, 105, leftY, { width: 185 });
  leftY += 12;

  doc.font('Helvetica-Bold').text('Mobile No:', 35, leftY);
  doc.font('Helvetica').text(phoneStr, 105, leftY, { width: 185 });
  leftY += 12;

  doc.font('Helvetica-Bold').text('Address:', 35, leftY);
  doc.font('Helvetica').text(addressStr, 105, leftY, { width: 185, height: 22, ellipsis: true });
  leftY += 24;

  doc.font('Helvetica-Bold').text('Service Advisor:', 35, leftY);
  doc.font('Helvetica').text(advisorStr, 105, leftY, { width: 185 });

  // Right Column Estimate & Vehicle Details
  let rightY = y + 4;
  const rightXLabel = 302.5;
  const rightXValue = 385;

  doc.font('Helvetica-Bold').fontSize(8).fillColor('#1e293b').text('ESTIMATE & VEHICLE DETAILS', rightXLabel, rightY);
  rightY += 13;

  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#000000').text('Estimate No:', rightXLabel, rightY);
  doc.font('Helvetica').text(docNo, rightXValue, rightY);
  rightY += 12;

  doc.font('Helvetica-Bold').text('Job Card No:', rightXLabel, rightY);
  doc.font('Helvetica-Bold').text(jobCardNo, rightXValue, rightY);
  rightY += 12;

  doc.font('Helvetica-Bold').text('Estimate Date:', rightXLabel, rightY);
  doc.font('Helvetica').text(new Date(docDate).toLocaleDateString('en-IN'), rightXValue, rightY);
  rightY += 12;

  doc.font('Helvetica-Bold').text('Vehicle Reg No:', rightXLabel, rightY);
  doc.font('Helvetica-Bold').text(regNo, rightXValue, rightY);
  rightY += 12;

  doc.font('Helvetica-Bold').text('Make / Model:', rightXLabel, rightY);
  doc.font('Helvetica').text(makeModel, rightXValue, rightY, { width: 175 });
  rightY += 12;

  doc.font('Helvetica-Bold').text('Odometer:', rightXLabel, rightY);
  doc.font('Helvetica').text(`${odo} km`, rightXValue, rightY);

  // Vertical Separator Line between metadata columns
  doc.strokeColor('#000000').lineWidth(1.2)
     .moveTo(297.5, y).lineTo(297.5, y + 105).stroke();

  // Bottom border of metadata block
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, y + 105).lineTo(565, y + 105).stroke();

  return y + 105;
}

function drawCustomerTableHeader(doc, y) {
  doc.fillColor('#f8fafc').rect(30, y, 535, 22).fill();
  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7);

  doc.text('S.No', 30, y + 7, { width: 25, align: 'center' });
  doc.text('Item Description', 58, y + 7, { width: 195, align: 'left' });
  doc.text('Qty', 255, y + 7, { width: 35, align: 'center' });
  doc.text('Rate (Rs.)', 290, y + 7, { width: 55, align: 'right' });
  doc.text('Discount', 350, y + 7, { width: 55, align: 'right' });
  doc.text('GST', 410, y + 7, { width: 65, align: 'right' });
  doc.text('Total (Rs.)', 480, y + 7, { width: 80, align: 'right' });

  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, y).lineTo(565, y).stroke()
     .moveTo(30, y + 22).lineTo(565, y + 22).stroke();

  drawCustomerVerticalLines(doc, y, y + 22);
  return y + 22;
}

function drawCustomerSectionHeader(doc, y, title) {
  const rowHeight = 17;
  doc.fillColor('#f1f5f9').rect(30, y, 535, rowHeight).fill();
  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.5);
  doc.text(title, 40, y + 5);

  doc.strokeColor('#000000').lineWidth(1.2)
     .moveTo(30, y).lineTo(565, y).stroke()
     .moveTo(30, y + rowHeight).lineTo(565, y + rowHeight).stroke();

  // Left and right outer borders
  doc.moveTo(30, y).lineTo(30, y + rowHeight).stroke();
  doc.moveTo(565, y).lineTo(565, y + rowHeight).stroke();
  return y + rowHeight;
}

function drawCustomerTableRow(doc, y, index, desc, qty, unitPrice, discount, gst, total) {
  const rowHeight = 16;
  doc.fillColor('#000000').font('Helvetica').fontSize(7.5);

  doc.text(index, 30, y + 4, { width: 25, align: 'center' });
  doc.text(desc, 58, y + 4, { width: 195, height: 10, ellipsis: true });
  doc.text(qty, 255, y + 4, { width: 35, align: 'center' });
  doc.text(unitPrice, 290, y + 4, { width: 55, align: 'right' });
  doc.text(discount, 350, y + 4, { width: 55, align: 'right' });
  doc.text(gst, 410, y + 4, { width: 65, align: 'right' });
  doc.text(total, 480, y + 4, { width: 80, align: 'right' });

  doc.strokeColor('#000000').lineWidth(0.8)
     .moveTo(30, y + rowHeight).lineTo(565, y + rowHeight).stroke();

  drawCustomerVerticalLines(doc, y, y + rowHeight);
  return y + rowHeight;
}

function drawCustomerSubtotalRow(doc, y, label, subtotalDiscount, subtotalGst, subtotalLineTotal) {
  const rowHeight = 16;
  doc.fillColor('#f8fafc').rect(30, y, 535, rowHeight).fill();
  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.5);

  doc.text(label, 58, y + 4, { width: 195 });
  doc.text(subtotalDiscount > 0 ? subtotalDiscount.toFixed(2) : '-', 350, y + 4, { width: 55, align: 'right' });
  doc.text(subtotalGst > 0 ? subtotalGst.toFixed(2) : '-', 410, y + 4, { width: 65, align: 'right' });
  doc.text(subtotalLineTotal.toFixed(2), 480, y + 4, { width: 80, align: 'right' });

  doc.strokeColor('#000000').lineWidth(1.2)
     .moveTo(30, y + rowHeight).lineTo(565, y + rowHeight).stroke();

  drawCustomerVerticalLines(doc, y, y + rowHeight);
  return y + rowHeight;
}

function drawCustomerSummaryBlock(doc, y, summary, grandTotalWords, isInterstate) {
  if (y > 540) {
    doc.addPage();
    doc.strokeColor('#000000').lineWidth(1.5)
       .rect(30, 30, 535, 782).stroke();
    y = 45;
  }

  const boxHeight = 75;
  doc.strokeColor('#000000').lineWidth(1.2)
     .rect(30, y, 535, boxHeight).stroke();

  // Vertical divider
  doc.moveTo(297.5, y).lineTo(297.5, y + boxHeight).stroke();

  // Left Column: Subtotals & Taxable
  let leftY = y + 8;
  doc.fillColor('#1e293b').font('Helvetica-Bold').fontSize(7.5);
  doc.text('Spare Parts Subtotal (Taxable):', 38, leftY);
  doc.font('Helvetica').text(`Rs. ${summary.partsTaxableSum.toFixed(2)}`, 190, leftY, { width: 100, align: 'right' });
  leftY += 14;

  doc.font('Helvetica-Bold').text('Labour / Service Subtotal (Taxable):', 38, leftY);
  doc.font('Helvetica').text(`Rs. ${summary.labourTaxableSum.toFixed(2)}`, 190, leftY, { width: 100, align: 'right' });
  leftY += 14;

  if (summary.totalDiscount > 0) {
    doc.fillColor('#dc2626').font('Helvetica-Bold').text('Total Discount:', 38, leftY);
    doc.font('Helvetica').text(`- Rs. ${summary.totalDiscount.toFixed(2)}`, 190, leftY, { width: 100, align: 'right' });
    leftY += 14;
  }

  doc.fillColor('#000000').font('Helvetica-Bold').text('Total Taxable Amount:', 38, leftY);
  doc.text(`Rs. ${summary.totalTaxable.toFixed(2)}`, 190, leftY, { width: 100, align: 'right' });

  // Right Column: GST breakdown & Itemized
  let rightY = y + 8;
  const rightXLabel = 305;
  const rightXValue = 460;

  if (isInterstate) {
    doc.fillColor('#1e293b').font('Helvetica-Bold').text('Estimated IGST:', rightXLabel, rightY);
    doc.font('Helvetica').text(`Rs. ${summary.totalGst.toFixed(2)}`, rightXValue, rightY, { width: 100, align: 'right' });
    rightY += 14;
  } else {
    doc.fillColor('#1e293b').font('Helvetica-Bold').text('Estimated CGST:', rightXLabel, rightY);
    doc.font('Helvetica').text(`Rs. ${summary.cgst.toFixed(2)}`, rightXValue, rightY, { width: 100, align: 'right' });
    rightY += 14;

    doc.font('Helvetica-Bold').text('Estimated SGST:', rightXLabel, rightY);
    doc.font('Helvetica').text(`Rs. ${summary.sgst.toFixed(2)}`, rightXValue, rightY, { width: 100, align: 'right' });
    rightY += 14;
  }

  doc.fillColor('#1e293b').font('Helvetica-Bold').text('Total GST Amount:', rightXLabel, rightY);
  doc.font('Helvetica').text(`Rs. ${summary.totalGst.toFixed(2)}`, rightXValue, rightY, { width: 100, align: 'right' });
  rightY += 14;

  doc.fillColor('#000000').font('Helvetica-Bold').text('Itemized Total (Tax Incl.):', rightXLabel, rightY);
  doc.text(`Rs. ${summary.calculatedGrandTotal.toFixed(2)}`, rightXValue, rightY, { width: 100, align: 'right' });

  y += boxHeight;

  // Grand Total Highlight Banner
  const grandTotalHeight = 32;
  doc.fillColor('#f8fafc').rect(30, y, 535, grandTotalHeight).fill();
  doc.strokeColor('#000000').lineWidth(1.5).rect(30, y, 535, grandTotalHeight).stroke();

  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9);
  const titleLabel = summary.hasOverride ? 'FINAL ESTIMATED AMOUNT (OVERRIDE):' : 'FINAL ESTIMATED AMOUNT:';
  doc.text(titleLabel, 38, y + 10);

  const roundedGrandTotal = Math.round(summary.finalGrandTotal);
  doc.fontSize(10.5).text(`Rs. ${roundedGrandTotal.toFixed(2)}`, 235, y + 9);

  doc.fontSize(7.5).font('Helvetica').fillColor('#334155')
     .text(`(${grandTotalWords})`, 335, y + 10, { width: 225, height: 16, ellipsis: true });

  return y + grandTotalHeight;
}

function drawCustomerFooter(doc, y) {
  // Generous gap before Footer section
  y += 12;

  if (y > 660) {
    doc.addPage();
    doc.strokeColor('#000000').lineWidth(1.5)
       .rect(30, 30, 535, 782).stroke();
    y = 45;
  }

  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, y).lineTo(565, y).stroke();

  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.5);
  doc.text('TERMS AND CONDITIONS:', 35, y + 8);

  doc.font('Helvetica').fontSize(6.5).fillColor('#475569')
     .text('1. All estimates are valid for 15 days from the date of issuance.', 35, y + 20)
     .text('2. Estimation is based on visual examination. Additional repairs or parts required after dismantling will be communicated for approval.', 35, y + 30)
     .text('3. Demurrage charges applicable if the vehicle is not collected within 3 days after completion intimation.', 35, y + 40);

  // Signatures
  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.5)
     .text('For MVSS Automobiles Private Limited', 360, y + 8);

  // Draw admin signature if available
  try {
    const signaturePath = path.join(__dirname, '../uploads/admin_signature.png');
    if (fs.existsSync(signaturePath)) {
      doc.image(signaturePath, 390, y + 22, { fit: [90, 32], align: 'center' });
    }
  } catch (sigErr) {
    console.error('Error drawing admin signature on Customer PDF:', sigErr);
  }

  const sigY = y + 68;

  // Customer signature dashed line
  doc.strokeColor('#000000').lineWidth(1).dash(3, {space: 3})
     .moveTo(40, sigY).lineTo(180, sigY).stroke();

  // Authorized signatory dashed line
  doc.moveTo(370, sigY).lineTo(510, sigY).stroke().undash();

  doc.fillColor('#000000').font('Helvetica').fontSize(7)
     .text('Customer Approval & Signature', 45, sigY + 5)
     .text('Authorized Signatory', 405, sigY + 5);

  // Workshop Contact Line at bottom
  const contactY = sigY + 22;
  doc.strokeColor('#cbd5e1').lineWidth(0.8)
     .moveTo(30, contactY).lineTo(565, contactY).stroke();

  doc.fillColor('#64748b').font('Helvetica').fontSize(6.5)
     .text('MVSS Automobiles Private Limited • Sy. No. 25/1, Opp. Cine Planet, Kompally, Hyderabad - 500014 • Helpline: +91 9949479765 • accounts@auto4m.in', 30, contactY + 4, { width: 535, align: 'center' });

  return contactY + 16;
}

function generateCustomerEstimatePDF(estimate, customer, vehicle, stream, jobCard) {
  const doc = new PDFDocument({ margin: 30, size: 'A4', bufferPages: true });
  doc.pipe(stream);

  // draw outer border on Page 1
  doc.strokeColor('#000000').lineWidth(1.5)
     .rect(30, 30, 535, 782).stroke();

  // Company and title header
  drawCustomerCompanyHeader(doc, 'CUSTOMER ESTIMATE');

  // Customer & Vehicle metadata
  const docDate = estimate.date || new Date();
  let y = drawCustomerMetadataGrid(doc, 95, customer, vehicle, estimate.estimateNo || 'EST', docDate, estimate, jobCard);

  // Table header
  y = drawCustomerTableHeader(doc, y);

  // Normalize parts and labour
  let partsList = [];
  if (Array.isArray(estimate.parts) && estimate.parts.length > 0) {
    partsList = estimate.parts;
  } else if (Array.isArray(estimate.items) && estimate.items.length > 0) {
    partsList = estimate.items.filter(i => (i.type || '').toLowerCase() === 'part');
  }

  let labourList = [];
  if (Array.isArray(estimate.labour) && estimate.labour.length > 0) {
    labourList = estimate.labour;
  } else if (Array.isArray(estimate.items) && estimate.items.length > 0) {
    labourList = estimate.items.filter(i => (i.type || '').toLowerCase() === 'labour');
  }

  let sNo = 1;
  let partsTaxableSum = 0;
  let partsGstSum = 0;
  let partsDiscountSum = 0;
  let partsTotalSum = 0;

  // Spare Parts Section
  if (partsList.length > 0) {
    y = checkCustomerPageOverflow(doc, y);
    y = drawCustomerSectionHeader(doc, y, 'A. SPARE PARTS ESTIMATE');

    partsList.forEach(part => {
      y = checkCustomerPageOverflow(doc, y);

      const name = part.name || part.description || 'Spare Part';
      const qty = Number(part.qty || 1);
      const rate = Number(part.rate || 0);
      const discount = Number(part.discount || 0);
      const taxable = part.taxableValue !== undefined ? Number(part.taxableValue) : Math.max(0, (qty * rate) - discount);
      const gstPercent = (part.gstPercent !== undefined && part.gstPercent !== null && part.gstPercent !== '') ? Number(part.gstPercent) : 18;
      const gstAmount = part.gstAmount !== undefined ? Number(part.gstAmount) : (taxable * (gstPercent / 100));
      const lineTotal = part.total !== undefined ? Number(part.total) : (taxable + gstAmount);

      partsTaxableSum += taxable;
      partsGstSum += gstAmount;
      partsDiscountSum += discount;
      partsTotalSum += lineTotal;

      const discountStr = discount > 0 ? discount.toFixed(2) : '-';
      const gstStr = `${gstPercent}%`;

      y = drawCustomerTableRow(
        doc,
        y,
        sNo.toString(),
        name,
        qty.toString(),
        rate.toFixed(2),
        discountStr,
        gstStr,
        lineTotal.toFixed(2)
      );
      sNo++;
    });

    y = checkCustomerPageOverflow(doc, y);
    y = drawCustomerSubtotalRow(doc, y, 'PARTS SUBTOTAL', partsDiscountSum, partsGstSum, partsTotalSum);
  }

  let labourTaxableSum = 0;
  let labourGstSum = 0;
  let labourDiscountSum = 0;
  let labourTotalSum = 0;

  // Labour Section
  if (labourList.length > 0) {
    y = checkCustomerPageOverflow(doc, y);
    y = drawCustomerSectionHeader(doc, y, 'B. LABOUR & SERVICES ESTIMATE');

    labourList.forEach(item => {
      y = checkCustomerPageOverflow(doc, y);

      const desc = item.description || item.name || 'Labour Charge';
      const qty = Number(item.qty || 1);
      const rate = Number(item.rate || 0);
      const discount = Number(item.discount || 0);
      const taxable = item.taxableValue !== undefined ? Number(item.taxableValue) : Math.max(0, (qty * rate) - discount);
      const gstPercent = (item.gstPercent !== undefined && item.gstPercent !== null && item.gstPercent !== '') ? Number(item.gstPercent) : 18;
      const gstAmount = item.gstAmount !== undefined ? Number(item.gstAmount) : (taxable * (gstPercent / 100));
      const lineTotal = item.total !== undefined ? Number(item.total) : (taxable + gstAmount);

      labourTaxableSum += taxable;
      labourGstSum += gstAmount;
      labourDiscountSum += discount;
      labourTotalSum += lineTotal;

      const discountStr = discount > 0 ? discount.toFixed(2) : '-';
      const gstStr = `${gstPercent}%`;

      y = drawCustomerTableRow(
        doc,
        y,
        sNo.toString(),
        desc,
        qty.toString(),
        rate.toFixed(2),
        discountStr,
        gstStr,
        lineTotal.toFixed(2)
      );
      sNo++;
    });

    y = checkCustomerPageOverflow(doc, y);
    y = drawCustomerSubtotalRow(doc, y, 'LABOUR SUBTOTAL', labourDiscountSum, labourGstSum, labourTotalSum);
  }

  // Draw bottom border to close the table cells
  doc.strokeColor('#000000').lineWidth(1.5)
     .moveTo(30, y).lineTo(565, y).stroke();

  y += 8;

  // Totals & Overrides
  const totalDiscount = partsDiscountSum + labourDiscountSum;
  const totalTaxable = partsTaxableSum + labourTaxableSum;
  const totalGst = partsGstSum + labourGstSum;
  const calculatedGrandTotal = partsTotalSum + labourTotalSum;

  const isInterstate = checkIsInterstate(customer);
  const igst = isInterstate ? totalGst : 0;
  const cgst = isInterstate ? 0 : (totalGst / 2);
  const sgst = isInterstate ? 0 : (totalGst / 2);

  const hasOverride = Boolean(
    estimate.manualOverride &&
    estimate.manualGrandTotal !== undefined &&
    estimate.manualGrandTotal !== null &&
    !isNaN(Number(estimate.manualGrandTotal))
  );

  const finalGrandTotal = hasOverride
    ? Number(estimate.manualGrandTotal)
    : (estimate.status === 'Approved' && estimate.approvalMetadata?.finalAmount !== undefined && estimate.approvalMetadata?.finalAmount !== null && Number(estimate.approvalMetadata.finalAmount) > 0
      ? Number(estimate.approvalMetadata.finalAmount)
      : (estimate.totals?.grandTotal !== undefined && estimate.totals.grandTotal !== null ? Number(estimate.totals.grandTotal) : calculatedGrandTotal));

  const summary = {
    partsTaxableSum,
    partsTotalSum,
    labourTaxableSum,
    labourTotalSum,
    totalDiscount,
    totalTaxable,
    totalGst,
    calculatedGrandTotal,
    isInterstate,
    cgst,
    sgst,
    igst,
    hasOverride,
    finalGrandTotal
  };

  const grandTotalWords = numberToWords(Math.round(finalGrandTotal));

  y = drawCustomerSummaryBlock(doc, y, summary, grandTotalWords, isInterstate);
  drawCustomerFooter(doc, y);

  addPageNumbers(doc);
  doc.end();
}

// Generate Payment Receipt PDF
function generatePaymentReceiptPDF({ receiptNo, receiptDate, payment, jobCard, invoice, customer, vehicle, financialSummary, stream }) {
  const doc = new PDFDocument({ margin: 30, size: 'A4', bufferPages: true });
  doc.pipe(stream);

  // Outer border
  doc.strokeColor('#000000').lineWidth(1.5).rect(30, 30, 535, 782).stroke();

  // Company Header
  drawCompanyHeader(doc, 'OFFICIAL PAYMENT RECEIPT', '36AAJCM4778P1ZI');

  let y = 115;
  // Receipt Metadata Grid
  doc.strokeColor('#000000').lineWidth(1).rect(30, y, 535, 55).stroke();
  doc.moveTo(297.5, y).lineTo(297.5, y + 55).stroke();

  const formattedDate = new Date(receiptDate || payment?.paymentDate || Date.now()).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8.5);
  doc.text('RECEIPT NO:', 35, y + 8);
  doc.font('Helvetica').fontSize(8.5).text(receiptNo || `REC-${payment?._id?.toString()?.slice(-8)?.toUpperCase() || 'PAYMENT'}`, 110, y + 8);

  doc.font('Helvetica-Bold').text('DATE & TIME:', 35, y + 23);
  doc.font('Helvetica').fontSize(8).text(formattedDate, 110, y + 23);

  doc.font('Helvetica-Bold').text('ISSUED BY:', 35, y + 38);
  doc.font('Helvetica').fontSize(8).text(payment?.recordedBy || 'Accounts Department', 110, y + 38);

  doc.font('Helvetica-Bold').text('JOB CARD NO:', 305, y + 8);
  doc.font('Helvetica').fontSize(8.5).text(jobCard?.jobCardNo || 'N/A', 390, y + 8);

  doc.font('Helvetica-Bold').text('INVOICE NO:', 305, y + 23);
  doc.font('Helvetica').fontSize(8.5).text(invoice?.invoiceNo || 'Pending / Draft', 390, y + 23);

  doc.font('Helvetica-Bold').text('PAYMENT CLASS:', 305, y + 38);
  const isAdv = payment?.isAdvance || payment?.paymentMode !== undefined || payment?.type === 'Advance Deposit';
  doc.font('Helvetica').fontSize(8.5).text(isAdv ? 'Advance Deposit' : 'Final Settlement', 390, y + 38);

  y += 65;

  // Customer & Vehicle Information Block
  doc.strokeColor('#000000').lineWidth(1).rect(30, y, 535, 60).stroke();
  doc.moveTo(297.5, y).lineTo(297.5, y + 60).stroke();

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8);
  doc.text('RECEIVED FROM (CUSTOMER):', 35, y + 7);
  doc.font('Helvetica').fontSize(8.5).text(customer?.name || 'Valued Customer', 35, y + 20);
  doc.fontSize(7.5).fillColor('#475569')
     .text(`Mobile: ${customer?.mobile || customer?.phone || 'N/A'}`, 35, y + 33)
     .text(`Address: ${customer?.address || 'N/A'}`, 35, y + 45, { width: 250, ellipsis: true });

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8);
  doc.text('VEHICLE DETAILS:', 305, y + 7);
  doc.font('Helvetica').fontSize(8.5).text(vehicle?.vehicleNumber || vehicle?.regNo || 'N/A', 305, y + 20);
  doc.fontSize(7.5).fillColor('#475569')
     .text(`Make & Model: ${vehicle?.make || ''} ${vehicle?.model || ''}`, 305, y + 33)
     .text(`Odometer: ${jobCard?.odometerReading || vehicle?.odometerReading || 'N/A'} km`, 305, y + 45);

  y += 70;

  // Payment Details Section Header
  doc.fillColor('#1e293b').rect(30, y, 535, 18).fill();
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9).text('TRANSACTION RECEIPT DETAILS', 35, y + 4);
  y += 18;

  // Table Header
  doc.strokeColor('#000000').lineWidth(1).rect(30, y, 535, 20).stroke();
  doc.fillColor('#f8fafc').rect(30.5, y + 0.5, 534, 19).fill();
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
  doc.text('PAYMENT MODE', 35, y + 6);
  doc.text('TRANSACTION / REF ID', 160, y + 6);
  doc.text('REMARKS', 320, y + 6);
  doc.text('AMOUNT RECEIVED', 460, y + 6, { width: 95, align: 'right' });
  y += 20;

  // Table Row
  const payAmt = Number(payment?.amount || 0);
  let payMode = payment?.paymentMode || payment?.paymentType || payment?.mode || 'Unknown / Not Recorded';
  let payRemarks = payment?.remarks || '-';
  if (payment?.remarks && payment.remarks.includes('[Mode: ')) {
    const match = payment.remarks.match(/\[Mode:\s*([^\]]+)\]/);
    if (match && match[1]) {
      payMode = match[1].trim();
      payRemarks = payment.remarks.replace(/\[Mode:\s*[^\]]+\]\s*/g, '').trim() || '-';
    }
  }
  if (payMode === 'Scanner Payment (QR)' || payMode === 'Scanner Payment' || payMode === 'QR') payMode = 'QR / Scanner Payment';
  if (payMode === 'Card Swipe') payMode = 'Card';
  if (payMode === 'Online') payMode = 'UPI';
  const payTxn = payment?.transactionId || payment?.referenceNumber || payment?.txnId || 'N/A';

  doc.strokeColor('#000000').lineWidth(1).rect(30, y, 535, 25).stroke();
  doc.fillColor('#000000').font('Helvetica').fontSize(8);
  doc.text(payMode, 35, y + 8);
  doc.font('Helvetica-Bold').text(payTxn, 160, y + 8, { width: 150, ellipsis: true });
  doc.font('Helvetica').text(payRemarks, 320, y + 8, { width: 135, ellipsis: true });
  doc.font('Helvetica-Bold').fontSize(9).text(`Rs. ${payAmt.toFixed(2)}`, 460, y + 8, { width: 95, align: 'right' });
  y += 25;

  // Amount In Words Box
  doc.strokeColor('#000000').lineWidth(1).rect(30, y, 535, 24).stroke();
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8).text('Amount in Words:', 35, y + 7);
  doc.font('Helvetica').fontSize(8).text(`INR ${numberToWords(Math.round(payAmt))}`, 125, y + 7, { width: 430, ellipsis: true });
  y += 34;

  // Account Standing Summary Box
  doc.fillColor('#1e293b').rect(30, y, 535, 18).fill();
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9).text('ACCOUNT FINANCIAL SUMMARY', 35, y + 4);
  y += 18;

  const finBill = Number(financialSummary?.finalBillAmount || invoice?.totals?.roundedGrandTotal || invoice?.totals?.grandTotal || jobCard?.billingSummary?.grandTotal || 0);
  const finAdv = Number(financialSummary?.totalAdvance || 0);
  const finFinal = Number(financialSummary?.totalFinal || 0);
  const finRec = Number(financialSummary?.totalReceived || (finAdv + finFinal));
  const finWaived = Number(financialSummary?.waivedAmount || 0);
  const finBal = Number(financialSummary?.balanceDue !== undefined ? financialSummary.balanceDue : Math.max(0, finBill - finRec));
  const finCredit = Number(financialSummary?.customerCredit || 0);
  const finStatus = String(financialSummary?.paymentStatus || (finBal <= 0.05 ? 'Fully Paid' : 'Partially Paid')).toUpperCase();

  doc.strokeColor('#000000').lineWidth(1).rect(30, y, 535, 80).stroke();
  
  // Left side: totals breakdown
  doc.fillColor('#000000').font('Helvetica').fontSize(8);
  doc.text('Final Invoice / Bill Amount:', 35, y + 8);
  doc.font('Helvetica-Bold').text(`Rs. ${finBill.toFixed(2)}`, 180, y + 8, { width: 80, align: 'right' });

  doc.font('Helvetica').text('Total Advance Received:', 35, y + 22);
  doc.font('Helvetica-Bold').text(`Rs. ${finAdv.toFixed(2)}`, 180, y + 22, { width: 80, align: 'right' });

  doc.font('Helvetica').text('Total Balance Received:', 35, y + 36);
  doc.font('Helvetica-Bold').text(`Rs. ${finFinal.toFixed(2)}`, 180, y + 36, { width: 80, align: 'right' });

  doc.font('Helvetica').text('Total Amount Received to Date:', 35, y + 50);
  doc.font('Helvetica-Bold').fillColor('#059669').text(`Rs. ${finRec.toFixed(2)}`, 180, y + 50, { width: 80, align: 'right' });

  if (finWaived > 0) {
    doc.fillColor('#7c3aed').font('Helvetica').text('Waived / Discounted:', 35, y + 64);
    doc.font('Helvetica-Bold').text(`Rs. ${finWaived.toFixed(2)}`, 180, y + 64, { width: 80, align: 'right' });
  }

  // Right side: Outstanding Balance & Status
  doc.moveTo(297.5, y).lineTo(297.5, y + 80).stroke();

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(8.5);
  doc.text('OUTSTANDING BALANCE DUE:', 310, y + 12);
  const dueCol = finBal <= 0.05 ? '#059669' : '#dc2626';
  doc.fillColor(dueCol).fontSize(14).font('Helvetica-Bold').text(`Rs. ${finBal.toFixed(2)}`, 310, y + 26);

  if (finCredit > 0) {
    doc.fillColor('#2563eb').fontSize(8).font('Helvetica-Bold').text(`Customer Excess Credit: Rs. ${finCredit.toFixed(2)}`, 310, y + 46);
  }

  doc.fillColor('#000000').fontSize(8).font('Helvetica-Bold').text('PAYMENT STATUS:', 310, y + 58);
  doc.fillColor(dueCol).text(finStatus, 410, y + 58);

  y += 95;

  // Terms and Signature block
  doc.strokeColor('#000000').lineWidth(1).rect(30, y, 535, 110).stroke();
  doc.moveTo(297.5, y).lineTo(297.5, y + 110).stroke();

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5).text('TERMS & NOTES:', 35, y + 8);
  doc.fillColor('#475569').font('Helvetica').fontSize(6.5)
     .text('1. All payments are subject to realization of Cheque / Online / UPI transfer.', 35, y + 20, { width: 250 })
     .text('2. This is a computer generated official payment receipt.', 35, y + 32, { width: 250 })
     .text('3. Please retain this receipt for warranty and service records.', 35, y + 44, { width: 250 })
     .text('4. Goods once sold will be taken back or replaced as per company policy.', 35, y + 56, { width: 250 });

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5).text('For MVSS AUTOMOBILES PVT LTD', 310, y + 8);
  doc.fillColor('#64748b').font('Helvetica').fontSize(7).text('(Authorized Signatory / Cashier)', 310, y + 88);

  addPageNumbers(doc);
  doc.end();
}

/**
 * Renders generateInvoicePDF into a Promise<Buffer> for media upload / WhatsApp delivery.
 */
function generateInvoicePDFBuffer(invoice, customer, vehicle) {
  const { PassThrough } = require('stream');
  return new Promise((resolve, reject) => {
    const chunks = [];
    const pass = new PassThrough();
    pass.on('data', (chunk) => chunks.push(chunk));
    pass.on('end', () => resolve(Buffer.concat(chunks)));
    pass.on('error', reject);
    try {
      generateInvoicePDF(invoice, customer, vehicle, pass);
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generateJobCardPDF,
  generateEstimatePDF,
  generateCustomerEstimatePDF,
  generateInvoicePDF,
  generateInvoicePDFBuffer,
  generateGatePassPDF,
  generatePaymentReceiptPDF,
};

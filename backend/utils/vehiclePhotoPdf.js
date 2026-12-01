const PDFDocument = require('pdfkit');
const axios = require('axios');
const { resolveJobCardPhotoMedia } = require('./photoMedia');

/**
 * Generates a clean, filesystem- and WhatsApp-friendly PDF filename from Job Card number.
 * Examples:
 *  - 'MVSS/JC/26-27/188' -> 'MVSS_JC_26-27_188_Vehicle_Photos.pdf'
 *  - 'JC_188'            -> 'MVSS_JC_188_Vehicle_Photos.pdf'
 *  - '188'               -> 'MVSS_JC_188_Vehicle_Photos.pdf'
 */
function buildVehiclePhotoPdfFilename(jobCardNo) {
  const raw = String(jobCardNo || '').trim();
  if (!raw) {
    return 'MVSS_Vehicle_Photos.pdf';
  }
  const sanitized = raw
    .replace(/[\\/\s:]+/g, '_')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!sanitized) {
    return 'MVSS_Vehicle_Photos.pdf';
  }

  const upper = sanitized.toUpperCase();
  const prefix = upper.startsWith('MVSS') ? sanitized : `MVSS_${sanitized.startsWith('JC') ? sanitized : `JC_${sanitized}`}`;
  return `${prefix}_Vehicle_Photos.pdf`;
}

/**
 * Reads JPEG EXIF Orientation tag (1..8) from a raw image Buffer without native dependencies.
 * Returns 1 when no EXIF orientation tag is present (PNG or standard orientation JPEG).
 */
function parseJpegExifOrientation(buffer) {
  try {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return 1;
    // Check JPEG SOI marker (0xFF 0xD8)
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return 1;

    let offset = 2;
    while (offset + 4 <= buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      offset += 2;

      // SOS (0xDA) or EOI (0xD9) means image scan started / ended
      if (marker === 0xda || marker === 0xd9) break;
      // Standalone markers without length
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

      if (offset + 2 > buffer.length) break;
      const segLength = buffer.readUInt16BE(offset);
      if (segLength < 2 || offset + segLength > buffer.length) break;

      // APP1 (0xE1) with 'Exif\0\0'
      if (marker === 0xe1 && segLength >= 16) {
        if (buffer.toString('ascii', offset + 2, offset + 8) === 'Exif\0\0') {
          const tiffStart = offset + 8;
          const byteOrder = buffer.toString('ascii', tiffStart, tiffStart + 2);
          const littleEndian = byteOrder === 'II';
          if (!littleEndian && byteOrder !== 'MM') return 1;

          const readU16 = (pos) => (littleEndian ? buffer.readUInt16LE(pos) : buffer.readUInt16BE(pos));
          const readU32 = (pos) => (littleEndian ? buffer.readUInt32LE(pos) : buffer.readUInt32BE(pos));

          const ifdOffset = readU32(tiffStart + 4);
          const ifdPos = tiffStart + ifdOffset;
          if (ifdPos + 2 > buffer.length) return 1;

          const numEntries = readU16(ifdPos);
          for (let i = 0; i < numEntries; i++) {
            const entryPos = ifdPos + 2 + i * 12;
            if (entryPos + 12 > buffer.length) break;
            const tag = readU16(entryPos);
            if (tag === 0x0112) {
              const orientation = readU16(entryPos + 8);
              return orientation >= 1 && orientation <= 8 ? orientation : 1;
            }
          }
          return 1;
        }
      }

      offset += segLength;
    }
  } catch (_) {
    // Fallback cleanly to standard orientation
  }
  return 1;
}

/**
 * Draws an image buffer upright within (drawX, drawY, drawW, drawH), preserving aspect ratio
 * and handling JPEG EXIF orientation (portrait/landscape camera metadata).
 */
function drawOrientedImage(doc, buffer, drawX, drawY, drawW, drawH, orientation = 1) {
  if (orientation === 1 || orientation < 1 || orientation > 8) {
    doc.image(buffer, drawX, drawY, { width: drawW, height: drawH });
    return;
  }

  doc.save();
  try {
    switch (orientation) {
      case 2:
        doc.translate(drawX + drawW, drawY);
        doc.scale(-1, 1);
        doc.image(buffer, 0, 0, { width: drawW, height: drawH });
        break;
      case 3:
        doc.translate(drawX + drawW, drawY + drawH);
        doc.rotate(180);
        doc.image(buffer, 0, 0, { width: drawW, height: drawH });
        break;
      case 4:
        doc.translate(drawX, drawY + drawH);
        doc.scale(1, -1);
        doc.image(buffer, 0, 0, { width: drawW, height: drawH });
        break;
      case 5:
        doc.translate(drawX, drawY);
        doc.rotate(90);
        doc.scale(1, -1);
        doc.image(buffer, 0, 0, { width: drawH, height: drawW });
        break;
      case 6:
        doc.translate(drawX + drawW, drawY);
        doc.rotate(90);
        doc.image(buffer, 0, 0, { width: drawH, height: drawW });
        break;
      case 7:
        doc.translate(drawX + drawW, drawY + drawH);
        doc.rotate(-90);
        doc.scale(1, -1);
        doc.image(buffer, 0, 0, { width: drawH, height: drawW });
        break;
      case 8:
        doc.translate(drawX, drawY + drawH);
        doc.rotate(-90);
        doc.image(buffer, 0, 0, { width: drawH, height: drawW });
        break;
      default:
        doc.image(buffer, drawX, drawY, { width: drawW, height: drawH });
        break;
    }
  } finally {
    doc.restore();
  }
}

/**
 * Generates a single combined PDF containing all selected vehicle photos (1 photo per page).
 * Automatically sets Portrait or Landscape A4 page orientation per image without cropping,
 * preserves image quality/aspect ratio, and includes Job Card No & Vehicle Reg No in header.
 */
async function generateVehiclePhotosPdf({
  jobCardNo,
  vehicleNumber,
  customerName,
  photos = [],
  serverBase = '',
  mongoose,
  downloadPhotoStream,
  photoExists,
  customAxios = axios
}) {
  if (!Array.isArray(photos) || photos.length === 0) {
    throw new Error('At least one vehicle photo is required to generate PDF.');
  }

  const cleanJobCardNo = String(jobCardNo || 'Job Card').trim();
  const cleanVehicleNo = String(vehicleNumber || 'Vehicle').trim();
  const cleanCustomerName = String(customerName || 'Valued Customer').trim();
  const filename = buildVehiclePhotoPdfFilename(cleanJobCardNo);

  // 1. Resolve all photo buffers first so we fail cleanly before building an incomplete PDF
  const resolvedPhotos = [];
  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i];
    const media = await resolveJobCardPhotoMedia({
      photo,
      photoUrl: photo?.url,
      serverBase,
      mongoose,
      downloadPhotoStream,
      photoExists,
      customAxios
    });

    let imgBuffer = media?.buffer || null;
    if (!imgBuffer && media?.finalUrl) {
      const fetchRes = await customAxios.get(media.finalUrl, {
        responseType: 'arraybuffer',
        timeout: 15000,
        validateStatus: () => true
      });
      if (fetchRes.status >= 200 && fetchRes.status < 300 && fetchRes.data && fetchRes.data.byteLength > 0) {
        imgBuffer = Buffer.from(fetchRes.data);
      } else {
        throw new Error(`Could not fetch image binary for photo #${i + 1} (${media.finalUrl}): HTTP ${fetchRes.status}`);
      }
    }

    if (!imgBuffer || imgBuffer.length === 0) {
      throw new Error(`Photo #${i + 1} has empty image data and cannot be added to PDF.`);
    }

    resolvedPhotos.push({
      buffer: imgBuffer,
      photoType: String(photo?.photoType || 'Vehicle Photo').trim(),
      notes: String(photo?.notes || '').trim(),
      uploadedAt: photo?.uploadedAt || null
    });
  }

  // 2. Build PDF with PDFKit (1 photo per page, adaptive portrait/landscape orientation)
  const doc = new PDFDocument({
    autoFirstPage: false,
    bufferPages: true,
    compress: true,
    info: {
      Title: `${cleanJobCardNo} - Vehicle Photos (${cleanVehicleNo})`,
      Author: 'MVSS Automobiles Private Limited',
      Subject: `Vehicle Inspection & Service Photos for ${cleanVehicleNo}`
    }
  });

  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const endPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));
  });

  const totalCount = resolvedPhotos.length;
  const generatedStamp = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });

  for (let i = 0; i < totalCount; i++) {
    const item = resolvedPhotos[i];
    let imgMeta;
    try {
      imgMeta = doc.openImage(item.buffer);
    } catch (imgErr) {
      throw new Error(`Unsupported or corrupted image format on photo #${i + 1} (${item.photoType}): ${imgErr.message}`);
    }

    const exifOrientation = parseJpegExifOrientation(item.buffer);
    const swapAxes = exifOrientation >= 5 && exifOrientation <= 8;
    const naturalWidth = swapAxes ? imgMeta.height : imgMeta.width;
    const naturalHeight = swapAxes ? imgMeta.width : imgMeta.height;
    const isLandscape = naturalWidth > naturalHeight;

    doc.addPage({
      size: 'A4',
      layout: isLandscape ? 'landscape' : 'portrait',
      margins: { top: 0, bottom: 0, left: 0, right: 0 }
    });

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const padX = 24;
    const contentW = pageW - padX * 2;
    const headerY = 20;
    const headerH = 48;

    // Header Background Band
    doc.save();
    doc.fillColor('#0f172a').roundedRect(padX, headerY, contentW, headerH, 6).fill();

    // Left: Workshop Name & Document Title
    doc.fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text('MVSS AUTOMOBILES', padX + 12, headerY + 9, { width: contentW * 0.48, lineBreak: false });

    doc.fillColor('#94a3b8')
      .font('Helvetica')
      .fontSize(8)
      .text(`Vehicle Photos Report  •  Photo ${i + 1} of ${totalCount} (${item.photoType})`, padX + 12, headerY + 26, {
        width: contentW * 0.52,
        lineBreak: false
      });

    // Right: Job Card No & Vehicle Registration No
    doc.fillColor('#e2e8f0')
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(`Job Card: ${cleanJobCardNo}`, padX + contentW * 0.5, headerY + 9, {
        width: contentW * 0.5 - 12,
        align: 'right',
        lineBreak: false
      });

    doc.fillColor('#34d399')
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .text(`Vehicle Reg: ${cleanVehicleNo}`, padX + contentW * 0.5, headerY + 25, {
        width: contentW * 0.5 - 12,
        align: 'right',
        lineBreak: false
      });
    doc.restore();

    // Available Image Frame (preserves exact aspect ratio, zero cropping)
    const noteOffset = item.notes ? 16 : 0;
    const footerH = 22;
    const frameX = padX;
    const frameY = headerY + headerH + 12;
    const frameW = contentW;
    const frameH = pageH - frameY - footerH - 18 - noteOffset;

    const scale = Math.min(frameW / naturalWidth, frameH / naturalHeight);
    const drawW = Math.max(1, naturalWidth * scale);
    const drawH = Math.max(1, naturalHeight * scale);
    const drawX = frameX + (frameW - drawW) / 2;
    const drawY = frameY + (frameH - drawH) / 2;

    // Subtle background container behind image
    doc.save();
    doc.fillColor('#f8fafc')
      .strokeColor('#cbd5e1')
      .lineWidth(0.75)
      .roundedRect(frameX, frameY, frameW, frameH, 6)
      .fillAndStroke();
    doc.restore();

    // Draw image with zero cropping & EXIF orientation support
    drawOrientedImage(doc, item.buffer, drawX, drawY, drawW, drawH, exifOrientation);

    // Optional photo note above footer
    if (item.notes) {
      doc.fillColor('#334155')
        .font('Helvetica')
        .fontSize(8.5)
        .text(`Note: ${item.notes}`, padX, frameY + frameH + 6, {
          width: contentW,
          align: 'center',
          lineBreak: false
        });
    }

    // Footer bar
    const footerY = pageH - 28;
    doc.save();
    doc.strokeColor('#e2e8f0')
      .lineWidth(0.75)
      .moveTo(padX, footerY - 4)
      .lineTo(pageW - padX, footerY - 4)
      .stroke();

    doc.fillColor('#64748b')
      .font('Helvetica')
      .fontSize(8)
      .text(`Customer: ${cleanCustomerName}  |  Generated: ${generatedStamp}`, padX, footerY, {
        width: contentW * 0.72,
        lineBreak: false
      });

    doc.fillColor('#475569')
      .font('Helvetica-Bold')
      .fontSize(8)
      .text(`Page ${i + 1} of ${totalCount}`, padX + contentW * 0.72, footerY, {
        width: contentW * 0.28,
        align: 'right',
        lineBreak: false
      });
    doc.restore();
  }

  doc.end();
  const buffer = await endPromise;

  return {
    buffer,
    filename,
    pageCount: totalCount,
    mimeType: 'application/pdf'
  };
}

module.exports = {
  buildVehiclePhotoPdfFilename,
  parseJpegExifOrientation,
  generateVehiclePhotosPdf
};

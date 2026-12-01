const fs = require('fs');
const path = require('path');
const axios = require('axios');

/**
 * Infers an image MIME type from a filename, URL, or Content-Type header.
 */
function inferMimeType(filename = '', contentType = '') {
  if (contentType && contentType.startsWith('image/')) {
    return contentType.split(';')[0].trim();
  }
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/**
 * Reads a readable stream completely into a Buffer.
 */
function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', chunk => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', err => reject(err));
  });
}

/**
 * Resolves a Job Card photo's binary buffer, MIME type, and verified public URL
 * from its actual storage location (MongoDB GridFS, local disk fallback, or external HTTPS URL).
 * Throws an explicit descriptive Error if the image is missing or inaccessible.
 */
async function resolveJobCardPhotoMedia({
  photo,
  photoUrl,
  serverBase,
  mongoose,
  downloadPhotoStream,
  photoExists,
  customAxios = axios
}) {
  const rawUrl = String(photoUrl || photo?.url || '').trim();
  const filename = photo?.originalName || photo?.filename || 'vehicle_photo.jpg';

  // 1. Detect GridFS storage (both relative '/api/jobcards/photo/<id>' and absolute 'https://.../api/jobcards/photo/<id>')
  let gridFsId = null;
  if (rawUrl.includes('/api/jobcards/photo/')) {
    gridFsId = rawUrl.split('/api/jobcards/photo/')[1].split('?')[0].trim();
  } else if (photo?.publicId && mongoose?.isValidObjectId?.(photo.publicId)) {
    gridFsId = String(photo.publicId);
  }

  if (gridFsId && mongoose?.isValidObjectId?.(gridFsId)) {
    if (typeof photoExists === 'function') {
      const meta = await photoExists(gridFsId);
      if (!meta) {
        throw new Error(`Photo file '${gridFsId}' is missing from GridFS storage.`);
      }
      const stream = downloadPhotoStream(gridFsId);
      const buffer = await streamToBuffer(stream);
      if (!buffer || buffer.length === 0) {
        throw new Error(`Photo file '${gridFsId}' in GridFS storage is empty.`);
      }
      return {
        buffer,
        mimeType: inferMimeType(meta.filename || filename, meta.contentType),
        filename: meta.filename || filename,
        finalUrl: `${serverBase}/api/jobcards/photo/${gridFsId}`,
        source: 'gridfs'
      };
    } else if (typeof downloadPhotoStream === 'function') {
      const stream = downloadPhotoStream(gridFsId);
      const buffer = await streamToBuffer(stream);
      if (!buffer || buffer.length === 0) {
        throw new Error(`Photo stream for '${gridFsId}' is empty.`);
      }
      return {
        buffer,
        mimeType: inferMimeType(filename, photo?.mimeType),
        filename,
        finalUrl: `${serverBase}/api/jobcards/photo/${gridFsId}`,
        source: 'gridfs'
      };
    }
  }

  // 2. Check legacy local disk uploads (/uploads/<filename> or /api/uploads/<filename>)
  if (rawUrl && !rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
    const cleanRel = rawUrl.replace(/^\/?(api\/)?uploads\//, '');
    const uploadsDir = path.join(__dirname, '../uploads');
    const diskPath = path.join(uploadsDir, cleanRel);
    if (fs.existsSync(diskPath)) {
      const buffer = fs.readFileSync(diskPath);
      if (!buffer || buffer.length === 0) {
        throw new Error(`Disk photo file '${cleanRel}' is empty.`);
      }
      return {
        buffer,
        mimeType: inferMimeType(cleanRel || filename, photo?.mimeType),
        filename: path.basename(cleanRel) || filename,
        finalUrl: `${serverBase}/uploads/${cleanRel}`,
        source: 'disk'
      };
    }
    throw new Error(`Photo file '${rawUrl}' not found in GridFS or disk storage.`);
  }

  // 3. External HTTP/HTTPS URL (e.g. Cloudinary) - verify accessibility before Meta send
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    try {
      const headRes = await customAxios.head(rawUrl, {
        timeout: 8000,
        validateStatus: () => true
      });
      if (headRes.status >= 200 && headRes.status < 400) {
        const ct = headRes.headers?.['content-type'] || '';
        return {
          buffer: null,
          mimeType: inferMimeType(filename, ct),
          filename,
          finalUrl: rawUrl,
          source: 'remote_url'
        };
      }
      // Some CDNs block HEAD but allow GET
      const getRes = await customAxios.get(rawUrl, {
        responseType: 'arraybuffer',
        timeout: 10000,
        validateStatus: () => true
      });
      if (getRes.status >= 200 && getRes.status < 300 && getRes.data && getRes.data.byteLength > 0) {
        const ct = getRes.headers?.['content-type'] || '';
        return {
          buffer: Buffer.from(getRes.data),
          mimeType: inferMimeType(filename, ct),
          filename,
          finalUrl: rawUrl,
          source: 'remote_fetched'
        };
      }
      throw new Error(`Image URL returned HTTP ${getRes.status || headRes.status} and is inaccessible to Meta Cloud API.`);
    } catch (netErr) {
      throw new Error(`Image URL '${rawUrl}' is inaccessible: ${netErr.message}`);
    }
  }

  throw new Error('Photo has no valid storage URL or GridFS identifier.');
}

module.exports = {
  inferMimeType,
  streamToBuffer,
  resolveJobCardPhotoMedia
};

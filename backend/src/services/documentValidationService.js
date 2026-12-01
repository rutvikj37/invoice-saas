import crypto from 'crypto';
import path from 'path';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';

export class UploadValidationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function detectFileSignature(buffer) {
  if (!buffer || buffer.length < 8) return null;
  if (buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return 'pdf';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  return null;
}

export function quickInspectPdf(buffer) {
  const sample = buffer.toString('latin1');
  if (!sample.includes('%%EOF') && !sample.includes('endobj')) {
    throw new UploadValidationError('CORRUPTED_PDF', 'PDF structure appears truncated or corrupted.', 422);
  }
  // Reject password-protected / encrypted PDFs before queuing
  if (/\/Encrypt\b/.test(sample)) {
    throw new UploadValidationError(
      'PASSWORD_PROTECTED_PDF',
      'Password-protected PDFs are not supported. Remove password protection and re-upload.',
      422
    );
  }
  const pageMatches = sample.match(/\/Type\s*\/Page\b(?!s)/g);
  const estimatedPages = pageMatches && pageMatches.length > 0 ? pageMatches.length : 1;
  return { estimatedPages };
}

export function validateUploadedFile(file) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new UploadValidationError('EMPTY_FILE', 'Uploaded file is empty.', 400);
  }
  if (file.buffer.length > env.maxUploadSizeBytes) {
    const maxMb = Math.round(env.maxUploadSizeBytes / (1024 * 1024));
    throw new UploadValidationError('FILE_TOO_LARGE', `File exceeds maximum size limit of ${maxMb} MB.`, 413);
  }

  const detectedKind = detectFileSignature(file.buffer);
  if (!detectedKind) {
    throw new UploadValidationError(
      'INVALID_FILE_SIGNATURE',
      'Unsupported or spoofed file signature. Only genuine PDF, PNG, JPG, and JPEG files are allowed.',
      415
    );
  }

  const ext = path.extname(file.originalname || '').toLowerCase().replace('.', '');
  const allowedExts = { pdf: ['pdf'], png: ['png'], jpeg: ['jpg', 'jpeg'] };
  if (ext && !allowedExts[detectedKind].includes(ext)) {
    throw new UploadValidationError(
      'EXTENSION_MISMATCH',
      `File extension '.${ext}' does not match detected '${detectedKind.toUpperCase()}' content.`,
      415
    );
  }

  const mime = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
  const allowedMimes = {
    pdf: ['application/pdf'],
    png: ['image/png'],
    jpeg: ['image/jpeg', 'image/jpg'],
  };
  if (mime && mime !== 'application/octet-stream' && !allowedMimes[detectedKind].includes(mime)) {
    throw new UploadValidationError(
      'MIME_MISMATCH',
      `Declared MIME type '${mime}' does not match detected '${detectedKind.toUpperCase()}' file.`,
      415
    );
  }

  let estimatedPages = 1;
  if (detectedKind === 'pdf') {
    const pdfInfo = quickInspectPdf(file.buffer);
    estimatedPages = pdfInfo.estimatedPages;
    if (estimatedPages > env.maxPdfPages) {
      throw new UploadValidationError(
        'PAGE_LIMIT_EXCEEDED',
        `Document has ~${estimatedPages} pages, exceeding the limit of ${env.maxPdfPages} pages per file.`,
        422
      );
    }
  }

  const canonicalMime =
    detectedKind === 'pdf' ? 'application/pdf' : detectedKind === 'png' ? 'image/png' : 'image/jpeg';

  return {
    sha256Hash: computeSha256(file.buffer),
    detectedKind,
    canonicalMime,
    fileSize: file.buffer.length,
    estimatedPages,
  };
}

export async function findDuplicateScanByHash(companyId, sha256Hash) {
  const rows = await query(
    `SELECT id, file_name, status, matched_vendor_id, linked_bill_id, created_at
     FROM ai_bill_scans
     WHERE company_id = ? AND sha256_hash = ? AND status NOT IN ('CANCELLED', 'FAILED')
     ORDER BY id DESC LIMIT 1`,
    [companyId, sha256Hash]
  );
  return rows[0] || null;
}

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRIVATE_STORAGE_ROOT = path.resolve(__dirname, '../../private_storage');
fs.mkdirSync(PRIVATE_STORAGE_ROOT, { recursive: true });

let s3Client = null;

export function isS3Configured() {
  return Boolean(env.s3.bucket && env.s3.accessKeyId && env.s3.secretAccessKey);
}

function getS3Client() {
  if (!s3Client) {
    const cfg = {
      region: env.s3.region,
      credentials: {
        accessKeyId: env.s3.accessKeyId,
        secretAccessKey: env.s3.secretAccessKey,
      },
    };
    if (env.s3.endpoint) {
      cfg.endpoint = env.s3.endpoint;
      cfg.forcePathStyle = true;
    }
    s3Client = new S3Client(cfg);
  }
  return s3Client;
}

export async function storePrivateDocument({ companyId, originalName, mimeType, buffer }) {
  const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const key = `companies/${companyId}/purchase-scans/${Date.now()}-${crypto.randomUUID()}-${safeName}`;

  if (isS3Configured()) {
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: env.s3.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        ServerSideEncryption: 'AES256',
      })
    );
    return { storageProvider: 'S3', storageKey: key, localPath: null };
  }

  const absPath = path.join(PRIVATE_STORAGE_ROOT, key);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer, { mode: 0o600 });
  return { storageProvider: 'LOCAL_PRIVATE', storageKey: key, localPath: absPath };
}

export function resolveLocalPrivatePath(storageKey) {
  if (!storageKey) return null;
  const resolved = path.resolve(PRIVATE_STORAGE_ROOT, storageKey);
  if (!resolved.startsWith(PRIVATE_STORAGE_ROOT + path.sep)) {
    throw new Error('Invalid private storage path');
  }
  return resolved;
}

export function signLocalFileAccess({ scanId, companyId, expiresInSec = env.presignExpirySeconds }) {
  const exp = Math.floor(Date.now() / 1000) + expiresInSec;
  const payload = `${scanId}:${companyId}:${exp}`;
  const sig = crypto.createHmac('sha256', env.jwtSecret).update(payload).digest('hex');
  return { exp, sig };
}

export function verifyLocalFileAccess({ scanId, companyId, exp, sig }) {
  const expNum = Number(exp);
  if (!expNum || !sig || expNum < Math.floor(Date.now() / 1000)) return false;
  const payload = `${scanId}:${companyId}:${expNum}`;
  const expected = crypto.createHmac('sha256', env.jwtSecret).update(payload).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(String(sig)), Buffer.from(expected));
  } catch {
    return false;
  }
}

export async function readPrivateDocumentBytes(scan) {
  if (scan.storage_provider === 'S3' && isS3Configured()) {
    const out = await getS3Client().send(
      new GetObjectCommand({ Bucket: env.s3.bucket, Key: scan.storage_key })
    );
    const chunks = [];
    for await (const chunk of out.Body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  const absPath = resolveLocalPrivatePath(scan.storage_key) || scan.file_path;
  if (!absPath || !fs.existsSync(absPath)) {
    throw new Error('Stored document file not found.');
  }
  return fs.readFileSync(absPath);
}

export async function createShortLivedDocumentUrl(scan, expiresInSec = env.presignExpirySeconds) {
  if (!scan?.storage_key) return null;
  if (scan.storage_provider === 'S3' && isS3Configured()) {
    const cmd = new GetObjectCommand({ Bucket: env.s3.bucket, Key: scan.storage_key });
    return getSignedUrl(getS3Client(), cmd, { expiresIn: expiresInSec });
  }
  const { exp, sig } = signLocalFileAccess({
    scanId: scan.id,
    companyId: scan.company_id,
    expiresInSec,
  });
  return `/api/purchases/scans/${scan.id}/file?exp=${exp}&sig=${sig}`;
}

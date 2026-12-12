import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const env = {
  port: Number(process.env.PORT || 5500),
  // Interface to listen on. Use 127.0.0.1 in production behind a reverse proxy.
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5573',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'techx_invoice_ai',
    // Optional unix socket (e.g. /var/run/mysqld/mysqld.sock). When set it is used
    // instead of host/port, which lets caching_sha2_password work without TLS.
    socket: process.env.DB_SOCKET || '',
  },
  jwtSecret: process.env.JWT_SECRET || 'techx_invoice_ai_dev_secret_key_change_me',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  geminiTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 60000),
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o',
  openaiReasoningEffort: process.env.OPENAI_REASONING_EFFORT || 'low',
  aiProvider: String(process.env.AI_PROVIDER || '').trim().toLowerCase(),
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
  // TechX's own billing software (techx_invoice): every paid purchase gets a tax invoice there.
  techxInvoice: {
    url: process.env.TECHX_INVOICE_URL || '',
    secret: process.env.TECHX_INVOICE_SECRET || '',
    sac: process.env.TECHX_INVOICE_SAC || '998314',
  },
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  resendApiKey: process.env.RESEND_API_KEY || '',
  resendFrom: process.env.RESEND_FROM || '',
  smtp: {
    host: process.env.SMTP_HOST || 'smtp.hostinger.com',
    port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE !== undefined
      ? String(process.env.SMTP_SECURE).toLowerCase() === 'true'
      : Number(process.env.SMTP_PORT || 465) === 465,
    user: process.env.SMTP_USER || 'invoices@techxsolutions.io',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || `TechX Invoice AI <${process.env.SMTP_USER || 'invoices@techxsolutions.io'}>`,
    imapHost: process.env.IMAP_HOST || 'imap.hostinger.com',
    imapPort: Number(process.env.IMAP_PORT || 993),
  },
  redisUrl: process.env.REDIS_URL || '',
  maxUploadSizeBytes: Number(process.env.MAX_UPLOAD_SIZE_BYTES || 25 * 1024 * 1024),
  maxPdfPages: Number(process.env.MAX_PDF_PAGES || 25),
  presignExpirySeconds: Number(process.env.PRESIGN_EXPIRY_SECONDS || 300),
  s3: {
    region: process.env.AWS_REGION || 'ap-south-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
    bucket: process.env.S3_BUCKET_NAME || '',
    endpoint: process.env.S3_ENDPOINT_URL || '',
  },
};

// Refuse to boot in production on development defaults: a known JWT secret would let
// anyone forge a login token (and private-document links, which are signed with it).
const DEV_JWT_SECRET = 'techx_invoice_ai_dev_secret_key_change_me';
if (env.nodeEnv === 'production' && (!process.env.JWT_SECRET || env.jwtSecret === DEV_JWT_SECRET || env.jwtSecret.length < 32)) {
  throw new Error('JWT_SECRET must be set to a random value of at least 32 characters in production.');
}
if (env.nodeEnv !== 'production' && env.jwtSecret === DEV_JWT_SECRET) {
  console.warn('[env] Using the development JWT secret. Set JWT_SECRET (and NODE_ENV=production) on any real server.');
}

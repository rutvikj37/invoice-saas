import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireCompany } from '../middleware/auth.js';
import { getStateName, INDIAN_STATES, validateGstin } from '../services/gstEngine.js';
import { logAudit } from '../services/auditService.js';
import { getMailStatus, sendMail, verifySmtpConnection } from '../services/mailService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_DIR = path.resolve(__dirname, '../../uploads/logos');
fs.mkdirSync(LOGO_DIR, { recursive: true });

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

function detectImageSignature(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

const router = Router();

router.get('/logo/:filename', (req, res) => {
  const name = String(req.params.filename || '');
  if (!/^[0-9]+-[0-9]+\.(png|jpg|webp)$/.test(name)) {
    return res.status(400).json({ error: 'Invalid logo filename.' });
  }
  const absPath = path.join(LOGO_DIR, name);
  if (!fs.existsSync(absPath)) {
    return res.status(404).json({ error: 'Logo not found.' });
  }
  const mime = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  fs.createReadStream(absPath).pipe(res);
});

router.get('/states', (_req, res) => {
  res.json({ states: INDIAN_STATES });
});

router.get('/current', requireAuth, async (req, res, next) => {
  try {
    res.json({ company: req.company });
  } catch (err) {
    next(err);
  }
});

router.post('/onboarding', requireAuth, async (req, res, next) => {
  try {
    const {
      legalName,
      businessType = 'Private Limited (Pvt Ltd)',
      gstRegistered = true,
      gstin = '',
      gstRegType = 'REGULAR',
      stateCode = '27',
      address = '',
      pincode = '',
      email = req.user.email,
      phone = req.user.phone || '',
      financialYear = 'FY 2025-26',
      invoicePrefix = 'INV-2025-',
      nextInvoiceSeq = 1001,
      defaultPaymentTerms = 'Net 15 Days',
      defaultGstRate = 18,
      priceMode = 'EXCLUSIVE',
      autoRoundOff = true,
      bankName = '',
      bankAccountNo = '',
      bankIfsc = '',
      upiId = '',
      invoiceTemplate = 'MODERN',
    } = req.body;

    if (!legalName) {
      return res.status(400).json({ error: 'Business legal name is required.' });
    }
    if (gstRegistered && gstin) {
      const v = validateGstin(gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
    }

    const cleanStateCode = String(stateCode || '27').padStart(2, '0');
    const stateName = getStateName(cleanStateCode);

    const company = await withTransaction(async (conn) => {
      if (req.company) {
        await conn.execute(
          `UPDATE companies SET
            legal_name=?, business_type=?, gst_registered=?, gstin=?, gst_reg_type=?,
            state_code=?, state_name=?, address=?, pincode=?, email=?, phone=?,
            financial_year=?, invoice_prefix=?, next_invoice_seq=?, default_payment_terms=?,
            default_gst_rate=?, price_mode=?, auto_round_off=?, bank_name=?, bank_account_no=?,
            bank_ifsc=?, upi_id=?, invoice_template=?, onboarding_completed=1
           WHERE id = ?`,
          [
            legalName, businessType, gstRegistered ? 1 : 0, gstin.toUpperCase(), gstRegType,
            cleanStateCode, stateName, address, pincode, email, phone,
            financialYear, invoicePrefix, Number(nextInvoiceSeq || 1001), defaultPaymentTerms,
            Number(defaultGstRate || 18), priceMode, autoRoundOff ? 1 : 0, bankName, bankAccountNo,
            bankIfsc.toUpperCase(), upiId, invoiceTemplate, req.company.id,
          ]
        );
        const [rows] = await conn.execute(`SELECT * FROM companies WHERE id = ?`, [req.company.id]);
        return rows[0];
      } else {
        const [ins] = await conn.execute(
          `INSERT INTO companies (
            owner_user_id, legal_name, business_type, gst_registered, gstin, gst_reg_type,
            state_code, state_name, address, pincode, email, phone, financial_year,
            invoice_prefix, next_invoice_seq, default_payment_terms, default_gst_rate,
            price_mode, auto_round_off, bank_name, bank_account_no, bank_ifsc, upi_id,
            invoice_template, onboarding_completed
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [
            req.user.id, legalName, businessType, gstRegistered ? 1 : 0, gstin.toUpperCase(), gstRegType,
            cleanStateCode, stateName, address, pincode, email, phone, financialYear,
            invoicePrefix, Number(nextInvoiceSeq || 1001), defaultPaymentTerms, Number(defaultGstRate || 18),
            priceMode, autoRoundOff ? 1 : 0, bankName, bankAccountNo, bankIfsc.toUpperCase(), upiId,
            invoiceTemplate,
          ]
        );
        await conn.execute(
          `INSERT INTO company_users (company_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')`,
          [ins.insertId, req.user.id]
        );
        const [rows] = await conn.execute(`SELECT * FROM companies WHERE id = ?`, [ins.insertId]);
        return rows[0];
      }
    });

    await logAudit({
      companyId: company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'COMPANY',
      entityId: company.id,
      action: 'COMPANY_ONBOARDING_SAVED',
      details: { legalName },
    });

    res.json({ company });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', requireAuth, requireCompany, async (req, res, next) => {
  try {
    const b = req.body;
    if (b.gstin) {
      const v = validateGstin(b.gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
    }
    const stateCode = String(b.state_code || req.company.state_code || '27').padStart(2, '0');
    const stateName = getStateName(stateCode);

    await query(
      `UPDATE companies SET
        legal_name = ?, business_type = ?, gst_registered = ?, gstin = ?, gst_reg_type = ?,
        state_code = ?, state_name = ?, address = ?, pincode = ?, email = ?, phone = ?, logo_url = ?,
        financial_year = ?, invoice_prefix = ?, next_invoice_seq = ?, quotation_prefix = ?, next_quotation_seq = ?,
        number_digits = ?, invoice_due_days = ?, quotation_valid_days = ?, default_place_of_supply = ?,
        default_payment_terms = ?, invoice_terms = ?, quotation_terms = ?,
        default_gst_rate = ?, price_mode = ?, auto_round_off = ?,
        bank_name = ?, bank_branch = ?, bank_account_no = ?, bank_ifsc = ?, bank_account_type = ?, upi_id = ?,
        tagline = ?, whatsapp_enabled = ?, whatsapp_invoice_template = ?, whatsapp_reminder_template = ?,
        invoice_template = ?, show_signature = ?
       WHERE id = ?`,
      [
        b.legal_name ?? req.company.legal_name,
        b.business_type ?? req.company.business_type,
        b.gst_registered !== undefined ? (b.gst_registered ? 1 : 0) : req.company.gst_registered,
        (b.gstin ?? req.company.gstin ?? '').toUpperCase(),
        b.gst_reg_type ?? req.company.gst_reg_type,
        stateCode,
        stateName,
        b.address ?? req.company.address,
        b.pincode ?? req.company.pincode,
        b.email ?? req.company.email,
        b.phone ?? req.company.phone,
        b.logo_url ?? req.company.logo_url ?? null,
        b.financial_year ?? req.company.financial_year,
        b.invoice_prefix ?? req.company.invoice_prefix,
        Math.max(1, Number(b.next_invoice_seq ?? req.company.next_invoice_seq ?? 1)),
        b.quotation_prefix ?? req.company.quotation_prefix ?? 'TX/QT/{FY}/',
        Math.max(1, Number(b.next_quotation_seq ?? req.company.next_quotation_seq ?? 1)),
        Math.min(6, Math.max(1, Number(b.number_digits ?? req.company.number_digits ?? 3))),
        Math.max(0, Number(b.invoice_due_days ?? req.company.invoice_due_days ?? 15)),
        Math.max(1, Number(b.quotation_valid_days ?? req.company.quotation_valid_days ?? 15)),
        b.default_place_of_supply ?? req.company.default_place_of_supply ?? null,
        b.default_payment_terms ?? req.company.default_payment_terms,
        b.invoice_terms ?? req.company.invoice_terms ?? null,
        b.quotation_terms ?? req.company.quotation_terms ?? null,
        Number(b.default_gst_rate ?? req.company.default_gst_rate),
        b.price_mode ?? req.company.price_mode,
        b.auto_round_off !== undefined ? (b.auto_round_off ? 1 : 0) : req.company.auto_round_off,
        b.bank_name ?? req.company.bank_name,
        b.bank_branch ?? req.company.bank_branch ?? null,
        b.bank_account_no ?? req.company.bank_account_no,
        (b.bank_ifsc ?? req.company.bank_ifsc ?? '').toUpperCase(),
        b.bank_account_type ?? req.company.bank_account_type ?? null,
        b.upi_id ?? req.company.upi_id,
        b.tagline ?? req.company.tagline ?? null,
        b.whatsapp_enabled !== undefined ? (b.whatsapp_enabled ? 1 : 0) : (req.company.whatsapp_enabled ?? 1),
        b.whatsapp_invoice_template ?? req.company.whatsapp_invoice_template ?? null,
        b.whatsapp_reminder_template ?? req.company.whatsapp_reminder_template ?? null,
        b.invoice_template ?? req.company.invoice_template,
        b.show_signature !== undefined ? (b.show_signature ? 1 : 0) : req.company.show_signature,
        req.company.id,
      ]
    );

    const rows = await query(`SELECT * FROM companies WHERE id = ?`, [req.company.id]);
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'COMPANY',
      entityId: req.company.id,
      action: 'SETTINGS_UPDATED',
    });
    res.json({ company: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-sequence', requireAuth, requireCompany, async (req, res, next) => {
  try {
    const target = String(req.body.type || 'INVOICE').toUpperCase();
    const isQuote = target === 'QUOTATION';
    const prefix = isQuote ? (req.company.quotation_prefix || 'TX/QT/{FY}/') : (req.company.invoice_prefix || 'TX/{FY}/');
    const digits = Math.min(6, Math.max(1, Number(req.company.number_digits ?? 3)));
    const fyToken = String(req.company.financial_year || '2026-27').replace(/^FY\s*/i, '').trim();
    const resolvedPrefix = prefix.replace(/\{FY\}/gi, fyToken);
    const docTypes = isQuote ? ['QUOTATION'] : ['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT'];

    const existing = await query(
      `SELECT invoice_number FROM sales_invoices WHERE company_id = ? AND financial_year = ? AND doc_type IN (${docTypes.map(() => '?').join(',')})`,
      [req.company.id, req.company.financial_year, ...docTypes]
    );
    const usedNums = new Set(existing.map((r) => r.invoice_number));
    let nextSeq = 1;
    while (usedNums.has(`${resolvedPrefix}${String(nextSeq).padStart(digits, '0')}`)) {
      nextSeq += 1;
    }

    const col = isQuote ? 'next_quotation_seq' : 'next_invoice_seq';
    await query(`UPDATE companies SET ${col} = ? WHERE id = ?`, [nextSeq, req.company.id]);
    const rows = await query(`SELECT * FROM companies WHERE id = ?`, [req.company.id]);

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'COMPANY',
      entityId: req.company.id,
      action: isQuote ? 'QUOTATION_SEQ_RESET' : 'INVOICE_SEQ_RESET',
      details: { nextSeq },
    });

    res.json({
      company: rows[0],
      nextSeq,
      nextNumber: `${resolvedPrefix}${String(nextSeq).padStart(digits, '0')}`,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logo', requireAuth, requireCompany, logoUpload.single('logo'), async (req, res, next) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ error: 'Please select a PNG, JPG, or WEBP logo image (max 2 MB).' });
    }
    const sig = detectImageSignature(req.file.buffer);
    if (!sig) {
      return res.status(415).json({ error: 'Unsupported file. Upload a valid PNG, JPG, or WEBP image.' });
    }

    // Delete old uploaded local logo file if present
    const prevUrl = String(req.company.logo_url || '');
    if (prevUrl.startsWith('/api/company/logo/')) {
      const prevFile = prevUrl.split('/').pop();
      if (prevFile && /^[0-9]+-[0-9]+\.(png|jpg|webp)$/.test(prevFile)) {
        const oldPath = path.join(LOGO_DIR, prevFile);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }
    }

    const fileName = `${req.company.id}-${Date.now()}.${sig.ext}`;
    fs.writeFileSync(path.join(LOGO_DIR, fileName), req.file.buffer, { mode: 0o644 });
    const logoUrl = `/api/company/logo/${fileName}`;

    await query(`UPDATE companies SET logo_url = ? WHERE id = ?`, [logoUrl, req.company.id]);
    const rows = await query(`SELECT * FROM companies WHERE id = ?`, [req.company.id]);

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'COMPANY',
      entityId: req.company.id,
      action: 'COMPANY_LOGO_UPDATED',
    });

    res.json({ company: rows[0], logoUrl });
  } catch (err) {
    next(err);
  }
});

router.delete('/logo', requireAuth, requireCompany, async (req, res, next) => {
  try {
    const prevUrl = String(req.company.logo_url || '');
    if (prevUrl.startsWith('/api/company/logo/')) {
      const prevFile = prevUrl.split('/').pop();
      if (prevFile && /^[0-9]+-[0-9]+\.(png|jpg|webp)$/.test(prevFile)) {
        const oldPath = path.join(LOGO_DIR, prevFile);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }
    }
    await query(`UPDATE companies SET logo_url = NULL WHERE id = ?`, [req.company.id]);
    const rows = await query(`SELECT * FROM companies WHERE id = ?`, [req.company.id]);
    res.json({ company: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.get('/team', requireAuth, requireCompany, async (req, res, next) => {
  try {
    const members = await query(
      `SELECT cu.id, cu.role, cu.status, cu.created_at, u.id AS user_id, u.full_name, u.email, u.phone, u.last_login_at
       FROM company_users cu
       JOIN users u ON u.id = cu.user_id
       WHERE cu.company_id = ?
       ORDER BY cu.id ASC`,
      [req.company.id]
    );
    res.json({ members });
  } catch (err) {
    next(err);
  }
});

router.post('/team/invite', requireAuth, requireCompany, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const fullName = String(req.body.fullName || '').trim() || 'Team Member';
    const role = ['OWNER', 'ADMIN', 'ACCOUNTANT', 'STAFF'].includes(req.body.role) ? req.body.role : 'STAFF';
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required.' });
    }

    await withTransaction(async (conn) => {
      let [users] = await conn.execute(`SELECT id FROM users WHERE email = ? LIMIT 1`, [email]);
      let userId;
      if (!users.length) {
        const [uRes] = await conn.execute(
          `INSERT INTO users (email, full_name, role, is_active) VALUES (?, ?, ?, 1)`,
          [email, fullName, role === 'ACCOUNTANT' ? 'ACCOUNTANT' : 'STAFF']
        );
        userId = uRes.insertId;
      } else {
        userId = users[0].id;
      }
      await conn.execute(
        `INSERT INTO company_users (company_id, user_id, role, status) VALUES (?, ?, ?, 'ACTIVE')
         ON DUPLICATE KEY UPDATE role = VALUES(role), status = 'ACTIVE'`,
        [req.company.id, userId, role]
      );
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'TEAM',
      entityId: email,
      action: 'TEAM_MEMBER_ADDED',
      details: { email, role },
    });

    const members = await query(
      `SELECT cu.id, cu.role, cu.status, cu.created_at, u.id AS user_id, u.full_name, u.email, u.phone, u.last_login_at
       FROM company_users cu JOIN users u ON u.id = cu.user_id WHERE cu.company_id = ?`,
      [req.company.id]
    );
    res.status(201).json({ members });
  } catch (err) {
    next(err);
  }
});

router.patch('/team/:id', requireAuth, requireCompany, async (req, res, next) => {
  try {
    const { role, status } = req.body;
    await query(
      `UPDATE company_users SET role = COALESCE(?, role), status = COALESCE(?, status) WHERE id = ? AND company_id = ?`,
      [role || null, status || null, req.params.id, req.company.id]
    );
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/email-status', requireAuth, requireCompany, (_req, res) => {
  const s = getMailStatus();
  res.json({
    configured: s.configured,
    user: s.user,
    from: s.from,
    secure: s.secure,
  });
});

router.post('/test-email', requireAuth, requireCompany, async (req, res) => {
  try {
    const to = String(req.body.to || req.company.email || req.user.email || '').trim();
    if (!to || !to.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid destination email address.' });
    }
    await verifySmtpConnection();
    const sent = await sendMail({
      to,
      subject: `Outbound Email Test — ${req.company.legal_name}`,
      text: `Email server verified successfully for ${getMailStatus().user}.`,
      html: `<p>Email delivery verified cleanly for <code>${getMailStatus().user}</code>.</p>`,
    });
    res.json({ success: true, sentTo: to, messageId: sent.messageId });
  } catch (err) {
    console.error('[Test Email Error]', err.message);
    res.status(502).json({ error: 'Outbound email server verification failed. Please check mailbox settings.' });
  }
});

export default router;

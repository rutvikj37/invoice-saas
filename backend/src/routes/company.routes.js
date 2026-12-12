import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireCompany, requirePermission } from '../middleware/auth.js';
import { getStateName, INDIAN_STATES, validateGstin } from '../services/gstEngine.js';
import { logAudit } from '../services/auditService.js';
import { NUMBER_SERIES, currentFyLabel, fyStartYear, normalizeFyLabel, rolloverTo } from '../services/financialYearService.js';
import { GST_REG_TYPES, formatDocNumber } from '../services/docTypes.js';
import { getMailStatus, sendMail, verifySmtpConnection } from '../services/mailService.js';
import branchesRoutes from './branches.routes.js';

const TEAM_ROLES = ['ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'STAFF'];

/** Team list with each member's branch access. */
async function teamMembers(companyId) {
  const members = await query(
    `SELECT cu.id, cu.role, cu.status, cu.created_at, cu.all_branches, cu.default_branch_id,
            u.id AS user_id, u.full_name, u.email, u.phone, u.last_login_at
     FROM company_users cu
     JOIN users u ON u.id = cu.user_id
     WHERE cu.company_id = ?
     ORDER BY cu.id ASC`,
    [companyId]
  );
  const links = await query(
    `SELECT cub.company_user_id, cub.branch_id FROM company_user_branches cub
     JOIN company_users cu ON cu.id = cub.company_user_id WHERE cu.company_id = ?`,
    [companyId]
  );
  return members.map((m) => ({
    ...m,
    all_branches: Number(m.all_branches) === 1 || ['OWNER', 'ADMIN'].includes(m.role),
    branch_ids: links.filter((l) => l.company_user_id === m.id).map((l) => l.branch_id),
  }));
}

/**
 * Validates { allBranches, branchIds, defaultBranchId } from the team form.
 * Returns null when the body says nothing about branches.
 */
async function cleanBranchAccess(companyId, body, role) {
  if (body.allBranches === undefined && body.branchIds === undefined && body.defaultBranchId === undefined) return null;
  const branches = await query(`SELECT id, is_active FROM branches WHERE company_id = ?`, [companyId]);
  const known = new Set(branches.map((b) => Number(b.id)));
  const all = role === 'ADMIN' ? true : body.allBranches !== false && body.allBranches !== 0 && body.allBranches !== '0';
  const ids = all ? [] : [...new Set((Array.isArray(body.branchIds) ? body.branchIds : []).map(Number))];
  if (ids.some((id) => !known.has(id))) throw Object.assign(new Error('One of the selected branches does not belong to this company.'), { status: 400 });
  if (!all && !ids.length) throw Object.assign(new Error('Pick at least one branch, or give access to all branches.'), { status: 400 });
  let def = body.defaultBranchId ? Number(body.defaultBranchId) : null;
  if (def && !known.has(def)) def = null;
  if (def && !all && !ids.includes(def)) def = ids[0];
  if (!def && !all) def = ids[0];
  return { all, ids, def };
}

async function saveBranchAccess(conn, memberId, access) {
  if (!access) return;
  await conn.execute(`UPDATE company_users SET all_branches = ?, default_branch_id = ? WHERE id = ?`, [access.all ? 1 : 0, access.def, memberId]);
  await conn.execute(`DELETE FROM company_user_branches WHERE company_user_id = ?`, [memberId]);
  for (const id of access.ids) {
    await conn.execute(`INSERT INTO company_user_branches (company_user_id, branch_id) VALUES (?, ?)`, [memberId, id]);
  }
}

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
router.use('/branches', branchesRoutes);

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
      gstRegistered: gstRegisteredRaw = true,
      gstin = '',
      gstRegType: gstRegTypeRaw = 'REGULAR',
      stateCode = '27',
      address = '',
      pincode = '',
      email = req.user.email,
      phone = req.user.phone || '',
      financialYear = currentFyLabel(),
      invoicePrefix = 'INV/{FY}/',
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

    // Keep the two GST fields consistent: "not registered" and registration type UNREGISTERED mean the same.
    let gstRegType = GST_REG_TYPES.includes(gstRegTypeRaw) ? gstRegTypeRaw : 'REGULAR';
    const gstRegistered = Boolean(gstRegisteredRaw) && gstRegType !== 'UNREGISTERED';
    if (!gstRegistered) gstRegType = 'UNREGISTERED';
    const storedGstin = gstRegistered ? String(gstin || '').toUpperCase() : '';
    const cleanLegalName = String(legalName || '').trim();
    if (!cleanLegalName) {
      return res.status(400).json({ error: 'Business legal name is required.' });
    }
    if (gstRegistered && gstin) {
      const v = validateGstin(gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
    }

    const cleanStateCode = String(stateCode || '27').padStart(2, '0');
    const stateName = getStateName(cleanStateCode);

    const company = await withTransaction(async (conn) => {
      if (req.company && !req.body.createNew) {
        await conn.execute(
          `UPDATE companies SET
            legal_name=?, business_type=?, gst_registered=?, gstin=?, gst_reg_type=?,
            state_code=?, state_name=?, address=?, pincode=?, email=?, phone=?,
            financial_year=?, invoice_prefix=?, next_invoice_seq=?, default_payment_terms=?,
            default_gst_rate=?, price_mode=?, auto_round_off=?, bank_name=?, bank_account_no=?,
            bank_ifsc=?, upi_id=?, invoice_template=?, onboarding_completed=1
           WHERE id = ?`,
          [
            cleanLegalName, businessType, gstRegistered ? 1 : 0, storedGstin, gstRegType,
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
            req.user.id, cleanLegalName, businessType, gstRegistered ? 1 : 0, storedGstin, gstRegType,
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

const SETTINGS_FIELDS = {
  // Profile & addresses
  legal_name: 'str', business_type: 'str', gst_registered: 'bool', gstin: 'gstin', gst_reg_type: 'gstRegType',
  address: 'text', address_line2: 'str', city: 'str', pincode: 'str', email: 'str', phone: 'str', website: 'str',
  shipping_same_as_billing: 'bool', shipping_address: 'text', shipping_city: 'str', shipping_state_code: 'state', shipping_pincode: 'str',
  logo_url: 'str', tagline: 'str',
  // Numbering & terms
  financial_year: 'fy', auto_fy_rollover: 'bool', number_digits: 'digits',
  pr_prefix: 'str', next_pr_seq: 'seq', adj_prefix: 'str', next_adj_seq: 'seq',
  invoice_prefix: 'str', next_invoice_seq: 'seq', quotation_prefix: 'str', next_quotation_seq: 'seq',
  bos_prefix: 'str', next_bos_seq: 'seq', receipt_prefix: 'str', next_receipt_seq: 'seq',
  proforma_prefix: 'str', next_proforma_seq: 'seq', challan_prefix: 'str', next_challan_seq: 'seq', so_prefix: 'str', next_so_seq: 'seq',
  credit_note_prefix: 'str', next_credit_note_seq: 'seq', debit_note_prefix: 'str', next_debit_note_seq: 'seq',
  po_prefix: 'str', next_po_seq: 'seq', purchase_prefix: 'str', next_purchase_seq: 'seq',
  invoice_due_days: 'int0', quotation_valid_days: 'int1', default_place_of_supply: 'str',
  default_payment_terms: 'str', purchase_payment_terms: 'str', purchase_due_days: 'int0',
  invoice_terms: 'text', quotation_terms: 'text',
  default_gst_rate: 'num', price_mode: 'priceMode', auto_round_off: 'bool',
  // Bank
  bank_name: 'str', bank_branch: 'str', bank_account_no: 'str', bank_ifsc: 'upper', bank_account_type: 'str', upi_id: 'str', payment_link_url: 'str',
  // WhatsApp & email
  whatsapp_enabled: 'bool', whatsapp_invoice_template: 'text', whatsapp_reminder_template: 'text',
  email_subject_template: 'str', email_body_template: 'text', email_attach_pdf: 'bool',
  // Currency & format
  currency_code: 'upper', show_currency_symbol: 'bool', show_currency_code: 'bool', multi_currency_enabled: 'bool',
  decimal_places: 'decimals', number_system: 'numberSystem', date_format: 'dateFormat', document_language: 'lang', timezone: 'str', ai_voice_language: 'voiceLang',
  // Design, signature & editor
  invoice_template: 'template', show_signature: 'bool', signature_image: 'signature', signatory_name: 'str',
  pdf_settings_json: 'json', invoice_field_settings_json: 'json',
};

const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD MMM YYYY', 'MMM DD, YYYY'];

function sanitizeSetting(kind, value) {
  if (value === undefined) return undefined;
  switch (kind) {
    case 'bool': return value ? 1 : 0;
    case 'fy': {
      const fy = normalizeFyLabel(value);
      if (!fy) throw Object.assign(new Error('Financial year must look like FY 2026-27.'), { status: 400 });
      return fy;
    }
    case 'int0': return Math.max(0, Math.round(Number(value) || 0));
    case 'int1': return Math.max(1, Math.round(Number(value) || 1));
    case 'seq': return Math.max(1, Math.round(Number(value) || 1));
    case 'digits': return Math.min(6, Math.max(1, Math.round(Number(value) || 3)));
    case 'decimals': return Math.min(4, Math.max(0, Math.round(Number(value) || 0)));
    case 'num': return Number(value) || 0;
    case 'upper': return value === null ? null : String(value).trim().toUpperCase();
    case 'gstin': return String(value || '').trim().toUpperCase();
    case 'state': return value ? String(value).padStart(2, '0') : null;
    case 'gstRegType': return GST_REG_TYPES.includes(value) ? value : 'REGULAR';
    case 'priceMode': return value === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE';
    case 'template': return ['MODERN', 'CLASSIC', 'COMPACT', 'ROYAL_INDIGO', 'EMERALD_GST', 'MINIMAL_SLATE'].includes(value) ? value : 'MODERN';
    case 'numberSystem': return value === 'INTERNATIONAL' ? 'INTERNATIONAL' : 'INDIAN';
    case 'dateFormat': return DATE_FORMATS.includes(value) ? value : 'DD/MM/YYYY';
    case 'lang': return ['en', 'hi', 'gu', 'mr'].includes(value) ? value : 'en';
    case 'voiceLang': return ['auto', 'en', 'hi', 'gu', 'mr'].includes(value) ? value : 'auto';
    case 'signature': {
      if (!value) return null;
      const v = String(value);
      if (!/^data:image\/(png|jpeg|webp);base64,/.test(v)) throw Object.assign(new Error('Signature must be a PNG, JPG or WEBP image.'), { status: 400 });
      if (v.length > 700000) throw Object.assign(new Error('Signature image is too large (max ~500 KB).'), { status: 400 });
      return v;
    }
    case 'json': return value === null ? null : JSON.stringify(typeof value === 'string' ? JSON.parse(value) : value);
    case 'text': return value === null ? null : String(value);
    default: return value === null ? null : String(value).trim();
  }
}

router.put('/settings', requireAuth, requireCompany, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const b = { ...(req.body || {}) };
    // gst_registered and gst_reg_type always move together; an unregistered business has no GSTIN.
    if (b.gst_reg_type !== undefined) b.gst_registered = b.gst_reg_type !== 'UNREGISTERED';
    else if (b.gst_registered !== undefined) b.gst_reg_type = b.gst_registered ? (req.company.gst_reg_type === 'COMPOSITION' ? 'COMPOSITION' : 'REGULAR') : 'UNREGISTERED';
    if (b.gst_reg_type === 'UNREGISTERED') b.gstin = '';
    if (b.gstin) {
      const v = validateGstin(b.gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
    }

    const sets = [];
    const params = [];
    for (const [col, kind] of Object.entries(SETTINGS_FIELDS)) {
      const val = sanitizeSetting(kind, b[col]);
      if (val === undefined) continue;
      sets.push(`${col} = ?`);
      params.push(val);
    }
    if (b.state_code !== undefined) {
      const stateCode = String(b.state_code || req.company.state_code || '27').padStart(2, '0');
      sets.push('state_code = ?', 'state_name = ?');
      params.push(stateCode, getStateName(stateCode));
    }
    if (!sets.length) return res.json({ company: req.company });

    await query(`UPDATE companies SET ${sets.join(', ')} WHERE id = ?`, [...params, req.company.id]);

    const rows = await query(`SELECT * FROM companies WHERE id = ?`, [req.company.id]);
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'COMPANY',
      entityId: req.company.id,
      action: 'SETTINGS_UPDATED',
      details: { fields: Object.keys(b).filter((k) => SETTINGS_FIELDS[k] || k === 'state_code') },
    });
    res.json({ company: { ...rows[0], company_role: req.company.company_role, effective_role: req.company.effective_role, permissions: req.company.permissions } });
  } catch (err) {
    next(err);
  }
});

router.get('/list', requireAuth, async (req, res) => {
  res.json({
    companies: (req.companies || []).map((c) => ({
      id: c.id,
      legal_name: c.legal_name,
      gstin: c.gstin,
      state_name: c.state_name,
      logo_url: c.logo_url,
      role: Number(c.owner_user_id) === Number(req.user.id) ? 'OWNER' : c.company_role || 'STAFF',
    })),
    activeCompanyId: req.company?.id || null,
  });
});

/** Financial-year status: current FY, today's FY, what a rollover would do, and past rollovers. */
router.get('/financial-year', requireAuth, requireCompany, async (req, res, next) => {
  try {
    const c = req.company;
    const todayFy = currentFyLabel();
    const nextFy = normalizeFyLabel(String((fyStartYear(c.financial_year) || fyStartYear(todayFy)) + 1));
    const series = NUMBER_SERIES.filter(([p]) => p in c).map(([prefixCol, seqCol, def, label]) => {
      const prefix = c[prefixCol] || def;
      const resets = /\{FY\}/i.test(prefix);
      return {
        series: label,
        prefix,
        resetsEachYear: resets,
        nextNumber: formatDocNumber(prefix, c[seqCol] || 1, c.financial_year, c.number_digits ?? 3),
        afterRollover: formatDocNumber(prefix, resets ? 1 : c[seqCol] || 1, nextFy, c.number_digits ?? 3),
      };
    });
    const history = await query(
      `SELECT r.id, r.from_fy, r.to_fy, r.trigger_type, r.created_at, u.full_name AS by_name
       FROM fy_rollovers r LEFT JOIN users u ON u.id = r.created_by
       WHERE r.company_id = ? ORDER BY r.id DESC LIMIT 10`,
      [c.id]
    );
    res.json({
      financialYear: c.financial_year,
      todayFinancialYear: todayFy,
      nextFinancialYear: nextFy,
      behind: (fyStartYear(c.financial_year) || 0) < fyStartYear(todayFy),
      autoRollover: Number(c.auto_fy_rollover ?? 1) === 1,
      series,
      history,
    });
  } catch (err) {
    next(err);
  }
});

/** Start a new financial year now (moves the company FY and restarts {FY} series). */
router.post('/financial-year/rollover', requireAuth, requireCompany, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const toFy = normalizeFyLabel(req.body?.toFy || String((fyStartYear(req.company.financial_year) || 0) + 1));
    if (!toFy) return res.status(400).json({ error: 'Choose the financial year to start, e.g. FY 2027-28.' });
    if (fyStartYear(toFy) > fyStartYear(currentFyLabel()) + 1) {
      return res.status(400).json({ error: `${toFy} is too far ahead. You can start at most next year's FY.` });
    }
    const result = await rolloverTo(req.company.id, toFy, { userId: req.user.id, actorName: req.user.full_name });
    const rows = await query(`SELECT * FROM companies WHERE id = ?`, [req.company.id]);
    res.json({ ...result, company: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-sequence', requireAuth, requireCompany, requirePermission('settings.manage'), async (req, res, next) => {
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

router.post('/logo', requireAuth, requireCompany, requirePermission('settings.manage'), logoUpload.single('logo'), async (req, res, next) => {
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

router.delete('/logo', requireAuth, requireCompany, requirePermission('settings.manage'), async (req, res, next) => {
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
    res.json({ members: await teamMembers(req.company.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/team/invite', requireAuth, requireCompany, requirePermission('team.manage'), async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const fullName = String(req.body.fullName || '').trim() || 'Team Member';
    const role = TEAM_ROLES.includes(req.body.role) ? req.body.role : 'STAFF';
    if (role === 'ADMIN' && req.companyRole !== 'OWNER') {
      return res.status(403).json({ error: 'Only the workspace owner can add admins.' });
    }
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required.' });
    }
    let access;
    try {
      access = await cleanBranchAccess(req.company.id, req.body, role);
    } catch (e) {
      return res.status(e.status || 400).json({ error: e.message });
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
      const [cu] = await conn.execute(`SELECT id FROM company_users WHERE company_id = ? AND user_id = ?`, [req.company.id, userId]);
      await saveBranchAccess(conn, cu[0].id, access);
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'TEAM',
      entityId: email,
      action: 'TEAM_MEMBER_ADDED',
      details: { email, role, branches: access ? (access.all ? 'ALL' : access.ids) : 'ALL' },
    });

    res.status(201).json({ members: await teamMembers(req.company.id) });
  } catch (err) {
    next(err);
  }
});

router.patch('/team/:id', requireAuth, requireCompany, requirePermission('team.manage'), async (req, res, next) => {
  try {
    const { role, status } = req.body;
    if (role && !TEAM_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Role must be ADMIN, BRANCH_MANAGER, ACCOUNTANT or STAFF.' });
    }
    if (status && !['ACTIVE', 'DISABLED'].includes(status)) {
      return res.status(400).json({ error: 'Status must be ACTIVE or DISABLED.' });
    }
    if (role === 'ADMIN' && req.companyRole !== 'OWNER') {
      return res.status(403).json({ error: 'Only the workspace owner can promote members to admin.' });
    }
    const target = await query(`SELECT cu.*, c.owner_user_id FROM company_users cu JOIN companies c ON c.id = cu.company_id WHERE cu.id = ? AND cu.company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
    if (!target.length) return res.status(404).json({ error: 'Team member not found.' });
    if (Number(target[0].user_id) === Number(target[0].owner_user_id)) {
      return res.status(400).json({ error: "The owner's access cannot be changed." });
    }
    if (target[0].role === 'ADMIN' && role && role !== 'ADMIN' && req.companyRole !== 'OWNER') {
      return res.status(403).json({ error: 'Only the workspace owner can change an admin.' });
    }
    let access;
    try {
      access = await cleanBranchAccess(req.company.id, req.body, role || target[0].role);
    } catch (e) {
      return res.status(e.status || 400).json({ error: e.message });
    }
    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE company_users SET role = COALESCE(?, role), status = COALESCE(?, status) WHERE id = ? AND company_id = ?`,
        [role || null, status || null, req.params.id, req.company.id]
      );
      await saveBranchAccess(conn, target[0].id, access || ((role || target[0].role) === 'ADMIN' ? { all: true, ids: [], def: target[0].default_branch_id } : null));
    });
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'TEAM',
      entityId: String(req.params.id),
      action: 'TEAM_MEMBER_UPDATED',
      details: { role, status, branches: access ? (access.all ? 'ALL' : access.ids) : undefined },
    });
    res.json({ success: true, members: await teamMembers(req.company.id) });
  } catch (err) {
    next(err);
  }
});

router.get('/email-status', requireAuth, requireCompany, (_req, res) => {
  const s = getMailStatus();
  res.json({
    provider: s.provider,
    configured: s.configured,
    user: s.user,
    from: s.from,
    secure: s.secure,
  });
});

router.post('/test-email', requireAuth, requireCompany, requirePermission('settings.manage'), async (req, res) => {
  try {
    const to = String(req.body.to || req.company.email || req.user.email || '').trim();
    if (!to || !to.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid destination email address.' });
    }
    await verifySmtpConnection();
    const sent = await sendMail({
      to,
      fromName: req.company.legal_name,
      replyTo: req.company.email || getMailStatus().user,
      subject: `Outbound Email Test — ${req.company.legal_name}`,
      text: `Email server verified successfully for ${getMailStatus().user}.`,
      html: `<p>Email delivery verified cleanly for <code>${getMailStatus().user}</code>.</p>`,
    });
    res.json({ success: true, sentTo: to, messageId: sent.messageId });
  } catch (err) {
    console.error('[Test Email Error]', err.message);
    res.status(502).json({ error: err.message || 'Outbound email server verification failed. Please check mailbox settings.' });
  }
});

export default router;

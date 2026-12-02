import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { pool, query, withTransaction } from './pool.js';
import { ensureOcrSchema } from './migrate.js';
import { ensureV2Schema } from './migrateV2.js';
import { calculateInvoiceTotals, getStateName, round2 } from '../services/gstEngine.js';
import { formatDocNumber } from '../services/docTypes.js';
import { insertSalesDocument, prepareSalesDocument } from '../services/salesDocumentService.js';
import { insertPurchaseBill } from '../services/purchaseBillService.js';

function daysOffset(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Seeds a demo TechX Solutions Pvt Ltd tenant (user, active subscription,
 * parties, items, GST invoices, quotations, proforma, sales receipt, purchase
 * bill, purchase order, expenses, and recurring schedule). Idempotent.
 */
export async function seedDemoTechx({ force = process.argv.includes('--force') } = {}) {
  await ensureOcrSchema();
  await ensureV2Schema();

  const demoEmail = String(process.env.DEMO_USER_EMAIL || 'demo@techxsolutions.io').trim().toLowerCase();
  const demoPassword = String(process.env.DEMO_USER_PASSWORD || 'Techx@1234');
  const demoCompanyName = String(process.env.DEMO_COMPANY_NAME || 'TechX Solutions Pvt Ltd').trim();
  const passwordHash = await bcrypt.hash(demoPassword, 10);

  const summary = await withTransaction(async (conn) => {
    // 1. User
    const [existingUsers] = await conn.execute(`SELECT * FROM users WHERE email = ? LIMIT 1`, [demoEmail]);
    let userId;
    if (existingUsers.length) {
      userId = existingUsers[0].id;
      if (force) {
        await conn.execute(`UPDATE users SET password_hash = ?, is_active = 1 WHERE id = ?`, [passwordHash, userId]);
      }
    } else {
      const [uIns] = await conn.execute(
        `INSERT INTO users (email, full_name, phone, role, password_hash, is_active)
         VALUES (?, 'TechX Demo Owner', '+91 98765 43210', 'OWNER', ?, 1)`,
        [demoEmail, passwordHash]
      );
      userId = uIns.insertId;
    }

    // 2. Active Subscription (ensures all paid features & AI credits work)
    const [existingSubs] = await conn.execute(
      `SELECT id FROM subscriptions WHERE user_id = ? AND status = 'ACTIVE' AND expires_at > NOW() LIMIT 1`,
      [userId]
    );
    if (!existingSubs.length) {
      await conn.execute(
        `INSERT INTO subscriptions (user_id, plan_code, plan_name, amount_inr, status, ai_credits_total, ai_credits_used, starts_at, expires_at)
         VALUES (?, 'ENTERPRISE_ANNUAL', 'TechX Annual Pro (Demo)', 999.00, 'ACTIVE', 100, 3, NOW(), DATE_ADD(NOW(), INTERVAL 365 DAY))`,
        [userId]
      );
    }

    // 3. Company
    const [existingCompanies] = await conn.execute(
      `SELECT * FROM companies WHERE owner_user_id = ? ORDER BY id ASC LIMIT 1`,
      [userId]
    );
    let company;
    if (existingCompanies.length) {
      company = existingCompanies[0];
    } else {
      const [cIns] = await conn.execute(
        `INSERT INTO companies (
          owner_user_id, legal_name, business_type, gst_registered, gstin, gst_reg_type,
          state_code, state_name, address, address_line2, city, pincode, email, phone, website,
          financial_year, invoice_prefix, next_invoice_seq, quotation_prefix, next_quotation_seq,
          purchase_prefix, next_purchase_seq, number_digits,
          default_place_of_supply, default_payment_terms, default_gst_rate, price_mode, auto_round_off,
          bank_name, bank_branch, bank_account_no, bank_ifsc, bank_account_type, upi_id,
          tagline, signatory_name, show_signature, onboarding_completed
        ) VALUES (
          ?, ?, 'Private Limited (Pvt Ltd)', 1, '27AABCT1234F1Z5', 'REGULAR',
          '27', 'Maharashtra', '402 TechX Tower, Baner Road', 'Near High Street', 'Pune', '411045',
          'invoices@techxsolutions.io', '+91 98765 43210', 'https://app.techxsolutions.io',
          'FY 2026-27', 'INV/26-27/', 1, 'QTN/26-27/', 1,
          'PUR/26-27/', 1, 3,
          '27-Maharashtra', 'Net 15 Days', 18.00, 'EXCLUSIVE', 1,
          'HDFC Bank', 'Baner Pune', '50200019283746', 'HDFC0001234', 'Current Account', 'techxsolutions@hdfcbank',
          'Smart GST Billing & AI Accounting', 'Rutvik J', 1, 1
        )`,
        [userId, demoCompanyName]
      );
      const [cRows] = await conn.execute(`SELECT * FROM companies WHERE id = ?`, [cIns.insertId]);
      company = cRows[0];
    }

    await conn.execute(
      `INSERT IGNORE INTO company_users (company_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')`,
      [company.id, userId]
    );

    const [existingInv] = await conn.execute(
      `SELECT COUNT(*) AS cnt FROM sales_invoices WHERE company_id = ?`,
      [company.id]
    );
    if (!force && Number(existingInv[0].cnt) > 0) {
      return {
        alreadySeeded: true,
        email: demoEmail,
        password: demoPassword,
        companyId: company.id,
        companyName: company.legal_name,
      };
    }

    // 4. Parties
    const partyDefs = [
      ['CUSTOMER', 'Acme Digital Systems Pvt Ltd', '27AAACA5678B1Z2', '27', 'Maharashtra', 'accounts@acmedigital.in', '+91 98220 11223', 'Plot 14, MIDC Andheri East, Mumbai'],
      ['CUSTOMER', 'Horizon Retail Mart', '29AABCH9012C1Z8', '29', 'Karnataka', 'billing@horizonmart.in', '+91 99001 44556', '88 MG Road, Indiranagar, Bengaluru'],
      ['VENDOR', 'Bharat Cloud Hosting LLP', '27AABCB3456D1Z4', '27', 'Maharashtra', 'finance@bharatcloud.in', '+91 97654 32109', 'Cyber Park Tower B, Hinjewadi, Pune'],
      ['BOTH', 'Nirmaan Office Supplies', '24AABCN7890E1Z1', '24', 'Gujarat', 'orders@nirmaansupplies.in', '+91 98980 77889', 'CG Road, Navrangpura, Ahmedabad'],
    ];
    const partyIds = [];
    for (const p of partyDefs) {
      const [pIns] = await conn.execute(
        `INSERT INTO parties (company_id, type, name, gstin, state_code, state_name, email, phone, billing_address, shipping_address)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [company.id, ...p, p[7]]
      );
      partyIds.push(pIns.insertId);
    }
    const [acmeId, horizonId, bharatCloudId, nirmaanId] = partyIds;

    // 5. Items
    const itemDefs = [
      ['SERVICE', 'Cloud ERP Annual License', 'TX-ERP-01', '998314', 'Nos', 25000, 0, 18, 0, 0, 'Annual multi-user SaaS license'],
      ['SERVICE', 'GST Billing Implementation & Setup', 'TX-IMP-02', '998313', 'Job', 12000, 0, 18, 0, 0, 'Onboarding, migration and training'],
      ['GOODS', 'Thermal Barcode Printer X200', 'TX-HW-200', '844332', 'Pcs', 8500, 6200, 18, 25, 5, 'High-speed USB + LAN receipt/label printer'],
      ['GOODS', 'POS Thermal Paper Roll (50 Pack)', 'TX-SUP-50', '480255', 'Box', 1800, 1250, 12, 40, 10, '80mm x 80mm thermal rolls'],
      ['SERVICE', 'Dedicated Support Retainer', 'TX-SUP-01', '998319', 'Month', 7500, 0, 18, 0, 0, 'Priority SLA & monthly reconciliation'],
    ];
    const itemIds = [];
    for (const it of itemDefs) {
      const [iIns] = await conn.execute(
        `INSERT INTO items (company_id, item_type, name, sku, hsn_sac, unit, sale_price, purchase_price, gst_rate, stock_qty, low_stock_alert, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [company.id, ...it]
      );
      itemIds.push(iIns.insertId);
    }
    const [erpId, setupId, printerId, paperId, retainerId] = itemIds;

    return {
      alreadySeeded: false,
      userId,
      company,
      demoEmail,
      demoPassword,
      parties: { acmeId, horizonId, bharatCloudId, nirmaanId },
      items: { erpId, setupId, printerId, paperId, retainerId },
    };
  });

  if (summary.alreadySeeded) {
    return summary;
  }

  // Note: prepareSalesDocument uses pool.query(), so run sales docs right after initial transaction commits,
  // then insert documents & related records cleanly inside a transaction.
  const { userId, company, parties, items } = summary;
  const { acmeId, horizonId, bharatCloudId, nirmaanId } = parties;
  const { erpId, setupId, printerId, paperId, retainerId } = items;

  const docsSpec = [
    {
      docType: 'TAX_INVOICE',
      partyId: acmeId,
      invoiceDate: daysOffset(-18),
      dueDate: daysOffset(-3),
      status: 'FINALIZED',
      notes: 'Thank you for choosing TechX Solutions Pvt Ltd.',
      items: [
        { itemId: erpId, itemName: 'Cloud ERP Annual License', hsnSac: '998314', qty: 1, unit: 'Nos', rate: 25000, gstRate: 18 },
        { itemId: setupId, itemName: 'GST Billing Implementation & Setup', hsnSac: '998313', qty: 1, unit: 'Job', rate: 12000, gstRate: 18 },
      ],
      payment: 'FULL',
    },
    {
      docType: 'TAX_INVOICE',
      partyId: horizonId,
      placeOfSupplyCode: '29',
      invoiceDate: daysOffset(-9),
      dueDate: daysOffset(6),
      status: 'FINALIZED',
      notes: 'Inter-state IGST supply to Bengaluru branch.',
      items: [
        { itemId: printerId, itemName: 'Thermal Barcode Printer X200', hsnSac: '844332', qty: 3, unit: 'Pcs', rate: 8500, gstRate: 18 },
        { itemId: paperId, itemName: 'POS Thermal Paper Roll (50 Pack)', hsnSac: '480255', qty: 5, unit: 'Box', rate: 1800, gstRate: 12 },
      ],
      payment: 'PARTIAL',
    },
    {
      docType: 'TAX_INVOICE',
      partyId: acmeId,
      invoiceDate: daysOffset(-2),
      dueDate: daysOffset(13),
      status: 'FINALIZED',
      notes: 'Monthly support retainer invoice.',
      items: [
        { itemId: retainerId, itemName: 'Dedicated Support Retainer', hsnSac: '998319', qty: 2, unit: 'Month', rate: 7500, gstRate: 18 },
      ],
      payment: 'NONE',
    },
    {
      docType: 'QUOTATION',
      partyId: horizonId,
      placeOfSupplyCode: '29',
      invoiceDate: daysOffset(-4),
      dueDate: daysOffset(11),
      status: 'FINALIZED',
      notes: 'Valid for 15 days. Includes 1-year hardware warranty.',
      items: [
        { itemId: erpId, itemName: 'Cloud ERP Annual License', hsnSac: '998314', qty: 2, unit: 'Nos', rate: 25000, gstRate: 18 },
        { itemId: printerId, itemName: 'Thermal Barcode Printer X200', hsnSac: '844332', qty: 4, unit: 'Pcs', rate: 8500, gstRate: 18 },
      ],
    },
    {
      docType: 'PROFORMA',
      partyId: nirmaanId,
      placeOfSupplyCode: '24',
      invoiceDate: daysOffset(-1),
      dueDate: daysOffset(14),
      status: 'FINALIZED',
      notes: 'Proforma invoice for advance confirmation.',
      items: [
        { itemId: setupId, itemName: 'GST Billing Implementation & Setup', hsnSac: '998313', qty: 1, unit: 'Job', rate: 12000, gstRate: 18 },
      ],
    },
    {
      docType: 'SALES_RECEIPT',
      partyId: acmeId,
      invoiceDate: daysOffset(0),
      receiptPaymentMode: 'UPI',
      status: 'FINALIZED',
      notes: 'Instant POS receipt paid via UPI.',
      items: [
        { itemId: paperId, itemName: 'POS Thermal Paper Roll (50 Pack)', hsnSac: '480255', qty: 2, unit: 'Box', rate: 1800, gstRate: 12 },
      ],
    },
  ];

  const createdInvoices = [];
  for (const spec of docsSpec) {
    const prep = await prepareSalesDocument(company, spec, { requireNumber: false });
    if (!prep.ok) throw new Error(`Demo invoice prep failed: ${prep.error}`);
    const created = await withTransaction(async (conn) => {
      const res = await insertSalesDocument(conn, company, prep, userId);
      if (spec.payment === 'FULL') {
        await conn.execute(
          `INSERT INTO payments (company_id, direction, party_id, sales_invoice_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
           VALUES (?, 'INCOMING', ?, ?, ?, ?, 'NEFT_RTGS', 'HDFCN20260401991', 'Full settlement received', ?)`,
          [company.id, prep.partyId, res.invoiceId, daysOffset(-10), prep.calc.grandTotal, userId]
        );
        await conn.execute(
          `UPDATE sales_invoices SET paid_amount = ?, balance_due = 0, payment_status = 'PAID' WHERE id = ?`,
          [prep.calc.grandTotal, res.invoiceId]
        );
      } else if (spec.payment === 'PARTIAL') {
        const half = round2(prep.calc.grandTotal / 2);
        const bal = round2(prep.calc.grandTotal - half);
        await conn.execute(
          `INSERT INTO payments (company_id, direction, party_id, sales_invoice_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
           VALUES (?, 'INCOMING', ?, ?, ?, ?, 'UPI', 'UPI618273645', '50% advance payment', ?)`,
          [company.id, prep.partyId, res.invoiceId, daysOffset(-5), half, userId]
        );
        await conn.execute(
          `UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = 'PARTIAL' WHERE id = ?`,
          [half, bal, res.invoiceId]
        );
      }
      return res;
    });
    createdInvoices.push(created.invoiceNumber);
  }

  // Purchase Bill + Outgoing Payment + Purchase Order + Expenses + Recurring + Notification
  await withTransaction(async (conn) => {
    const billCalc = calculateInvoiceTotals({
      companyStateCode: '27',
      placeOfSupplyCode: '27',
      priceMode: 'EXCLUSIVE',
      autoRoundOff: true,
      items: [
        { itemId: printerId, itemName: 'Thermal Barcode Printer X200', hsnSac: '844332', qty: 5, unit: 'Pcs', rate: 6200, gstRate: 18 },
      ],
    });
    const bill = await insertPurchaseBill(conn, company, {
      vendorId: bharatCloudId,
      vendorInvoiceNo: 'BC-8842',
      billDate: daysOffset(-12),
      dueDate: daysOffset(18),
      posCode: '27',
      posName: 'Maharashtra',
      calc: billCalc,
      notes: 'Hardware restock batch #1',
      userId,
    });
    await conn.execute(
      `INSERT INTO payments (company_id, direction, party_id, purchase_bill_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
       VALUES (?, 'OUTGOING', ?, ?, ?, ?, 'BANK_TRANSFER', 'UTR99228811', 'Vendor bill paid', ?)`,
      [company.id, bharatCloudId, bill.billId, daysOffset(-6), billCalc.grandTotal, userId]
    );
    await conn.execute(
      `UPDATE purchase_bills SET paid_amount = ?, balance_due = 0, payment_status = 'PAID' WHERE id = ?`,
      [billCalc.grandTotal, bill.billId]
    );

    // Purchase Order (Inter-state Gujarat)
    const poCalc = calculateInvoiceTotals({
      companyStateCode: '27',
      placeOfSupplyCode: '24',
      priceMode: 'EXCLUSIVE',
      autoRoundOff: true,
      items: [
        { itemId: paperId, itemName: 'POS Thermal Paper Roll (50 Pack)', hsnSac: '480255', qty: 10, unit: 'Box', rate: 1250, gstRate: 12 },
      ],
    });
    const [poCompRows] = await conn.execute(
      `SELECT po_prefix, next_po_seq, financial_year, number_digits FROM companies WHERE id = ? FOR UPDATE`,
      [company.id]
    );
    const poFresh = poCompRows[0] || company;
    const poNumber = formatDocNumber(
      poFresh.po_prefix || 'PO/{FY}/',
      poFresh.next_po_seq || 1,
      poFresh.financial_year || 'FY 2026-27',
      poFresh.number_digits ?? 3
    );
    const [poIns] = await conn.execute(
      `INSERT INTO purchase_orders (
        company_id, vendor_id, po_number, financial_year, po_date, expected_date,
        place_of_supply_code, place_of_supply_name, supply_type,
        taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total,
        status, notes, terms, public_token, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, '24', ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 'Deliver to Pune warehouse', 'Net 30 Days', ?, ?)`,
      [
        company.id, nirmaanId, poNumber, poFresh.financial_year || 'FY 2026-27', daysOffset(-3), daysOffset(7), getStateName('24'), poCalc.supplyType,
        poCalc.taxableTotal, poCalc.cgstTotal, poCalc.sgstTotal, poCalc.igstTotal, poCalc.roundOff, poCalc.grandTotal,
        crypto.randomBytes(12).toString('hex'), userId,
      ]
    );
    for (const l of poCalc.items) {
      await conn.execute(
        `INSERT INTO purchase_order_items (po_id, item_id, item_name, hsn_sac, qty, unit, rate, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [poIns.insertId, l.itemId, l.itemName, l.hsnSac, l.qty, l.unit, l.rate, l.gstRate, l.taxableAmount, l.cgstAmount, l.sgstAmount, l.igstAmount, l.lineTotal]
      );
    }
    await conn.execute(`UPDATE companies SET next_po_seq = next_po_seq + 1 WHERE id = ?`, [company.id]);

    // Expenses
    await conn.execute(
      `INSERT INTO expenses (company_id, category, vendor_name, vendor_gstin, expense_date, taxable_amount, gst_rate, cgst_amount, sgst_amount, igst_amount, total_amount, payment_mode, itc_eligible, notes, created_by)
       VALUES
         (?, 'Cloud & Hosting', 'Bharat Cloud Hosting LLP', '27AABCB3456D1Z4', ?, 10000.00, 18.00, 900.00, 900.00, 0.00, 11800.00, 'BANK_TRANSFER', 1, 'Monthly VPS & database cluster', ?),
         (?, 'Office Rent', 'Baner Tech Park LLP', '27AAACB1111A1Z9', ?, 25000.00, 18.00, 2250.00, 2250.00, 0.00, 29500.00, 'NEFT_RTGS', 1, 'Monthly office lease', ?)`,
      [company.id, daysOffset(-7), userId, company.id, daysOffset(-15), userId]
    );

    // Recurring Schedule
    await conn.execute(
      `INSERT INTO recurring_schedules (company_id, party_id, title, frequency, next_run_date, amount_estimate, template_payload_json, auto_send, is_active, created_by, anchor_day)
       VALUES (?, ?, 'Acme Monthly Support Retainer', 'MONTHLY', ?, 8850.00, ?, 1, 1, ?, 1)`,
      [
        company.id,
        acmeId,
        daysOffset(15),
        JSON.stringify({
          docType: 'TAX_INVOICE',
          partyId: acmeId,
          items: [{ itemId: retainerId, itemName: 'Dedicated Support Retainer', hsnSac: '998319', qty: 1, unit: 'Month', rate: 7500, gstRate: 18 }],
        }),
        userId,
      ]
    );

    // Welcome notification
    await conn.execute(
      `INSERT INTO notifications (company_id, user_id, category, title, message, link_path)
       VALUES (?, ?, 'SYSTEM', 'TechX Demo Workspace Ready', 'Sample customers, GST invoices, purchase bills, expenses, and reports are loaded for testing.', '/dashboard')`,
      [company.id, userId]
    );
  });

  // Verify count via pool query
  const [{ cnt }] = await query(`SELECT COUNT(*) AS cnt FROM sales_invoices WHERE company_id = ?`, [company.id]);
  return {
    alreadySeeded: false,
    email: demoEmail,
    password: demoPassword,
    companyId: company.id,
    companyName: company.legal_name,
    salesDocsCreated: createdInvoices.length,
    totalSalesDocs: Number(cnt),
    createdInvoices,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedDemoTechx()
    .then((res) => {
      console.log('[db:seed:demo] Result:', JSON.stringify(res));
      return pool.end();
    })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[db:seed:demo] Failed:', err);
      process.exit(1);
    });
}

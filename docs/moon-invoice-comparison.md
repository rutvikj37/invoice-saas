# Moon Invoice vs TechX Invoice AI — full feature comparison

Researched 1 Dec 2026 from a Moon Invoice trial account (web.mooninvoice.com) and the TechX Invoice AI codebase.

Legend: ✅ works end-to-end · 🟡 partial / UI only / manual · ❌ missing

## 1. Pricing

| | Moon Invoice | TechX Invoice AI |
|---|---|---|
| Plans | Standard ₹208/mo, Premium ₹312/mo (billed yearly). Priced per business and per user (1–5 businesses, 1–15 users). Separate POS plans. | One plan: ₹999/yr + GST, 50 AI pages |
| Trial | 7 days, no card | — |
| Refund | 90-day money-back | — |

TechX is roughly **4× cheaper** than Moon Invoice's cheapest plan.

## 2. Sales documents

| Feature | Moon Invoice | TechX |
|---|---|---|
| Tax invoice | ✅ | ✅ |
| Bill of Supply | ✅ | ❌ (B2C/export types exist) |
| Proforma invoice | ✅ | ❌ |
| Estimate / quotation | ✅ | ✅ |
| Estimate → invoice | ✅ | ✅ |
| Sales receipt | ✅ | ❌ |
| Delivery challan | ✅ | 🟡 DB enum only, no UI |
| Credit note | ✅ | ✅ (not linked to original invoice) |
| Payments received | ✅ | ✅ |
| Recurring invoices | ✅ auto | 🟡 schedules saved, run manually — no scheduler |
| E-signature | ✅ | ❌ |
| Multi-currency invoices | ✅ | ❌ INR only |

### Invoice editor
| Feature | Moon Invoice | TechX |
|---|---|---|
| Customer, invoice #, dates, currency | ✅ | ✅ (no currency) |
| Sub title, PO #, PO date, shipping method, salesperson, recipient | ✅ | ❌ |
| Separate products and services line items | ✅ | 🟡 items only (HSN/SAC) |
| Discount before/after tax, per-line discount, MRP column | ✅ | 🟡 |
| Deposit, shipping cost, shipping tax | ✅ | ❌ |
| Terms, notes, internal notes | ✅ | 🟡 terms/conditions only |
| Attachments (upload or from My Documents) | ✅ | ❌ |
| Drag-to-reorder lines | ✅ | ❌ |
| Field visibility toggles (~20 fields) and column toggles (~13) | ✅ | ❌ |
| Item suggestions show stock, buy price, item code | ✅ | 🟡 |

## 3. Purchases

| Feature | Moon Invoice | TechX |
|---|---|---|
| Vendors | ✅ | ✅ (parties) |
| Purchase orders | ✅ | ❌ DB tables only |
| Purchase bills | ✅ | ✅ |
| Expenses | ✅ (recurring expenses too) | ✅ basic, no edit |
| Payments made | ✅ | ✅ |
| Debit notes | ✅ | ✅ |
| AI bill scan | ✅ "Quick Scan" (PDF/images) | ✅ **stronger**: Gemini extraction, review/approve queue, auto stock update |

## 4. Items & inventory

| Feature | Moon Invoice | TechX |
|---|---|---|
| Products (buy/sale price, currency) | ✅ | ✅ |
| Services (SAC, unit type, default tax) | ✅ separate module | 🟡 same items table |
| Stock tracking + stock report | ✅ | 🟡 stock qty + low-stock alert, no report |
| Barcode generator | ✅ | ❌ |

## 5. Projects & time

| Feature | Moon Invoice | TechX |
|---|---|---|
| Projects (customer, rate) | ✅ | ❌ |
| Time logs (manual, in/out, timer) | ✅ | ❌ |
| Timesheets / hourly billing | ✅ | ❌ |

## 6. Documents & banking

| Feature | Moon Invoice | TechX |
|---|---|---|
| My Documents (folders, 1 GB) | ✅ | ❌ |
| Bank accounts, credit-card accounts, statements | ✅ | ❌ (bank details for invoice print only) |

## 7. Reports

Moon Invoice has 22 reports:
- **Business Overview:** Summary, Quarters, Profit by Product, Profit & Loss
- **Sales:** Invoice Aging, Sales, Estimate, Payment, Sales by Customer, Sales by User, Sales by Product, Sales by Service, Sales by Category
- **Purchases & Expenses:** Bill, Purchase Order, PO by Company, Purchase by Product, Purchase by Service, Payment Made, Expense
- **Items:** Stock
- **Projects:** Timelog, Project
- **Taxes:** Tax Report
- Export as PDF, email a report

TechX: Dashboard, **GSTR-1 view + GSTR-1 JSON**, GSTR-3B summary, HSN summary, sales/purchase registers (CSV), **Tally XML export**.
TechX lacks P&L, ageing, by-customer/product and stock reports. Moon Invoice has no GSTR-1 JSON or Tally export.

Note: Moon Invoice's P&L showed `$` on an INR company.

## 8. GST & compliance (India)

| Feature | Moon Invoice | TechX |
|---|---|---|
| GSTIN on company | ✅ | ✅ with validation |
| CGST/SGST/IGST split, place of supply | ✅ (tax setup) | ✅ automatic engine |
| Reverse charge | ✅ | ❌ |
| e-Invoicing (IRN) | ✅ connect | ❌ |
| e-Way bills | ✅ module | ❌ |
| GSTR-1 JSON / GSTR-3B / HSN summary | ❌ not seen | ✅ |
| Tally export | ❌ not seen | ✅ |

## 9. Company setup & settings

| Feature | Moon Invoice | TechX |
|---|---|---|
| Signup flow | 3 steps: company, currency/format, skippable business survey | 5 steps: profile, tax & GST, preferences, bank & branding, ready |
| Billing and shipping address | ✅ | ❌ one address |
| Payment terms for sales and purchases | ✅ | sales only |
| Currency, language, timezone, lakhs format | ✅ | ❌ |
| **PDF & print designer** (colours, font, paper, lines, margins, compact mode, show/hide sections) | ✅ | ❌ one fixed layout + logo |
| Signature | ✅ | ❌ |
| Email templates with placeholders + PDF attachment | ✅ | 🟡 sends a link, no PDF |
| WhatsApp message templates | via WhatsApp Business API | ✅ wa.me templates |
| Multiple companies per account | ✅ | ❌ |
| Team + roles | ✅ | 🟡 invites work, roles not enforced |
| Quotation prefix / validity | not seen | ✅ |

## 10. Payments & integrations

| Feature | Moon Invoice | TechX |
|---|---|---|
| Payment gateways for customers | PayPal, PayPal Checkout, Stripe, Venmo, Braintree, Square, **Razorpay, UPI, PhonePe, Google Pay, Pine Labs, mSwipe**, Apple Pay, custom | 🟡 static UPI QR on invoice |
| Payment links / pay online | ✅ | ❌ |
| One payment for several invoices; advance payments | ✅ | ❌ |
| Customer portal | ✅ | 🟡 public invoice link |
| Zapier, Make, public API | ✅ | ❌ |
| Gmail / Outlook send-as | ✅ | 🟡 SMTP |
| Gmail add-on | ✅ | ❌ |
| WooCommerce, Shopify | ✅ | ❌ |
| WhatsApp Business API | ✅ | ❌ |
| POS + weighing scale | ✅ (Moon POS) | ❌ |

## 11. Platform

| Feature | Moon Invoice | TechX |
|---|---|---|
| AI assistant | ✅ "Ask AI" | 🟡 keyword matching, no LLM |
| Apps | Web, iOS, Android, Mac, Windows, offline mode | Web only |
| Admin console, audit log | not visible to customers | ✅ |
| Other Moon apps (POS, Books, HRM, Time Tracker, etc.) | ✅ | — |

## Where TechX is ahead
1. Price: ₹999/yr vs ~₹2,500+/yr.
2. Indian GST returns: GSTR-1 JSON, GSTR-3B, HSN summary, Tally XML.
3. AI bill scanning with a review queue that updates stock.
4. GST-first signup (GSTIN, state, bank, UPI collected before the first invoice).
5. WhatsApp share templates built in; audit log.

## Biggest gaps, in suggested priority (for the Indian SMB market)
1. **Online payment collection**: Razorpay/UPI payment links on invoices (Razorpay is already integrated for subscriptions).
2. **Invoice templates and PDF designer**, plus a real PDF that can be attached to emails.
3. **Recurring invoices that actually run** (scheduler + auto-send) and **automatic payment reminders**.
4. **e-Way bill and e-Invoice (IRN)**.
5. **Missing documents**: delivery challan (half built), proforma invoice, purchase orders (tables exist), sales receipt, bill of supply.
6. **Reports**: P&L, invoice ageing, sales by customer/product, stock report.
7. **Enforce team roles**; allow multiple companies.
8. Invoice editor extras: shipping address, PO #, shipping cost, attachments, signature, field toggles.
9. Later: projects/time tracking, multi-currency, banking, Zapier/API, mobile app.

---

## Status after `feature/moon-parity` (2 Dec 2026)

Built on this branch (backend + UI + migrations, covered by `backend/tests` and an end-to-end API smoke run):

| Item from the gap list | Status |
|---|---|
| Bill of Supply, Proforma, Sales Receipt, Delivery Challan | ✅ own series, convert to invoice, receipts auto-paid |
| Recurring invoices | ✅ hourly scheduler, 5 frequencies, end date, auto-email with PDF, catch-up, no month-end drift |
| E-signature | ✅ customer accept & sign on shared link; company signature (draw/upload) |
| Sub title, PO #/date, shipping method, salesperson, recipient | ✅ |
| Products vs services lines | ✅ Add Product / Add Service, filtered suggestions |
| Invoice discount before/after tax, per-line discount, MRP column | ✅ |
| Deposit, shipping cost, shipping tax | ✅ |
| Notes, terms, internal notes | ✅ internal notes never shown to customers |
| Attachments | ✅ invoices, POs, bills, expenses (10 MB, PDF/images/Office) |
| Drag-to-reorder lines | ✅ drag handle + keyboard ↑/↓ |
| Field visibility & column toggles | ✅ 16 fields, 7 columns, 4 suggestion options |
| Item suggestions with stock / buy price / item code | ✅ |
| Purchase orders | ✅ PDF, email vendor, convert to bill (stock in) |
| Expenses: edit + recurring | ✅ |
| Services module (SAC, unit type, default qty/tax) | ✅ |
| Stock report | ✅ |
| Reports | ✅ 22 reports with CSV / print / email (Timelog & Project reports need a projects module — not built) |
| Billing & shipping address | ✅ |
| Payment terms for sales & purchases | ✅ |
| Currency, language, timezone, lakhs format | ✅ document labels EN/HI/GU/MR; app UI stays English |
| PDF & print designer | ✅ 3 templates, colours, font, size, paper, lines, margins, sections |
| Signature | ✅ |
| Email templates + PDF attachment | ✅ server-side PDF via pdfkit |
| Multiple companies per account | ✅ header switcher |
| Team roles enforced | ✅ Owner / Admin / Accountant / Staff on every API route |

Known limits: emailed PDFs use built-in PDF fonts, so they print amounts with the currency code instead of the ₹ symbol and always use English labels (the on-screen / printed sheet supports Indian languages).

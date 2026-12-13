# TechX Invoice AI — accounting & GST audit (8 Dec 2026)

Reviewed as a practising CA would review a client's billing software: each transaction was traced from entry → stock → party ledger → outstanding → P&L → GST returns → Tally export, checking that the same numbers agree everywhere. Automated checks: 75 end-to-end scenarios + 57 unit tests, all passing.

## 1. How the modules connect (verified)

| Transaction | Stock | Party ledger | Outstanding | P&L | GSTR-1 / 3B | Tally XML |
|---|---|---|---|---|---|---|
| Tax / retail / export invoice, bill of supply | ✅ out | ✅ Dr | ✅ | ✅ | ✅ (B2B, B2CL, B2CS, exports, nil) | ✅ |
| Sales receipt (cash sale) | ✅ out | ✅ Dr + Cr | ✅ paid | ✅ | ✅ | ✅ |
| Estimate / proforma / sales order / challan | — (by design) | — | — | — | excluded ✅ | excluded ✅ |
| Credit note (rate difference) | — | ✅ Cr | ✅ lowers linked invoice | ✅ | ✅ CDNR / B2CS | ✅ |
| Credit note = sales return | ✅ back in | ✅ Cr | ✅ lowers linked invoice | ✅ | ✅ | ✅ |
| Debit note | — | ✅ Dr | 🟡 see §3 | ✅ | ✅ | ✅ |
| Purchase bill | ✅ in | ✅ Cr | ✅ | ✅ | ✅ ITC | ✅ |
| Purchase return | ✅ out | ✅ Dr | ✅ lowers bill | ✅ | ✅ ITC reversed | ✅ debit note |
| Expense (ITC eligible) | — | — | — | ✅ | ✅ ITC | — |
| Payment in / out | — | ✅ | ✅ | — | — | — |
| Stock adjustment | ✅ with reason | — | — | 🟡 see §3 | — | — |

Document numbering per series, FY in number, duplicate-number check, finalized documents locked (edit only via credit/debit note), audit log, roles — all correct.

## 2. Problems found and fixed in this review

| # | Problem | Risk | Fix |
|---|---|---|---|
| 1 | **GSTR-1, GSTR-3B, HSN summary and GSTR-1 JSON covered *all dates ever*, not the return month.** JSON period (`fp`) was always "today's month". | Wrong return filed | Return-period (month) picker; every GST figure and the JSON now use only that month; `fp` = selected month. |
| 2 | Credit notes to **unregistered** customers were **added** to B2CS in the JSON instead of deducted. | Output tax overstated | Now reduce B2CS. |
| 3 | No **B2CL** (inter-state B2C invoice > ₹1 lakh) — such invoices went into B2CS. | Wrong table, notice risk | Reported in Table 5 / `b2cl`. |
| 4 | GSTR-3B: ITC not reduced for **purchase returns**; net payable was computed head-by-head (no IGST cross-utilisation); exports/exempt mixed into 3.1(a). | Wrong tax payable | ITC net of returns; Sec 49 set-off order (IGST → IGST, CGST, SGST; CGST → CGST, IGST; SGST → SGST, IGST); credit carried forward shown; 3.1(a)/(b)/(c) split. |
| 5 | Dashboard: sales and output GST ignored credit/debit notes; purchases and ITC ignored purchase returns; "overdue" never filled. | Misleading MIS | Netted; overdue = past due date with balance. |
| 6 | P&L / summary / tax report ignored purchase returns. | Profit understated | "Less: purchase returns" line; tax report input side net. |
| 7 | An invoice could be **cancelled after payment was received** or while a credit note was live against it. | Ledger ≠ outstanding, orphan receipts | Blocked with a clear message; cancelling a cash receipt removes its own receipt. |
| 8 | A purchase bill with a **purchase return** could be deleted → stock reduced twice. | Stock wrong | Blocked until the return is cancelled. |
| 9 | Purchase returns missing from the **Tally export**. | Books in Tally incomplete | Exported as Debit Note vouchers. |
| 10 | Party ledger printed dates as "Tue Dec 08" and omitted notes/returns. | Unusable statement | ISO dates; credit/debit notes and purchase returns included. |

## 3. Still pending (needs a decision or a larger build)

**High — before CA-grade use**
1. ~~Financial-year rollover~~ — **fixed (9 Dec 2026):** automatic rollover on the first login on/after 1 April (can be turned off), manual "Start FY" in Settings with a preview, {FY} series restart at 1, documents take the FY of their own date (back-dated March invoices use last year's series), rollover log.
2. ~~Debit notes cannot be collected~~ — **fixed:** debit notes are in receivables and can be paid or settled from an advance. Credit notes not linked to an invoice settle the customer's oldest open invoices (9 Dec 2026).
3. ~~Advance receipts / on-account payments~~ — **fixed:** receive/pay on account, settle many invoices/bills from one lump sum (manual or oldest-first), keep the rest as advance, apply advance from an invoice/bill, undo. GST on advances for services is tracked (Table 11A/11B, 9 Dec 2026).
4. **Reverse charge (RCM)** — not supported on purchases or in 3B Table 3.1(d) / 4(A)(3).
5. **Trading account / stock valuation.** P&L charges purchases when bought (no opening/closing stock), stock is valued at the current purchase price (no FIFO / weighted average), and write-offs from stock adjustments are not shown as a loss.

**Medium**
6. No chart of accounts, bank/cash books, journal/contra, bank reconciliation, trial balance or balance sheet (Munim has these).
7. No **books lock / period close** after a return is filed — past documents can still be added to a filed month.
8. GSTR-1: CDNUR (notes to unregistered against B2CL/exports), amendments (9A/9C), document summary (Table 13) not generated.
9. ~~GSTR-2B ignores purchase returns~~ — **fixed (11 Dec 2026):** supplier credit notes (CDNR) are matched to purchase returns and both reduce ITC.
10. TDS deducted by customers is recorded per invoice but there is no Form 26AS / TDS receivable reconciliation report.
11. Direct e-invoice IRN / e-way bill via GSP API (currently JSON files for portal upload).

**Low**
12. Shipping charges: confirm with the user whether freight should go into the HSN summary (currently only item lines).
13. Batch / expiry / serial numbers, barcode, multi-godown.

## 4. Verdict

For **billing, GST invoicing, GSTR-1 / 3B preparation, inventory and receivables / payables**, the modules now connect correctly and the numbers agree across reports. It is **not yet full accounting** (no double-entry ledgers, trial balance or balance sheet), and items 1–5 above should be built before it is sold as CA-grade.

**Tally import (11 Dec 2026):** credit / debit notes against suppliers now import as purchase returns (linked to the bill by its Agst Ref); compensation cess is kept in the total, stored as `cess_total` and reported as `csamt` in GSTR-1 (B2B, B2CL, B2CS). Cess is not yet in GSTR-3B or the HSN summary.

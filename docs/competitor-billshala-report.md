# Competitor review: BillShala (app.billshala.com)

Date: 12 Dec 2026. Checked on BillShala's live web app (mobile layout), signed in to your account.
I created a test business called **"Demo Traders"** there (Gujarat, dummy address, PIN 380001, no GSTIN). Delete it if you don't need it.

## 1. Onboarding: what a new user sees

BillShala has **one screen**: "Set up your business — takes under a minute".

| Field | Required? | Notes |
|---|---|---|
| Business name | Yes | |
| State | Yes | Searchable list with the state code, e.g. "Gujarat (24)" |
| GSTIN | No | "Add this later if you register for GST" |
| Business address | No | Shown on invoices |
| PIN code | No | |
| Shop & stock location | No, collapsed | Branch name "Main shop", branch code "MAIN", stock location "Main location" are filled in already |
| Referral code | No | |

After "Create business" it goes **straight to the dashboard** with the message "Business created — you're all set". The setup screen says these are created automatically:
a ready chart of accounts, the main shop, the stock location, and GST rates.

**Our onboarding** (`frontend/src/pages/OnboardingPage.jsx`) has **5 steps**: Profile → Tax & GST → Preferences (financial year, invoice prefix, starting number, price mode) → Bank & Branding → Ready.

**Verdict:** BillShala's is faster. Only 2 fields are required, and everything else has a sensible default. Ours asks for more before the user sees any value.
**Recommendation:** make step 1 the only required step (name + state, with GSTIN optional). Fill in good defaults for everything else, then show a "finish your setup" checklist card on the dashboard for bank, logo, prefix and so on. Add a referral code field (we have none).

## 2. BillShala's modules

- **Home dashboard:** today's sales and purchases, receivables, payables, cash & bank, stock value, a 7-day sales/purchases chart, this month vs last month, low stock, recent transactions, "Attention required". The bottom bar has Home / Sales / Reports / Money / More.
- **Sales:** invoices, sales returns, quotations, proforma invoices, sales orders, delivery challans, credit notes.
- **Purchases, Contacts, Receipts, Payments, Expenses.**
- **Money:** receivables (with ageing), payables (due dates), **Lending / Udhar** (loans given and what came back).
- **Inventory:** products, categories, stock balances, **stock locations (godown/warehouse)**, **branches**, **stock transfers**, **stocktakes** (count stock and fix differences). Reports: stock ledger, valuation, low stock, **batches**, **serials**, **expiry**.
- **Accounts:** cash & bank, journal, **contra**, chart of accounts.
- **Reports:** sales and purchase registers / by party / by product / trend, GST summary (GSTR-1 & 3B), **day book**, cash book, bank book, ledger, account book, P&L, balance sheet, trial balance, **cash flow**.
- **Settings:** team (staff access), invoice templates and numbering, **accounting periods (close a month so it can't change)**, opening balances, Excel import.
- **Other:** Android app, referral codes, upgrade plans.

## 3. Comparison with our app

| Area | BillShala | Us | Who's better |
|---|---|---|---|
| Onboarding speed | 1 screen | 5 steps | **BillShala** |
| Sales document types | 7 | 11 (plus B2C, export, bill of supply, sales receipt, debit note) | **Us** |
| Recurring invoices | Not seen | Yes | **Us** |
| Public invoice link, e-sign, payment claim | Not seen | Yes | **Us** |
| E-way bill / e-invoice export | Not seen | Yes | **Us** |
| GSTR-1 JSON, GSTR-2B reconciliation | GST summary only | Yes, with auto-fix | **Us** |
| Tally XML export / migrate from Tally | Not seen | Yes | **Us** |
| AI bill scanning / AI chat | Not seen | Yes | **Us** |
| Bank reconciliation | Not seen | Yes | **Us** |
| Purchase orders / returns | Purchases, returns | Yes | Equal |
| Custom fields | Not seen | Yes | **Us** |
| Support tickets inside the app | Not seen | Yes | **Us** |
| Multi-location stock (godowns) | Yes | Not really (only a few `location_id` references, no locations table) | **BillShala** |
| Branches | Yes | No | **BillShala** |
| Stock transfers between locations | Yes | No | **BillShala** |
| Stocktake (physical count) | Yes | Stock adjustments only | **BillShala** |
| Batch / expiry tracking | Yes | Partial (some expiry references, no batch table) | **BillShala** |
| Serial numbers | Yes | No | **BillShala** |
| Lending / Udhar | Yes | No | **BillShala** |
| Day book | Yes | No | **BillShala** |
| Cash flow statement | Yes | No | **BillShala** |
| Lock accounting periods | Yes (per month) | FY rollover only | **BillShala** |
| Contra entries | Yes, as its own screen | Through journal entries only | BillShala (simpler UX) |
| Referral program | Yes | No | **BillShala** |
| Mobile app | Android | Web, responsive | **BillShala** |
| Dashboard "Attention required" panel | Yes | Partial | BillShala |

## 4. What to build next (priority order)

1. **Shorter onboarding.** Small effort, big impact on sign-up conversion. Name + state only, with defaults and a setup checklist on the dashboard.
2. **Multi-location inventory:** a stock locations table, `location_id` on stock movements, stock balances per location, and **stock transfers**. Distributors and retailers with godowns need this.
3. **Batch & expiry tracking**, with **serial numbers** as an option per item. This is a must for pharma, FMCG and electronics shops.
4. **Stocktake:** enter counted quantities, and the app posts the difference as an adjustment. This builds on our existing stock adjustments.
5. **Period lock:** "books closed up to date X", so nobody can edit closed months. Small effort, and CAs value it.
6. **Day book + cash flow statement.** These use our existing `account_entries` data and only need new reports.
7. **Branches:** separate invoice number series and reports per shop.
8. **Udhar / lending tracker:** popular with small Indian shops, and a simple module.
9. **Referral codes at sign-up**, linked to billing credits.
10. **A contra screen** (cash ↔ bank) as a shortcut over journal entries.

## 5. Where we are ahead (use this in marketing)

GSTR-2B reconciliation, e-way bill / e-invoice, Tally migration, AI bill scanning, recurring invoices, invoice links customers can open, sign and pay from, bank reconciliation, custom fields, more invoice types, and support tickets inside the app. BillShala did not show any of these.

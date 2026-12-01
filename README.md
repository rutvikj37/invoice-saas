# TechX Invoice AI Platform

Full-stack GST invoicing, AI purchase bill scanning, and accounting SaaS platform built with **React**, **Node.js (Express)**, and **MySQL / MariaDB**.

## Architecture

- **Frontend (`/frontend`)**: React 18, Vite, Tailwind CSS, Lucide icons, React Router v6.
- **Backend (`/backend`)**: Node.js (ESM), Express, `mysql2/promise`, JWT auth, `multer` uploads, deterministic Indian GST engine (`src/services/gstEngine.js`), server-side PDFs (`pdfkit`), hourly recurring scheduler.
- **Database (`/backend/src/db/schema.sql` + `migrate*.js`)**: multi-company tenants, subscriptions, parties, items & stock, sales documents, purchase orders & bills, AI bill scans, payments, expenses, recurring schedules, attachments, notifications and audit logs. Migrations run automatically on server start.

## Quick Setup (Docker for MySQL)

1. Copy environment variables, then set `DB_PASSWORD` in `.env` to any local password:
   ```bash
   cp .env.example .env
   ```
2. Start MySQL 8.4 in Docker (listens on host port **3326**, matching `.env.example`; uses `DB_PASSWORD` from `.env`):
   ```bash
   docker compose up -d
   ```
3. Install dependencies:
   ```bash
   npm run install:all
   ```
4. Create the schema, run migrations and seed the super admin:
   ```bash
   npm run db:setup
   ```
5. Start backend & frontend in separate terminals:
   ```bash
   npm run dev:backend   # http://localhost:5500
   npm run dev:frontend  # http://localhost:5573
   ```

Seeded login: Super Admin `admin@gmail.com` / `admin123` (override with `ADMIN_EMAIL` / `ADMIN_PASSWORD`).

## Features

**Sales documents** — B2B tax invoice, B2C retail, export, bill of supply (no GST), sales receipt (paid at sale), quotation / estimate, proforma invoice, delivery challan, credit & debit notes. Every type has its own numbering series. Quotations, proformas and challans convert to invoices in one click; customers can **accept & e-sign** estimates from the shared link.

**Invoice editor** — sub title, PO # / date, shipping method, salesperson, recipient, ship-to address, internal notes, separate product & service lines with descriptions and MRP, per-line and invoice-level discounts (before or after tax), shipping cost with its own GST, deposits, multi-currency, drag-to-reorder lines, attachments, and Moon-style field / column / suggestion visibility toggles.

**Purchases** — purchase orders (PDF, email to vendor, convert to bill with stock receipt), purchase bills, AI bill scanner, expenses with edit and **recurring expenses**.

**Recurring invoices** — weekly / monthly / quarterly / half-yearly / yearly schedules created from line items or by copying an invoice; generated automatically by the backend scheduler and optionally emailed with the PDF attached.

**Items** — products (HSN, MRP, buy/sell price, category, stock) and a separate services catalog (SAC, unit type, default quantity, default tax).

**Reports** — 22 business reports (summary, quarters, profit by product, P&L, invoice ageing, sales by customer / user / product / service / category, estimates, payments, bills, purchase orders, purchase by product / service, payments made, expenses, stock, tax) with CSV, print/PDF and email; plus GSTR-1 (JSON), GSTR-3B, HSN and Tally XML.

**Settings** — billing & shipping addresses, payment terms for sales and purchases, currency & format (currency, decimals, lakhs vs millions, date format, document language EN/HI/GU/MR, timezone), **PDF & print designer** (template, colours, font, size, paper, lines, margins, compact mode, per-section visibility), authorised signature (draw or upload), email templates with placeholders + PDF attachment.

**Teams & companies** — multiple companies per account (switch from the header), and enforced roles: Owner, Admin, Accountant, Staff. Team members use the owner's subscription.

## Scheduler

The backend checks for due recurring invoices and expenses every 60 minutes.

| Variable | Default | Purpose |
|---|---|---|
| `RECURRING_INTERVAL_MINUTES` | `60` | How often due schedules are processed |
| `DISABLE_SCHEDULER` | unset | Set to `1` to turn the scheduler off (e.g. on extra API replicas) |

## Tests

```bash
npm run test:backend
```

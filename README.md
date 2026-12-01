# TechX Invoice AI Platform

Full-stack GST invoicing, AI purchase bill scanning, and accounting SaaS platform built from the **TechX Invoice AI** Stitch design using **React**, **Node.js (Express)**, and **MySQL / MariaDB**.

## Architecture

- **Frontend (`/frontend`)**: React 18, Vite, Tailwind CSS (Stitch Indigo `#4338CA` & Slate `#F8FAFC` design tokens), Lucide icons, React Router v6.
- **Backend (`/backend`)**: Node.js (ESM), Express, `mysql2/promise`, JWT auth, `multer` file upload, deterministic Indian GST calculation engine (`src/services/gstEngine.js`).
- **Database (`/backend/src/db/schema.sql`)**: Normalized MySQL schema supporting multi-tenant companies, subscriptions, parties, items/inventory, GST sales invoices, quotations, credit/debit notes, purchase bills, AI bill scans, payments, expenses, recurring schedules, notifications, audit logs, and support tickets.

## Quick Setup

1. Copy environment variables and configure your MySQL credentials:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies:
   ```bash
   npm run install:all
   ```
3. Initialize MySQL schema and seed demo data (*Kaveri Precision Engineering Pvt Ltd*):
   ```bash
   npm run db:setup
   ```
4. Start backend & frontend in separate terminals:
   ```bash
   npm run dev:backend   # http://localhost:5000
   npm run dev:frontend  # http://localhost:5173
   ```

## Demo Accounts
- **Owner Demo**: `rajesh@kaveriengg.in` (OTP: `123456` or click *Kaveri Engg (Owner)* on `/login`)
- **Platform Admin**: `admin@techxinvoice.ai` (click *Platform Admin* on `/login`)

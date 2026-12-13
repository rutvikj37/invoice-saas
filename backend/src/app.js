import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';

import authRoutes from './routes/auth.routes.js';
import billingRoutes from './routes/billing.routes.js';
import companyRoutes from './routes/company.routes.js';
import partiesRoutes from './routes/parties.routes.js';
import itemsRoutes from './routes/items.routes.js';
import salesRoutes from './routes/sales.routes.js';
import purchasesRoutes from './routes/purchases.routes.js';
import purchaseReturnsRoutes from './routes/purchaseReturns.routes.js';
import inventoryRoutes from './routes/inventory.routes.js';
import customFieldsRoutes from './routes/customFields.routes.js';
import accountsRoutes from './routes/accounts.routes.js';
import paymentsRoutes from './routes/payments.routes.js';
import expensesRoutes from './routes/expenses.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import aiRoutes from './routes/ai.routes.js';
import workspaceRoutes from './routes/workspace.routes.js';
import purchaseOrdersRoutes from './routes/purchaseOrders.routes.js';
import attachmentsRoutes from './routes/attachments.routes.js';
import importsRoutes from './routes/imports.routes.js';
import stockTransfersRoutes from './routes/stockTransfers.routes.js';

const app = express();
// Behind the local reverse proxy: take the client IP from X-Forwarded-For only when the proxy is on this machine,
// so rate limits and session IPs see real clients without trusting spoofed headers.
app.set('trust proxy', 'loopback');

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: env.clientUrl, credentials: true }));
app.use(
  express.json({
    limit: '5mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(morgan('dev'));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'TechX Invoice AI API', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/company', companyRoutes);
app.use('/api/parties', partiesRoutes);
app.use('/api/items', itemsRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/purchases', purchasesRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/expenses', expensesRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/workspace', workspaceRoutes);
app.use('/api/purchase-orders', purchaseOrdersRoutes);
app.use('/api/attachments', attachmentsRoutes);
app.use('/api/imports', importsRoutes);
app.use('/api/purchase-returns', purchaseReturnsRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/stock-transfers', stockTransfersRoutes);
app.use('/api/custom-fields', customFieldsRoutes);
app.use('/api/accounts', accountsRoutes);

app.use((err, _req, res, _next) => {
  console.error('[API Error]', err);
  // Errors we raise on purpose carry an explicit status and a user-facing message.
  // Anything else (SQL, driver, runtime errors) stays in the logs, never in the response.
  const deliberate = Number.isInteger(Number(err.status)) && Number(err.status) >= 400;
  const status = deliberate ? Number(err.status) : 500;
  res.status(status).json({
    error: deliberate && err.message ? err.message : 'Something went wrong on our side. Please try again.',
  });
});

export default app;

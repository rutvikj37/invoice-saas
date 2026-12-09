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

const app = express();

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
app.use('/api/custom-fields', customFieldsRoutes);
app.use('/api/accounts', accountsRoutes);

app.use((err, _req, res, _next) => {
  console.error('[API Error]', err);
  const status = err.status || 500;
  res.status(status).json({
    error: err.message || 'Internal server error',
  });
});

export default app;

// Tutorial videos, grouped by module. To add a video later:
//   1. put the .mp4 in frontend/public/videos/
//   2. add an entry to the `videos` list of the right module below.
// A module with no videos shows "Coming soon" on the Tutorials page.
//
// Video fields: id (unique, used in the URL), title, description, language,
// duration (text), src, chapters (optional: [{ t: seconds, label }]).

export const TUTORIAL_MODULES = [
  {
    id: 'getting-started',
    title: 'Getting Started',
    description: 'Log in, set up your business and create your first invoice.',
    videos: [
      {
        id: 'onboarding-hindi',
        title: 'Complete setup in 2 minutes',
        description: 'Login, business setup, dashboard, first customer, first product and your first GST invoice.',
        language: 'Hindi',
        duration: '1:46',
        src: '/videos/onboarding-hindi.mp4',
        chapters: [
          { t: 0, label: 'Login' },
          { t: 14, label: 'Business setup' },
          { t: 30, label: 'Dashboard' },
          { t: 41, label: 'Add customer' },
          { t: 56, label: 'Add product' },
          { t: 70, label: 'Create invoice' },
          { t: 87, label: 'Print & share' },
        ],
      },
    ],
  },
  {
    id: 'sales',
    title: 'Sales & Invoices',
    description: 'Invoices, quotations, credit notes, challans and recurring invoices.',
    videos: [
      {
        id: 'sales-module-hindi',
        title: 'Complete Sales module, with AI',
        description: 'Every Sales option one by one: invoices, AI Quick fill, receipts, estimates, proforma, orders, challans, credit/debit notes, recurring invoices and Ask AI.',
        language: 'Hindi',
        duration: '2:22',
        src: '/videos/sales-module-hindi.mp4',
        chapters: [
          { t: 0, label: 'Sales menu' },
          { t: 13, label: 'Invoices' },
          { t: 34, label: 'AI Quick fill' },
          { t: 52, label: 'Finalize invoice' },
          { t: 59, label: 'Sales receipts' },
          { t: 72, label: 'Estimates' },
          { t: 82, label: 'Proforma & orders' },
          { t: 92, label: 'Delivery challans' },
          { t: 98, label: 'Credit & debit notes' },
          { t: 107, label: 'Recurring invoices' },
          { t: 119, label: 'Ask AI' },
        ],
      },
    ],
  },
  {
    id: 'purchases',
    title: 'Purchases',
    description: 'Purchase bills, AI bill scanner, purchase orders and returns.',
    videos: [
      {
        id: 'purchase-module-hindi',
        title: 'Complete Purchase module, with AI Bill Scanner',
        description: 'Purchase orders, convert to bill, AI Bill Scanner, purchase bills and ITC, supplier payments, manual entry, purchase returns and Ask AI.',
        language: 'Hindi',
        duration: '1:39',
        src: '/videos/purchase-module-hindi.mp4',
        chapters: [
          { t: 0, label: 'Purchases menu' },
          { t: 10, label: 'Purchase orders' },
          { t: 17, label: 'Convert to bill' },
          { t: 24, label: 'AI Bill Scanner' },
          { t: 36, label: 'Review & approve' },
          { t: 50, label: 'Purchase bills & ITC' },
          { t: 63, label: 'Pay suppliers' },
          { t: 68, label: 'Manual entry' },
          { t: 75, label: 'Purchase returns' },
          { t: 83, label: 'Ask AI' },
        ],
      },
    ],
  },
  { id: 'parties', title: 'Parties', description: 'Customers and suppliers, balances and statements.', videos: [] },
  { id: 'items', title: 'Products & Stock', description: 'Products, services, stock adjustments and item masters.', videos: [] },
  { id: 'payments', title: 'Payments & Expenses', description: 'Record payments received and made, and track expenses.', videos: [] },
  { id: 'accounts', title: 'Accounts & Reports', description: 'GST reports, P&L, balance sheet and bank reconciliation.', videos: [] },
  { id: 'ai', title: 'AI Assistant', description: 'Ask questions and get work done with the AI assistant.', videos: [] },
  { id: 'settings', title: 'Settings & Subscription', description: 'Business details, invoice design, users, Tally migration and plans.', videos: [] },
];

export function findTutorial(videoId) {
  for (const m of TUTORIAL_MODULES) {
    const v = m.videos.find((x) => x.id === videoId);
    if (v) return { module: m, video: v };
  }
  return null;
}

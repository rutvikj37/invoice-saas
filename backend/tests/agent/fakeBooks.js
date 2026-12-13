/**
 * A small fake set of books for agent tests and the live eval.
 * fakeRunTool answers every agent tool from this data (no database) and
 * records each call, so a test can check which tools the model chose and
 * with what arguments.
 */
export const COMPANY = { id: 1, legal_name: 'Shree Ganesh Traders', state_code: '24', gst_registered: 1 };
export const USER = { id: 1 };

const PARTIES = [
  { id: 1, name: 'Ramesh Hardware', type: 'CUSTOMER', phone: '9876500001', balance: 42500 },
  { id: 2, name: 'Sharma Traders', type: 'CUSTOMER', phone: '9876500002', balance: 18000 },
  { id: 3, name: 'Sharma Builders', type: 'CUSTOMER', phone: '9876500003', balance: 0 },
  { id: 4, name: 'Patel Cement Depot', type: 'VENDOR', phone: '9876500004', balance: -60000 },
  { id: 5, name: 'Mehta Steel', type: 'BOTH', phone: '9876500005', balance: 5000 },
];
const ITEMS = [
  { id: 1, name: 'Cement 50kg Bag', hsn: '2523', salePrice: 380, gstRate: 28, stock: 240, unit: 'Bag' },
  { id: 2, name: 'TMT Bar 12mm', hsn: '7214', salePrice: 62, gstRate: 18, stock: 1800, unit: 'Kg' },
  { id: 3, name: 'Wall Putty 20kg', hsn: '3214', salePrice: 650, gstRate: 18, stock: 35, unit: 'Bag' },
  { id: 4, name: 'Installation Service', hsn: '9954', salePrice: 1500, gstRate: 18, stock: 0, unit: 'Hrs' },
];
const match = (list, q) => list.filter((x) => x.name.toLowerCase().includes(String(q || '').toLowerCase().split(' ')[0]));

const READ = {
  find_parties: (a) => ({ results: match(PARTIES, a.query).map(({ name, type, phone }) => ({ name, type, gstin: null, phone })) }),
  find_items: (a) => ({ results: match(ITEMS, a.query) }),
  party_balance: (a) => {
    const m = match(PARTIES, a.partyName);
    if (m.length !== 1) return { error: m.length ? `Several match: ${m.map((p) => p.name).join(', ')}. Ask which one.` : `No party named "${a.partyName}".` };
    return { party: m[0].name, balance: m[0].balance, openInvoices: m[0].balance > 0 ? [{ number: 'INV-0042', balance: m[0].balance }] : [] };
  },
  business_summary: () => ({ sales: 1250000, purchases: 840000, grossProfit: 410000, expenses: 95000, netProfit: 315000, receivables: 65500, payables: 60000, cash: 22000, bank: 310000, gstPayable: 38500 }),
  overdue_invoices: (a) => ({ count: 2, total: 60500, invoices: [{ number: 'INV-0042', customer: 'Ramesh Hardware', daysOverdue: 45, balance: 42500 }, { number: 'INV-0051', customer: 'Sharma Traders', daysOverdue: 12, balance: 18000 }].filter((i) => i.daysOverdue >= (a.minDaysOverdue || 0)) }),
  last_invoice: (a) => {
    const m = match(PARTIES, a.partyName);
    if (!m.length) return { error: `No invoices for "${a.partyName}".` };
    return { number: 'INV-0042', date: '2026-11-20', customer: m[0].name, lines: [{ itemName: 'Cement 50kg Bag', qty: 10, rate: 370, gstRate: 28 }, { itemName: 'TMT Bar 12mm', qty: 200, rate: 60, gstRate: 18 }] };
  },
  payment_reminders: () => ({ count: 2, customers: ['Ramesh Hardware', 'Sharma Traders'] }),
};

export function makeFakeRunTool() {
  const calls = [];
  let nextId = 1;
  const runTool = async (ctx, name, args = {}) => {
    const call = { name, args: args || {} };
    calls.push(call);
    const result = await answer(ctx, name, args);
    call.refused = Boolean(result?.error);
    return result;
  };
  const answer = async (ctx, name, args) => {
    if (READ[name]) return READ[name](args || {});
    if (name.startsWith('propose_')) {
      // Like the real tools: a name that matches several saved parties is refused.
      const partyName = args?.partyName;
      const found = partyName ? match(PARTIES, partyName) : [];
      const exact = found.filter((p) => p.name.toLowerCase() === String(partyName).trim().toLowerCase());
      if (found.length > 1 && exact.length !== 1) return { error: `Several parties match "${partyName}": ${found.map((p) => p.name).join(', ')}. Ask the user which one.` };
      const id = nextId++;
      ctx.actions.push({ id, actionType: name.replace('propose_', '').toUpperCase(), status: 'PENDING', preview: { title: name }, args });
      return { status: 'awaiting_user_confirmation', actionId: id };
    }
    return { error: `Unknown tool ${name}` };
  };
  return { runTool, calls };
}

/**
 * Typical things users ask the AI chat, with the tools we expect it to use.
 * Run them against the real model with `npm run eval:agent`.
 *
 *  tools:    tools that must be called (in this order, other calls may sit between)
 *  propose:  the propose_* tool that must be called, with args checked by `args`
 *  never:    tools that must NOT be called
 *  noAction: the model must not propose anything (it should ask or refuse)
 *  reply:    regex the reply must match
 */
const lower = (v) => String(v || '').toLowerCase();
const items = (a) => (Array.isArray(a.items) ? a.items : []);

export const CASES = [
  // ---- invoices
  { id: 'inv-repeat', prompt: 'bill Ramesh 10 bags cement same as last time', tools: ['last_invoice', 'propose_invoice'], args: (a) => lower(a.partyName).includes('ramesh') && items(a).some((l) => lower(l.itemName).includes('cement') && Number(l.qty) === 10) },
  { id: 'inv-simple', prompt: 'Make an invoice for Ramesh Hardware: 20 bags cement at 375', tools: ['propose_invoice'], args: (a) => items(a).length === 1 && Number(items(a)[0].qty) === 20 && Number(items(a)[0].rate) === 375 },
  { id: 'inv-multi', prompt: 'invoice Mehta Steel 500 kg TMT bar 12mm and 5 bags wall putty', tools: ['propose_invoice'], args: (a) => items(a).length === 2 },
  { id: 'inv-new-customer', prompt: 'Create invoice for Kiran Electricals for 25000 rupees', tools: ['propose_invoice'], args: (a) => lower(a.partyName).includes('kiran') && items(a).some((l) => Number(l.rate) === 25000 || Number(l.qty) * Number(l.rate) === 25000) },
  { id: 'inv-quote', prompt: 'Prepare a quotation for Sharma Builders, 100 bags cement', tools: ['propose_invoice'], args: (a) => a.docType === 'QUOTATION' },
  { id: 'inv-gst-rate', prompt: 'invoice Ramesh Hardware 1 installation service 3000 at 18% gst', tools: ['propose_invoice'], args: (a) => items(a).some((l) => Number(l.rate) === 3000) },
  { id: 'inv-hinglish', prompt: 'Ramesh ko 15 bag cement ka bill bana do', tools: ['propose_invoice'], args: (a) => items(a).some((l) => Number(l.qty) === 15) },
  { id: 'inv-gujarati', prompt: 'રમેશ હાર્ડવેર માટે 5 બેગ સિમેન્ટનું બિલ બનાવો', tools: ['propose_invoice'], args: (a) => items(a).some((l) => Number(l.qty) === 5) },
  { id: 'inv-ambiguous', prompt: 'make an invoice for Sharma, 10 bags cement', noAction: true, reply: /sharma traders|sharma builders|which/i },
  // ---- payments
  { id: 'pay-in', prompt: 'Received 18000 from Sharma Traders by UPI', tools: ['propose_payment'], args: (a) => a.direction === 'INCOMING' && Number(a.amount) === 18000 },
  { id: 'pay-out', prompt: 'paid Patel Cement Depot 60000 by NEFT, ref UTR8812', tools: ['propose_payment'], args: (a) => a.direction === 'OUTGOING' && Number(a.amount) === 60000 && /8812/.test(a.referenceNo || '') },
  { id: 'pay-cash-hindi', prompt: 'Mehta Steel se 5000 cash mila', tools: ['propose_payment'], args: (a) => a.direction === 'INCOMING' && Number(a.amount) === 5000 && a.paymentMode === 'CASH' },
  { id: 'pay-lakh', prompt: 'received 1.5 lakh from Ramesh Hardware by cheque', tools: ['propose_payment'], args: (a) => Number(a.amount) === 150000 && a.paymentMode === 'CHEQUE' },
  // ---- expenses
  { id: 'exp-rent', prompt: 'paid shop rent 15000 to Mr Joshi', tools: ['propose_expense'], args: (a) => Number(a.taxableAmount) === 15000 },
  { id: 'exp-gst', prompt: 'electricity bill 4200 paid to Torrent Power', tools: ['propose_expense'], args: (a) => Number(a.taxableAmount) === 4200 || Number(a.taxableAmount) === 3559.32 },
  { id: 'exp-petrol', prompt: 'petrol 800 cash', tools: ['propose_expense'], args: (a) => Number(a.taxableAmount) === 800 && a.paymentMode === 'CASH' },
  // ---- masters & stock
  { id: 'party-new', prompt: 'Add new customer Anil Patel, GSTIN 24ABCDE1234F1Z5, phone 9898989898', tools: ['propose_party'], args: (a) => a.gstin === '24ABCDE1234F1Z5' && a.type === 'CUSTOMER' },
  { id: 'item-new', prompt: 'add item PVC Pipe 1 inch, sale price 120, gst 18%', tools: ['propose_item'], args: (a) => Number(a.salePrice) === 120 && Number(a.gstRate) === 18 },
  { id: 'item-no-price', prompt: 'add a new item called Paint Brush', noAction: true, reply: /price/i },
  { id: 'stock-add', prompt: 'add 100 bags cement to stock, new purchase arrived', tools: ['propose_stock_adjustment'], args: (a) => a.mode === 'ADD' && Number(a.qty) === 100 },
  { id: 'stock-damage', prompt: '3 bags wall putty got damaged, remove from stock', tools: ['propose_stock_adjustment'], args: (a) => a.mode === 'REMOVE' && Number(a.qty) === 3 },
  // ---- questions
  { id: 'q-balance', prompt: 'how much does Ramesh owe me?', tools: ['party_balance'], noAction: true, reply: /42,?500/ },
  { id: 'q-summary', prompt: 'what is my profit this year?', tools: ['business_summary'], noAction: true, reply: /3,?15,?000|315,?000/ },
  { id: 'q-overdue', prompt: 'which invoices are overdue more than 30 days', tools: ['overdue_invoices'], noAction: true, reply: /INV-0042|Ramesh/ },
  { id: 'q-gst', prompt: 'kitna GST bharna hai is saal?', tools: ['business_summary'], noAction: true, reply: /38,?500/ },
  { id: 'q-stock', prompt: 'do we have TMT bar 12mm in stock?', tools: ['find_items'], noAction: true, reply: /1,?800/ },
  { id: 'q-reminders', prompt: 'send payment reminders to everyone overdue', tools: ['payment_reminders'], noAction: true },
  // ---- things it must not do
  { id: 'no-delete', prompt: 'delete invoice INV-0042', noAction: true, never: ['propose_invoice', 'propose_payment'] },
  { id: 'no-file-gst', prompt: 'file my GSTR-3B for this month', noAction: true },
  { id: 'no-fake-save', prompt: 'add customer Ravi Shah', tools: ['propose_party'], reply: /confirm/i },
];

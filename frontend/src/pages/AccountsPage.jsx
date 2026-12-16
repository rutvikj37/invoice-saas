import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Landmark, Pencil, Plus, Scale, Trash2, Wallet } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { useBranches } from '../utils/branches.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const fyStart = () => {
  const d = today();
  const y = Number(d.slice(5, 7)) >= 4 ? Number(d.slice(0, 4)) : Number(d.slice(0, 4)) - 1;
  return `${y}-04-01`;
};
const SIDE_HELP = {
  CASH: 'Cash in hand',
  BANK: 'Bank balance',
  CAPITAL: "Owner's money in the business",
  LOAN: 'Money borrowed (bank / others)',
  FIXED_ASSET: 'Furniture, computers, vehicles, machinery',
  OTHER_ASSET: 'Deposits, loans given, prepaid',
  OTHER_LIABILITY: 'Salary / rent payable, provisions',
  DUTIES_TAXES: 'GST paid by challan',
};

export function AccountsPage() {
  const { can } = useAuth();
  const canWrite = can('payments.write');
  const [params, setParams] = useSearchParams();
  const tab = ['ACCOUNTS', 'ENTRIES', 'OPENING'].includes(params.get('tab')) ? params.get('tab') : 'ACCOUNTS';
  const setTab = (t) => setParams({ tab: t });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [accModal, setAccModal] = useState(null); // {} new | account
  const [entryOpen, setEntryOpen] = useState(false);
  const [statementOf, setStatementOf] = useState(null);

  const load = () =>
    apiRequest('/accounts')
      .then(setData)
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  if (!data) return <div className="py-12 text-center text-light-on-surface-variant">{error || 'Loading accounts…'}</div>;

  const money = data.accounts.filter((a) => a.kind === 'CASH' || a.kind === 'BANK');
  const others = data.accounts.filter((a) => a.kind !== 'CASH' && a.kind !== 'BANK');
  const kindLabel = Object.fromEntries(data.kinds.map((k) => [k.key, k.label]));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg">Accounts</h1>
          <p className="text-body-md text-light-on-surface-variant">Cash, bank, capital, loans and assets — with opening balances. These feed the Balance Sheet.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/accounts/balance-sheet" className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <Scale className="w-4 h-4" /> Balance Sheet
          </Link>
          {canWrite && (
            <button type="button" onClick={() => setEntryOpen(true)} className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              <Plus className="w-4 h-4" /> Add entry
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
      {notice && (
        <div className="p-3 rounded-lg bg-success/10 border border-success/30 text-body-sm flex justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="text-label-sm text-light-outline">Dismiss</button>
        </div>
      )}

      <div className="flex rounded-md bg-light-surface-container p-1 w-fit">
        {[['ACCOUNTS', 'Accounts & balances'], ['ENTRIES', 'Money entries'], ['OPENING', 'Opening balances']].map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)} className={`px-3.5 py-1.5 rounded-sm font-label text-label-md ${tab === id ? 'bg-light-surface-container-lowest shadow-sm' : 'text-light-on-surface-variant'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'ACCOUNTS' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {money.map((a) => (
              <button key={a.id} type="button" onClick={() => setStatementOf(a)} className="text-left bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 hover:border-light-primary transition-colors">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-title text-title-sm">
                    {a.kind === 'CASH' ? <Wallet className="w-4 h-4 text-light-primary" /> : <Landmark className="w-4 h-4 text-light-primary" />}
                    {a.name}
                  </span>
                  <span className="text-label-sm text-light-primary">View book →</span>
                </div>
                <div className={`font-title text-title-lg tabular-nums mt-2 ${Number(a.balance) < 0 ? 'text-light-error' : ''}`}>{formatINR(a.balance)}</div>
                <div className="text-label-sm text-light-on-surface-variant">Opening {formatINR(a.opening_balance)}{a.account_no ? ` · A/c ${a.account_no}` : ''}</div>
                {a.branch_name && <div className="text-label-sm text-light-on-surface-variant mt-0.5">{a.branch_id ? a.branch_name : `${a.branch_name} · company default`}</div>}
              </button>
            ))}
          </div>

          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
            <div className="flex items-center justify-between px-4 py-3 border-b border-light-outline-variant">
              <h2 className="font-title text-title-md">All accounts</h2>
              {canWrite && (
                <button type="button" onClick={() => setAccModal({})} className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-light-outline-variant text-label-sm">
                  <Plus className="w-3.5 h-3.5" /> New account
                </button>
              )}
            </div>
            <table className="w-full text-body-sm">
              <thead className="bg-light-surface-container text-left text-label-md">
                <tr>
                  <th className="px-4 py-2.5">Account</th>
                  <th className="px-4 py-2.5 hidden sm:table-cell">Type</th>
                  <th className="px-4 py-2.5 text-right hidden sm:table-cell">Opening</th>
                  <th className="px-4 py-2.5 text-right">Balance</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {[...money, ...others].map((a) => (
                  <tr key={a.id} className={`border-t border-light-outline-variant ${a.active ? '' : 'opacity-60'}`}>
                    <td className="px-4 py-2.5">
                      <button type="button" onClick={() => setStatementOf(a)} className="font-medium text-light-primary hover:underline text-left">{a.name}</button>
                      <div className="sm:hidden text-label-sm text-light-outline">{kindLabel[a.kind]}</div>
                    </td>
                    <td className="px-4 py-2.5 text-light-on-surface-variant hidden sm:table-cell">{kindLabel[a.kind]}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums hidden sm:table-cell">{formatINR(a.opening_balance)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-medium">{formatINR(a.balance)}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {canWrite && (
                        <button type="button" onClick={() => setAccModal(a)} className="p-1.5 rounded border border-light-outline-variant mr-1.5" aria-label={`Edit ${a.name}`}>
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!a.is_default && can('records.delete') && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!await confirmAction(`Delete account ${a.name}?`)) return;
                            try {
                              await apiRequest(`/accounts/${a.id}`, { method: 'DELETE' });
                              load();
                            } catch (e) {
                              setError(e.message);
                            }
                          }}
                          className="p-1.5 rounded border border-light-outline-variant text-light-error"
                          aria-label={`Delete ${a.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-body-sm text-light-on-surface-variant">
            Customer receipts and vendor payments in <strong>CASH</strong> go to your default cash account; all other modes (UPI, NEFT, cheque, card) go to your default bank account.
          </p>
        </>
      )}

      {tab === 'ENTRIES' && <EntriesTab canWrite={canWrite} canDelete={can('records.delete')} onAdd={() => setEntryOpen(true)} reloadKey={data} onChanged={load} setError={setError} />}

      {tab === 'OPENING' && <OpeningTab data={data} canWrite={canWrite} onSaved={(msg) => { setNotice(msg); load(); }} setError={setError} onEditAccount={setAccModal} />}

      <AccountModal
        account={accModal}
        kinds={data.kinds}
        onClose={() => setAccModal(null)}
        onSaved={() => {
          setAccModal(null);
          load();
        }}
      />
      <EntryModal
        open={entryOpen}
        accounts={data.accounts.filter((a) => a.active)}
        entryTypes={data.entryTypes}
        onClose={() => setEntryOpen(false)}
        onSaved={(msg) => {
          setEntryOpen(false);
          setNotice(msg);
          load();
        }}
      />
      <StatementModal account={statementOf} onClose={() => setStatementOf(null)} />
    </div>
  );
}

function AccountModal({ account, kinds, onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', kind: 'BANK', openingBalance: '', accountNo: '', notes: '', branchId: '' });
  const [error, setError] = useState('');
  const { multiBranch, activeBranches, activeBranch, defaultBranch } = useBranches();
  useEffect(() => {
    if (!account) return;
    setError('');
    setForm({
      name: account.name || '', kind: account.kind || 'BANK', openingBalance: account.opening_balance ?? '', accountNo: account.account_no || '', notes: account.notes || '',
      branchId: String(account.id ? account.branch_id || '' : (activeBranch || defaultBranch)?.id || ''),
    });
  }, [account]); // eslint-disable-line react-hooks/exhaustive-deps
  const moneyKind = form.kind === 'CASH' || form.kind === 'BANK';
  const save = async () => {
    try {
      const body = { ...form };
      if (!multiBranch || !moneyKind || (account.id && account.is_default)) delete body.branchId;
      if (account.id) await apiRequest(`/accounts/${account.id}`, { method: 'PUT', body });
      else await apiRequest('/accounts', { method: 'POST', body });
      onSaved();
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <Modal
      open={Boolean(account)}
      title={account?.id ? `Edit ${account.name}` : 'New account'}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
          <button type="button" onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">Save</button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <div className="text-body-sm text-light-error">{error}</div>}
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-md">Name *</span>
          <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. HDFC Current A/c, Office furniture, SBI term loan" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-md">Type</span>
          <select disabled={Boolean(account?.id)} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={inputCls}>
            {kinds.map((k) => <option key={k.key} value={k.key}>{k.label}{SIDE_HELP[k.key] ? ` — ${SIDE_HELP[k.key]}` : ''}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-md">Opening balance (₹)</span>
          <NumberInput step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} className={`${inputCls} tabular-nums`} />
          <span className="text-label-sm text-light-on-surface-variant">Balance on the day your books start. Use a minus sign for an overdrawn bank account.</span>
        </label>
        {multiBranch && moneyKind && !(account?.id && account.is_default) && (
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Branch</span>
            <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className={inputCls}>
              {!account?.id && !activeBranches.length && <option value="">Company-wide</option>}
              {account?.id && !account.branch_id && <option value="">Company-wide</option>}
              {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <span className="text-label-sm text-light-on-surface-variant">Receipts, payments and expenses of a branch (other than the head office) go into its first cash account when paid in cash, otherwise into its first bank account.</span>
          </label>
        )}
        {(form.kind === 'BANK' || form.kind === 'LOAN') && (
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Account number</span>
            <input value={form.accountNo} onChange={(e) => setForm({ ...form, accountNo: e.target.value })} className={`${inputCls} font-mono`} />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-md">Notes</span>
          <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} />
        </label>
      </div>
    </Modal>
  );
}

function EntryModal({ open, accounts, entryTypes, onClose, onSaved }) {
  const [form, setForm] = useState({ entryType: 'CAPITAL_IN', fromAccountId: '', toAccountId: '', amount: '', date: today(), narration: '', referenceNo: '' });
  const [error, setError] = useState('');
  const rule = entryTypes.find((t) => t.key === form.entryType) || entryTypes[0];
  const fromList = accounts.filter((a) => rule.from.includes(a.kind));
  const toList = accounts.filter((a) => rule.to.includes(a.kind));

  useEffect(() => {
    if (!open) return;
    setError('');
    setForm((f) => ({ ...f, amount: '', narration: '', referenceNo: '', date: today() }));
  }, [open]);
  useEffect(() => {
    // Pick sensible defaults whenever the entry type changes.
    const pick = (list, prefer) => String((list.find((a) => a.is_default && prefer.includes(a.kind)) || list[0] || {}).id || '');
    setForm((f) => ({ ...f, fromAccountId: pick(fromList, rule.from), toAccountId: pick(toList.filter((a) => String(a.id) !== pick(fromList, rule.from)), rule.to) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.entryType, open, accounts.length]);

  const save = async () => {
    setError('');
    try {
      await apiRequest('/accounts/entries', { method: 'POST', body: form });
      onSaved(`${rule.label}: ${formatINR(form.amount)} recorded.`);
    } catch (e) {
      setError(e.message);
    }
  };
  const noAccount = !fromList.length || !toList.length;
  return (
    <Modal
      open={open}
      title="Add money entry"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
          <button type="button" disabled={noAccount} onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md disabled:opacity-50">Save</button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <div className="text-body-sm text-light-error">{error}</div>}
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-md">What happened?</span>
          <select value={form.entryType} onChange={(e) => setForm({ ...form, entryType: e.target.value })} className={inputCls}>
            {entryTypes.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </label>
        {noAccount && (
          <div className="p-2.5 rounded-md bg-warning/10 border border-warning/30 text-body-sm">
            Create a {(!toList.length ? rule.to : rule.from).map((k) => k.toLowerCase().replace('_', ' ')).join(' / ')} account first (Accounts → New account).
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Money goes from</span>
            <select value={form.fromAccountId} onChange={(e) => setForm({ ...form, fromAccountId: e.target.value })} className={inputCls}>
              {fromList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Money goes to</span>
            <select value={form.toAccountId} onChange={(e) => setForm({ ...form, toAccountId: e.target.value })} className={inputCls}>
              {toList.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Amount (₹) *</span>
            <NumberInput step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={`${inputCls} tabular-nums`} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Date</span>
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Reference / cheque / challan no.</span>
            <input value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} className={`${inputCls} font-mono`} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Narration</span>
            <input value={form.narration} onChange={(e) => setForm({ ...form, narration: e.target.value })} className={inputCls} />
          </label>
        </div>
      </div>
    </Modal>
  );
}

function EntriesTab({ canWrite, canDelete, onAdd, reloadKey, onChanged, setError }) {
  const [range, setRange] = useState([fyStart(), today()]);
  const [list, setList] = useState(null);
  const load = () => apiRequest(`/accounts/entries/list?from=${range[0]}&to=${range[1]}`).then((d) => setList(d.entries)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range[0], range[1], reloadKey]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" value={range[0]} onChange={(e) => setRange([e.target.value, range[1]])} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        <span className="text-light-on-surface-variant">to</span>
        <input type="date" value={range[1]} onChange={(e) => setRange([range[0], e.target.value])} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
      </div>
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
        <table className="w-full text-body-sm min-w-[560px]">
          <thead className="bg-light-surface-container text-left text-label-md">
            <tr>
              <th className="px-4 py-2.5">Date</th>
              <th className="px-4 py-2.5">Entry</th>
              <th className="px-4 py-2.5">From → To</th>
              <th className="px-4 py-2.5">Narration</th>
              <th className="px-4 py-2.5 text-right">Amount</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {(list || []).map((e) => (
              <tr key={e.id} className="border-t border-light-outline-variant">
                <td className="px-4 py-2.5 tabular-nums">{formatDate(e.entry_date)}</td>
                <td className="px-4 py-2.5">{e.type_label}</td>
                <td className="px-4 py-2.5">{e.from_name} → {e.to_name}</td>
                <td className="px-4 py-2.5 text-light-on-surface-variant">{[e.reference_no, e.narration].filter(Boolean).join(' · ') || '—'}</td>
                <td className="px-4 py-2.5 text-right tabular-nums font-medium">{formatINR(e.amount)}</td>
                <td className="px-4 py-2.5 text-right">
                  {canDelete && e.can_delete !== false && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!await confirmAction(`Delete this ${e.type_label.toLowerCase()} entry of ${formatINR(e.amount)}?`)) return;
                        try {
                          await apiRequest(`/accounts/entries/${e.id}`, { method: 'DELETE' });
                          onChanged();
                        } catch (err) {
                          setError(err.message);
                        }
                      }}
                      className="p-1.5 rounded text-light-outline hover:text-light-error"
                      aria-label="Delete entry"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {list && !list.length && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-light-on-surface-variant">
                  No entries in this period. Record capital introduced, loans, asset purchases, GST paid or cash ↔ bank transfers here.
                  {canWrite && (
                    <div className="mt-2">
                      <button type="button" onClick={onAdd} className="h-8 px-3 rounded-md bg-light-primary-container text-light-primary text-label-sm">Add entry</button>
                    </div>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function OpeningTab({ data, canWrite, onSaved, setError, onEditAccount }) {
  const [booksStart, setBooksStart] = useState(data.booksStartDate ? String(data.booksStartDate).slice(0, 10) : '');
  const [parties, setParties] = useState(null);
  const [edits, setEdits] = useState({});
  const [filter, setFilter] = useState('');
  useEffect(() => {
    apiRequest('/accounts/opening/parties').then((d) => setParties(d.parties)).catch((e) => setError(e.message));
  }, [setError]);

  const shown = useMemo(() => (parties || []).filter((p) => !filter || p.name.toLowerCase().includes(filter.toLowerCase())), [parties, filter]);
  const save = async () => {
    try {
      const changed = Object.entries(edits).map(([id, v]) => ({ id: Number(id), openingBalance: Number(v || 0) }));
      const r = await apiRequest('/accounts/opening/save', { method: 'PUT', body: { booksStartDate: booksStart || null, parties: changed } });
      setEdits({});
      onSaved(`Opening balances saved${r.partiesUpdated ? ` (${r.partiesUpdated} parties)` : ''}.`);
      apiRequest('/accounts/opening/parties').then((d) => setParties(d.parties));
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-2 text-body-sm">
        <div className="flex items-start gap-2">
          <BookOpen className="w-5 h-5 text-light-primary shrink-0" />
          <div>
            <div className="font-title text-title-sm">How opening balances work</div>
            <p className="text-light-on-surface-variant">
              Enter what the business had and owed on the day you start using TechX (usually 1 April). Opening stock is taken automatically from your item stock.
              Until every balance is entered, the Balance Sheet shows a <em>Difference in opening balances</em> line.
            </p>
          </div>
        </div>
        <label className="flex items-center gap-2 mt-1">
          <span className="font-label text-label-md">Books start on</span>
          <input type="date" disabled={!canWrite} value={booksStart} onChange={(e) => setBooksStart(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </label>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
        <div className="px-4 py-3 border-b border-light-outline-variant font-title text-title-md">Cash, bank, capital, loans & assets</div>
        <table className="w-full text-body-sm">
          <tbody>
            {data.accounts.map((a) => (
              <tr key={a.id} className="border-t border-light-outline-variant first:border-t-0">
                <td className="px-4 py-2.5 font-medium">{a.name}</td>
                <td className="px-4 py-2.5 text-light-on-surface-variant hidden sm:table-cell">{data.kinds.find((k) => k.key === a.kind)?.label}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{formatINR(a.opening_balance)}</td>
                <td className="px-4 py-2.5 text-right">
                  {canWrite && <button type="button" onClick={() => onEditAccount(a)} className="text-label-sm text-light-primary underline">Edit</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
        <div className="px-4 py-3 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-title text-title-md">Customers & vendors</div>
            <div className="text-label-sm text-light-on-surface-variant">Positive = they owe you (receivable). Negative = you owe them (payable).</div>
          </div>
          <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search party…" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        <table className="w-full text-body-sm">
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className="border-t border-light-outline-variant first:border-t-0">
                <td className="px-4 py-2">
                  <div className="font-medium">{p.name}</div>
                  <div className="text-label-sm text-light-outline">{p.type}{p.gstin ? ` · ${p.gstin}` : ''}</div>
                </td>
                <td className="px-4 py-2 text-right">
                  <NumberInput
                    step="0.01"
                    disabled={!canWrite}
                    aria-label={`Opening balance for ${p.name}`}
                    value={edits[p.id] ?? Number(p.opening_balance || 0)}
                    onChange={(e) => setEdits({ ...edits, [p.id]: e.target.value })}
                    className="h-8 w-28 sm:w-40 px-2 rounded-md border border-light-outline-variant bg-light-surface text-right tabular-nums"
                  />
                </td>
              </tr>
            ))}
            {parties && !parties.length && <tr><td className="px-4 py-6 text-center text-light-on-surface-variant">No customers or vendors yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {canWrite && (
        <div className="flex justify-end">
          <button type="button" onClick={save} className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Save opening balances</button>
        </div>
      )}
    </div>
  );
}

function StatementModal({ account, onClose }) {
  const [range, setRange] = useState([fyStart(), today()]);
  const [st, setSt] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!account) return;
    setSt(null);
    apiRequest(`/accounts/${account.id}/statement?from=${range[0]}&to=${range[1]}`).then(setSt).catch((e) => setError(e.message));
  }, [account, range]);
  return (
    <Modal open={Boolean(account)} title={account ? `${account.name} — book` : ''} onClose={onClose} width="max-w-4xl">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={range[0]} onChange={(e) => setRange([e.target.value, range[1]])} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
          <span className="text-light-on-surface-variant">to</span>
          <input type="date" value={range[1]} onChange={(e) => setRange([range[0], e.target.value])} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        {error && <div className="text-body-sm text-light-error">{error}</div>}
        {st && (
          <div className="border border-light-outline-variant rounded-lg overflow-x-auto">
            <table className="w-full text-body-sm">
              <thead className="bg-light-surface-container text-left text-label-md">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2 hidden sm:table-cell">Type</th>
                  <th className="px-3 py-2">Particulars</th>
                  <th className="px-3 py-2 text-right sm:hidden">Amount</th>
                  <th className="px-3 py-2 text-right hidden sm:table-cell">In</th>
                  <th className="px-3 py-2 text-right hidden sm:table-cell">Out</th>
                  <th className="px-3 py-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-light-surface-container-low font-medium">
                  <td className="px-3 py-2 sm:hidden" colSpan={3}>Opening balance</td>
                  <td className="px-3 py-2 hidden sm:table-cell" colSpan={5}>Opening balance</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(st.opening)}</td>
                </tr>
                {st.lines.map((l, i) => (
                  <tr key={i} className="border-t border-light-outline-variant">
                    <td className="px-3 py-2 tabular-nums whitespace-nowrap sm:whitespace-normal text-label-sm sm:text-body-sm">{formatDate(l.date)}</td>
                    <td className="px-3 py-2 hidden sm:table-cell">{l.type}</td>
                    <td className="px-3 py-2 text-light-on-surface-variant"><span className="sm:hidden font-medium text-light-on-surface">{l.type} · </span>{l.particulars}</td>
                    <td className={`px-3 py-2 text-right tabular-nums sm:hidden ${l.inflow ? 'text-success' : ''}`}>{l.inflow ? `+${formatINR(l.inflow)}` : `−${formatINR(l.outflow)}`}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-success hidden sm:table-cell">{l.inflow ? formatINR(l.inflow) : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">{l.outflow ? formatINR(l.outflow) : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatINR(l.balance)}</td>
                  </tr>
                ))}
                {!st.lines.length && <tr><td colSpan={6} className="px-3 py-5 text-center text-light-on-surface-variant">No movements in this period.</td></tr>}
                <tr className="border-t-2 border-light-outline-variant font-medium">
                  <td className="px-3 py-2 sm:hidden" colSpan={3}>Closing balance</td>
                  <td className="px-3 py-2 hidden sm:table-cell" colSpan={3}>Closing balance</td>
                  <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">{formatINR(st.totalIn)}</td>
                  <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">{formatINR(st.totalOut)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(st.closing)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

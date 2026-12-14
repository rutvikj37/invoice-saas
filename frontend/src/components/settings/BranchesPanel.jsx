import React, { useEffect, useState } from 'react';
import { GitBranch, Pencil, Plus, Star, Trash2, X } from 'lucide-react';
import { apiRequest, getActiveBranchId, setActiveBranchId } from '../../api/client.js';
import { confirmAction, loadError, toast } from '../ui/feedback.jsx';
import { INDIAN_STATES } from '../../utils/format.js';
import { refreshBranches } from '../../utils/branches.js';

const EMPTY = {
  name: '', code: '', address: '', address_line2: '', city: '', pincode: '', state_code: '', gstin: '',
  phone: '', email: '', bank_name: '', bank_branch: '', bank_account_no: '', bank_ifsc: '', upi_id: '',
  invoice_terms: '', quotation_terms: '', invoice_template: '', default_payment_terms: '', sender_name: '',
  approval_limit: '', discount_limit_pct: '',
};

function BranchForm({ company, initial, onCancel, onSaved, fieldCls, labelCls }) {
  const [form, setForm] = useState(() => ({ ...EMPTY, state_code: company?.state_code || '', ...initial }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isEdit = Boolean(initial?.id);
  const isHo = Number(initial?.is_default) === 1;
  // Its own GSTIN means its own address on tax invoices.
  const needsAddress = !isHo && !!String(form.gstin || '').trim() && String(form.gstin).trim().toUpperCase() !== String(company?.gstin || '').toUpperCase();
  const otherState = form.state_code && company?.state_code && String(form.state_code).padStart(2, '0') !== String(company.state_code).padStart(2, '0');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const body = {};
      for (const k of Object.keys(EMPTY)) body[k] = form[k] ?? '';
      for (const k of ['approval_limit', 'discount_limit_pct']) body[k] = form[k] === '' || form[k] === null ? 0 : Number(form[k]);
      body.code = String(body.code || '').toUpperCase();
      const res = isEdit
        ? await apiRequest(`/company/branches/${initial.id}`, { method: 'PUT', body })
        : await apiRequest('/company/branches', { method: 'POST', body });
      toast(isEdit ? 'Branch saved' : `Branch ${res.branch.name} added`);
      onSaved(res.branch);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const field = (k, label, props = {}) => (
    <label className="flex flex-col gap-1.5">
      <span className={labelCls}>{label}</span>
      <input type="text" value={form[k] || ''} onChange={set(k)} className={fieldCls} {...props} />
    </label>
  );

  return (
    <form onSubmit={submit} className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[14px] font-semibold text-light-on-surface">{isEdit ? `Edit ${initial.name}` : 'New branch'}</h3>
        <button type="button" onClick={onCancel} className="p-1.5 rounded-md hover:bg-light-surface-container" aria-label="Close">
          <X className="w-4 h-4 text-light-outline" />
        </button>
      </div>
      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[12.5px]">{error}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="sm:col-span-2">{field('name', 'Branch name *', { placeholder: 'e.g. Pune Warehouse', required: true, maxLength: 120 })}</div>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>Short code *</span>
          <input
            type="text"
            value={form.code || ''}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })}
            placeholder="PUN"
            maxLength={10}
            required
            className={`${fieldCls} font-mono uppercase`}
          />
        </label>
      </div>
      <p className="text-[12px] text-light-outline -mt-2">
        The code goes in front of this branch's document numbers{form.code && !isHo ? `, e.g. ${form.code}/${(company?.invoice_prefix || 'TX/{FY}/').replace(/\{FY\}/gi, String(company?.financial_year || '').replace(/^FY\s*/i, ''))}001` : ''}.
        {isHo && ' The head office keeps your current numbering.'}
      </p>

      <div className="text-[11px] font-semibold uppercase tracking-wide text-light-outline pt-1">Address & GST</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {field('address', `Address line 1${needsAddress ? ' *' : ''}`, { required: needsAddress })}
        {field('address_line2', 'Address line 2')}
        {field('city', `City${needsAddress ? ' *' : ''}`, { required: needsAddress })}
        {field('pincode', `Pincode${needsAddress ? ' *' : ''}`, { inputMode: 'numeric', maxLength: 6, required: needsAddress, pattern: '\\d{6}' })}
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>State</span>
          <select value={form.state_code || ''} onChange={set('state_code')} className={fieldCls}>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>{s.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>GSTIN {otherState ? '*' : ''}</span>
          <input
            type="text"
            value={form.gstin || ''}
            onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
            placeholder={otherState ? 'GSTIN registered in this state' : `Leave empty to use ${company?.gstin || 'the company GSTIN'}`}
            maxLength={15}
            className={`${fieldCls} font-mono`}
          />
        </label>
      </div>
      {otherState && (
        <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 -mt-1">
          This branch is in a different state from your company, so it needs its own GST registration. Invoices from it will use this GSTIN, and GST is worked out from this branch's state.
        </p>
      )}

      <div className="text-[11px] font-semibold uppercase tracking-wide text-light-outline pt-1">Contact</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {field('phone', 'Phone', { inputMode: 'tel' })}
        {field('email', 'Email', { type: 'email' })}
      </div>

      <div className="text-[11px] font-semibold uppercase tracking-wide text-light-outline pt-1">Bank account (optional)</div>
      <p className="text-[12px] text-light-outline -mt-2">Leave empty to print the company's bank details on this branch's invoices.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {field('bank_name', 'Bank name')}
        {field('bank_branch', 'Bank branch')}
        {field('bank_account_no', 'Account number')}
        {field('bank_ifsc', 'IFSC', { maxLength: 11 })}
        {field('upi_id', 'UPI ID')}
      </div>

      {!isHo && (
        <>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-light-outline pt-1">Documents (optional)</div>
          <p className="text-[12px] text-light-outline -mt-2">Leave empty to use the company's settings on this branch's documents.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="flex flex-col gap-1.5">
              <span className={labelCls}>Invoice template</span>
              <select value={form.invoice_template || ''} onChange={set('invoice_template')} className={fieldCls}>
                <option value="">Company default</option>
                <option value="MODERN">Modern</option>
                <option value="CLASSIC">Classic</option>
                <option value="COMPACT">Compact</option>
              </select>
            </label>
            {field('default_payment_terms', 'Payment terms', { placeholder: 'e.g. Net 30 Days', maxLength: 60 })}
            {field('sender_name', 'Email sender name', { placeholder: 'e.g. Acme Pune', maxLength: 120 })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="flex flex-col gap-1.5">
              <span className={labelCls}>Invoice terms</span>
              <textarea rows={3} value={form.invoice_terms || ''} onChange={set('invoice_terms')} className={`${fieldCls} h-auto py-2`} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={labelCls}>Quotation terms</span>
              <textarea rows={3} value={form.quotation_terms || ''} onChange={set('quotation_terms')} className={`${fieldCls} h-auto py-2`} />
            </label>
          </div>
        </>
      )}

      <div className="text-[11px] font-semibold uppercase tracking-wide text-light-outline pt-1">Approvals</div>
      <p className="text-[12px] text-light-outline -mt-2">
        When an accountant or staff member finalizes an invoice above these limits, it waits for an owner, admin or branch manager to approve it. 0 = no limit.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {field('approval_limit', 'Invoice amount above (₹)', { type: 'number', min: 0, step: 'any', inputMode: 'decimal' })}
        {field('discount_limit_pct', 'Discount above (%)', { type: 'number', min: 0, max: 100, step: 'any', inputMode: 'decimal' })}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="h-9 px-4 rounded-lg border border-light-outline-variant text-[13px] font-medium">Cancel</button>
        <button type="submit" disabled={saving} className="h-9 px-4 rounded-lg bg-brand-crimson text-white text-[13px] font-semibold disabled:opacity-60">
          {saving ? 'Saving…' : isEdit ? 'Save branch' : 'Add branch'}
        </button>
      </div>
    </form>
  );
}

export function BranchesPanel({ company, fieldCls, labelCls }) {
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // null | {} (new) | branch
  const [limit, setLimit] = useState(0); // branches allowed by the plan, 0 = unlimited

  const load = async () => {
    try {
      const res = await apiRequest('/company/branches');
      setBranches(res.branches || []);
      setLimit(Number(res.limit || 0));
    } catch (err) {
      loadError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const changed = async () => {
    setEditing(null);
    await load();
    refreshBranches();
  };

  const toggle = async (b) => {
    const turningOff = Number(b.is_active) === 1;
    if (turningOff && !(await confirmAction(`Switch off ${b.name}? It won't be offered for new documents. Its existing documents stay as they are.`, { confirmLabel: 'Switch off' }))) return;
    try {
      await apiRequest(`/company/branches/${b.id}/active`, { method: 'PATCH', body: { active: !turningOff } });
      if (turningOff && String(getActiveBranchId()) === String(b.id)) setActiveBranchId('all');
      toast(turningOff ? `${b.name} switched off` : `${b.name} switched on`);
      changed();
    } catch (err) {
      loadError(err);
    }
  };

  const makeDefault = async (b) => {
    if (!(await confirmAction(`Make ${b.name} the head office? New documents go here when no branch is picked, and it will use your company's main numbering (without a code).`, { confirmLabel: 'Make head office', danger: false }))) return;
    try {
      await apiRequest(`/company/branches/${b.id}/make-default`, { method: 'POST' });
      toast(`${b.name} is now the head office`);
      changed();
    } catch (err) {
      loadError(err);
    }
  };

  const remove = async (b) => {
    if (!(await confirmAction(`Delete ${b.name}? This can't be undone.`, { confirmLabel: 'Delete', danger: true }))) return;
    try {
      await apiRequest(`/company/branches/${b.id}`, { method: 'DELETE' });
      if (String(getActiveBranchId()) === String(b.id)) setActiveBranchId('all');
      toast(`${b.name} deleted`);
      changed();
    } catch (err) {
      loadError(err);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-light-on-surface">Branches</h2>
            <p className="text-[12.5px] text-light-outline mt-0.5 max-w-xl">
              Run several shops, offices or warehouses under one company. Customers and items are shared; each branch has its own address, GSTIN, bank account and invoice numbers.
            </p>
            {limit > 0 && (
              <p className={`text-[12px] mt-1 ${branches.length >= limit ? 'text-amber-700' : 'text-light-outline'}`}>
                {branches.length} of {limit} branch{limit === 1 ? '' : 'es'} on your plan{branches.length >= limit ? ' — upgrade in Billing to add more.' : '.'}
              </p>
            )}
          </div>
          {!editing && (
            <button
              type="button"
              onClick={() => setEditing({})}
              className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-brand-crimson text-white text-[13px] font-semibold"
            >
              <Plus className="w-4 h-4" /> Add branch
            </button>
          )}
        </div>
      </div>

      {editing && (
        <BranchForm
          key={editing.id || 'new'}
          company={company}
          initial={editing}
          onCancel={() => setEditing(null)}
          onSaved={changed}
          fieldCls={fieldCls}
          labelCls={labelCls}
        />
      )}

      {loading ? (
        <div className="text-[13px] text-light-outline px-1">Loading branches…</div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {branches.map((b) => {
            const ho = Number(b.is_default) === 1;
            const active = Number(b.is_active) === 1;
            return (
              <div
                key={b.id}
                className={`bg-light-surface-container-lowest border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3 ${active ? 'border-light-outline-variant/90' : 'border-dashed border-light-outline-variant opacity-70'}`}
              >
                <div className="w-9 h-9 rounded-lg bg-light-surface-container flex items-center justify-center shrink-0">
                  <GitBranch className="w-4 h-4 text-light-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-semibold text-light-on-surface">{b.name}</span>
                    <span className="font-mono text-[11.5px] px-1.5 py-0.5 rounded bg-light-surface-container text-light-on-surface-variant">{b.code}</span>
                    {ho && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">Head office</span>}
                    {!active && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-light-surface-container text-light-outline">Off</span>}
                  </div>
                  <div className="text-[12px] text-light-on-surface-variant mt-0.5 truncate">
                    {[b.city, b.state_name].filter(Boolean).join(', ') || 'No address yet'}
                    {b.gstin ? ` · GSTIN ${b.gstin}` : company?.gstin ? ' · Company GSTIN' : ''}
                    {` · ${b.document_count || 0} document${Number(b.document_count) === 1 ? '' : 's'}`}
                  </div>
                  {b.sample_numbers?.[0] && (
                    <div className="text-[11.5px] text-light-outline mt-0.5">
                      Next invoice looks like <span className="font-mono">{b.sample_numbers[0].example}</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button type="button" onClick={() => setEditing(b)} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-light-outline-variant text-[12.5px] font-medium hover:bg-light-surface-container">
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </button>
                  {!ho && active && (
                    <button type="button" onClick={() => makeDefault(b)} title="Make head office" className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-light-outline-variant text-[12.5px] font-medium hover:bg-light-surface-container">
                      <Star className="w-3.5 h-3.5" /> Head office
                    </button>
                  )}
                  {!ho && (
                    <button type="button" onClick={() => toggle(b)} className="h-8 px-2.5 rounded-lg border border-light-outline-variant text-[12.5px] font-medium hover:bg-light-surface-container">
                      {active ? 'Switch off' : 'Switch on'}
                    </button>
                  )}
                  {!ho && !Number(b.document_count) && (
                    <button type="button" onClick={() => remove(b)} title="Delete branch" aria-label={`Delete ${b.name}`} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-light-outline-variant text-red-700 hover:bg-red-50">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

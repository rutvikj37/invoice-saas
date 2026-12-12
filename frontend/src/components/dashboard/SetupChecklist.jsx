import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { companyGstStatus } from '../../utils/docTypes.js';

/** "Finish your setup" card: the optional details skipped during the short onboarding. */
export function SetupChecklist({ company, hasInvoices }) {
  const storageKey = `setupChecklistHidden:${company?.id}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(storageKey) === '1');
  if (!company || hidden) return null;

  const registered = companyGstStatus(company) !== 'UNREGISTERED';
  const items = [
    { label: 'Business name and state', done: true },
    registered && { label: 'Add your GSTIN', done: Boolean(company.gstin), to: '/settings?tab=PROFILE' },
    !registered && { label: 'Got GST? Switch to With GST', done: false, optional: true, to: '/settings?tab=PROFILE' },
    { label: 'Add business address', done: Boolean(company.address), to: '/settings?tab=PROFILE' },
    { label: 'Add bank account or UPI ID', done: Boolean(company.bank_account_no || company.upi_id), to: '/settings?tab=BANK' },
    { label: 'Upload your logo', done: Boolean(company.logo_url), to: '/settings?tab=DESIGN' },
    { label: 'Check invoice numbering', done: Number(company.next_invoice_seq || 0) !== 1001 || hasInvoices, to: '/settings?tab=NUMBERING' },
    { label: 'Create your first invoice', done: Boolean(hasInvoices), to: '/sales/new' },
  ].filter(Boolean);

  const required = items.filter((i) => !i.optional);
  const doneCount = required.filter((i) => i.done).length;
  if (doneCount === required.length) return null;
  const pct = Math.round((doneCount / required.length) * 100);

  const hide = () => {
    localStorage.setItem(storageKey, '1');
    setHidden(true);
  };

  return (
    <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-title text-title-md">Finish setting up your business</h2>
          <p className="text-body-sm text-light-on-surface-variant">{doneCount} of {required.length} done</p>
        </div>
        <button type="button" onClick={hide} aria-label="Hide checklist" className="p-1 rounded hover:bg-light-surface-container text-light-on-surface-variant">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="h-1.5 rounded-full bg-light-surface-container overflow-hidden">
        <div className="h-full bg-light-primary" style={{ width: `${pct}%` }} />
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map((item) => (
          <li key={item.label}>
            {item.done || !item.to ? (
              <span className="flex items-center gap-2 text-body-md text-light-on-surface-variant line-through">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                {item.label}
              </span>
            ) : (
              <Link to={item.to} className="flex items-center gap-2 text-body-md text-light-primary hover:underline">
                <Circle className="w-4 h-4 shrink-0" />
                {item.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

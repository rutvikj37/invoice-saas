import React, { useState } from 'react';
import { needsOnboarding } from '../utils/onboarding.js';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, BadgeCheck, CheckCircle2, FileText, ReceiptIndianRupee } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { INDIAN_STATES } from '../utils/format.js';
import { companyGstStatus } from '../utils/docTypes.js';

export function OnboardingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isNewCompany = searchParams.get('new') === '1';
  const { user, company: activeCompany, setCompany, switchCompany } = useAuth();
  // When adding another company, start from a blank profile.
  const company = isNewCompany ? null : activeCompany;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    legalName: company?.legal_name || '',
    businessType: company?.business_type || 'Private Limited (Pvt Ltd)',
    email: company?.email || user?.email || '',
    phone: company?.phone || user?.phone || '',
    gstRegType: company ? companyGstStatus(company) : 'REGULAR',
    gstin: company?.gstin || '',
    stateCode: company?.state_code || '27',
    address: company?.address || '',
    pincode: company?.pincode || '',
    financialYear: company?.financial_year || (() => {
      const d = new Date(Date.now() + 330 * 60000);
      const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
      return `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;
    })(),
    invoicePrefix: company?.invoice_prefix || 'INV/{FY}/',
    nextInvoiceSeq: company?.next_invoice_seq || 1001,
    defaultPaymentTerms: company?.default_payment_terms || 'Net 15 Days',
    priceMode: company?.price_mode || 'EXCLUSIVE',
    bankName: company?.bank_name || '',
    bankAccountNo: company?.bank_account_no || '',
    bankIfsc: company?.bank_ifsc || '',
    upiId: company?.upi_id || '',
    invoiceTemplate: company?.invoice_template || 'MODERN',
  });

  const isRegistered = form.gstRegType !== 'UNREGISTERED';

  const validate = () => {
    if (!String(form.legalName || '').trim()) return 'Business name is required.';
    if (!form.stateCode) return 'State is required.';
    const g = String(form.gstin || '').trim();
    if (isRegistered && g && !/^[0-9]{2}[A-Z0-9]{13}$/.test(g)) return 'GSTIN must be 15 characters, e.g. 27ABCDE1234F1Z5.';
    if (form.pincode && !/^[1-9][0-9]{5}$/.test(String(form.pincode))) return 'PIN code must be 6 digits.';
    return '';
  };

  const handleFinish = async (e) => {
    e?.preventDefault();
    const msg = validate();
    if (msg) {
      setError(msg);
      return;
    }
    setError('');
    setSaving(true);
    try {
      const res = await apiRequest('/company/onboarding', {
        method: 'POST',
        body: { ...form, gstin: isRegistered ? form.gstin : '', createNew: isNewCompany },
      });
      if (isNewCompany) {
        await switchCompany(res.company.id);
      } else {
        setCompany(res.company);
      }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const fieldCls = 'h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface';
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    if (error) setError('');
  };
  // Signed-in user with a company that is not set up yet (e.g. right after payment): no way to skip.
  const canLeave = isNewCompany || !needsOnboarding(activeCompany);

  const gstOptions = [
    { value: 'REGULAR', title: 'With GST', hint: 'I have a GSTIN and charge GST', icon: BadgeCheck },
    { value: 'UNREGISTERED', title: 'Without GST', hint: 'Not registered, bill of supply', icon: FileText },
  ];
  // Composition is set later in Settings; here it counts as "With GST".
  const gstChoice = isRegistered ? 'REGULAR' : 'UNREGISTERED';
  const chooseGst = (value) => {
    if (value === 'REGULAR') set({ gstRegType: form.gstRegType === 'COMPOSITION' ? 'COMPOSITION' : 'REGULAR' });
    else set({ gstRegType: 'UNREGISTERED' });
  };
  const labelCls = 'font-label text-label-md text-light-on-surface';
  const inputCls = `${fieldCls} h-11 w-full focus:outline-none focus:ring-2 focus:ring-light-primary/30 focus:border-light-primary transition`;

  return (
    <div className="min-h-screen bg-gradient-to-b from-light-primary-container/40 via-light-surface to-light-surface px-4 py-10 sm:py-14">
      <div className="max-w-lg mx-auto flex flex-col gap-6">
        <div className="flex flex-col items-center text-center gap-3 relative">
          {canLeave && (
            <button type="button" onClick={() => navigate('/dashboard')} className="absolute right-0 top-0 text-label-md text-light-primary hover:underline">
              {isNewCompany ? 'Cancel' : 'Back to dashboard'}
            </button>
          )}
          <span className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-light-primary text-light-on-primary shadow-sm">
            <ReceiptIndianRupee className="w-6 h-6" />
          </span>
          <div>
            <h1 className="font-headline text-headline-md text-light-on-surface">{isNewCompany ? 'Add another company' : 'Set up your business'}</h1>
            <p className="mt-1 text-body-md text-light-on-surface-variant">Just the basics. Takes under a minute, and you can change it anytime.</p>
          </div>
        </div>

        <form onSubmit={handleFinish} noValidate className="bg-light-surface-container-lowest border border-light-outline-variant rounded-2xl shadow-sm p-6 sm:p-8 flex flex-col gap-5">
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>
          )}

          <label className="flex flex-col gap-1.5">
            <span className={labelCls}>Business name <span className="text-light-error">*</span></span>
            <input
              type="text"
              autoFocus
              value={form.legalName}
              onChange={(e) => set({ legalName: e.target.value })}
              placeholder="e.g. Sharma Traders Pvt Ltd"
              className={inputCls}
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <span className={labelCls}>Is your business GST-registered? <span className="text-light-error">*</span></span>
            <div role="radiogroup" className="grid grid-cols-2 gap-3">
              {gstOptions.map(({ value, title, hint, icon: Icon }) => {
                const active = gstChoice === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => chooseGst(value)}
                    className={`relative text-left p-4 rounded-xl border-2 transition ${
                      active
                        ? 'border-light-primary bg-light-primary-container/40'
                        : 'border-light-outline-variant hover:border-light-primary/50'
                    }`}
                  >
                    {active && <CheckCircle2 className="absolute top-3 right-3 w-5 h-5 text-light-primary" />}
                    <Icon className={`w-5 h-5 mb-2 ${active ? 'text-light-primary' : 'text-light-on-surface-variant'}`} />
                    <div className="font-label text-label-lg text-light-on-surface">{title}</div>
                    <div className="text-body-sm text-light-on-surface-variant">{hint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {!isRegistered && (
            <p className="-mt-2 text-body-sm text-light-on-surface-variant">
              Getting GST later? Switch to "With GST" and add your GSTIN anytime from Settings → Company profile.
            </p>
          )}

          {isRegistered && (
            <label className="flex flex-col gap-1.5">
              <span className={labelCls}>GSTIN <span className="font-normal text-light-on-surface-variant">(optional)</span></span>
              <input
                type="text"
                maxLength={15}
                value={form.gstin}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase().replace(/\s/g, '');
                  const sc = /^\d{2}/.test(val) ? val.slice(0, 2) : form.stateCode;
                  set({ gstin: val, stateCode: sc });
                }}
                placeholder="27ABCDE1234F1Z5"
                className={`${inputCls} font-mono tracking-wider uppercase`}
              />
              <span className="text-body-sm text-light-on-surface-variant">We fill in your state from the GSTIN.</span>
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className={labelCls}>State <span className="text-light-error">*</span></span>
            <select value={form.stateCode} onChange={(e) => set({ stateCode: e.target.value })} className={inputCls}>
              {INDIAN_STATES.map((s) => (
                <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1.5">
            <div className="grid grid-cols-3 gap-3">
              <label className="col-span-2 flex flex-col gap-1.5">
                <span className={labelCls}>Address <span className="font-normal text-light-on-surface-variant">(optional)</span></span>
                <input type="text" value={form.address} onChange={(e) => set({ address: e.target.value })} placeholder="12, MG Road, Pune" className={inputCls} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelCls}>PIN code</span>
                <input type="text" inputMode="numeric" maxLength={6} value={form.pincode} onChange={(e) => set({ pincode: e.target.value.replace(/\D/g, '') })} placeholder="411001" className={inputCls} />
              </label>
            </div>
            <span className="text-body-sm text-light-on-surface-variant">Printed on your invoices.</span>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="h-12 mt-1 inline-flex items-center justify-center gap-2 rounded-xl bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg shadow-sm transition disabled:opacity-60"
          >
            {saving ? 'Setting up your business...' : isNewCompany ? 'Create company' : 'Continue to dashboard'}
            {!saving && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>

        <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-body-sm text-light-on-surface-variant">
          {['Chart of accounts', 'GST rates', 'Invoice numbering', 'Invoice template'].map((t) => (
            <span key={t} className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-success" />{t} ready</span>
          ))}
        </div>
        <p className="text-center text-body-sm text-light-on-surface-variant -mt-3">Bank details and logo can be added later from your dashboard.</p>
      </div>
    </div>
  );
}

import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ReceiptIndianRupee } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { INDIAN_STATES } from '../utils/format.js';
import { GST_REG_OPTIONS, companyGstStatus } from '../utils/docTypes.js';

export function OnboardingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isNewCompany = searchParams.get('new') === '1';
  const { user, company: activeCompany, setCompany, switchCompany } = useAuth();
  // When adding another company, start from a blank profile.
  const company = isNewCompany ? null : activeCompany;
  const [step, setStep] = useState(1);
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

  const requireLegalName = () => {
    if (!String(form.legalName || '').trim()) {
      setError('Business Legal Name is required.');
      return false;
    }
    setError('');
    return true;
  };

  const goToStep = (num) => {
    if (num > 1 && !requireLegalName()) {
      setStep(1);
      return;
    }
    setStep(num);
  };

  const handleFinish = async () => {
    if (!requireLegalName()) {
      setStep(1);
      return;
    }
    setError('');
    setSaving(true);
    try {
      const res = await apiRequest('/company/onboarding', {
        method: 'POST',
        body: { ...form, createNew: isNewCompany },
      });
      if (isNewCompany) {
        await switchCompany(res.company.id);
      } else {
        setCompany(res.company);
      }
      navigate('/dashboard');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const steps = ['1. Profile', '2. Tax & GST', '3. Preferences', '4. Bank & Branding', '5. Ready'];

  return (
    <div className="min-h-screen bg-light-surface py-10 px-4">
      <div className="max-w-3xl mx-auto flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-light-primary text-light-on-primary">
              <ReceiptIndianRupee className="w-5 h-5" />
            </span>
            <div>
              <h1 className="font-title text-title-lg">{isNewCompany ? 'Add Another Company' : 'Company Onboarding Wizard'}</h1>
              <p className="text-body-sm text-light-on-surface-variant">Configure GST & invoice defaults in 2 minutes</p>
            </div>
          </div>
          {(company || isNewCompany) && (
            <button type="button" onClick={() => navigate('/dashboard')} className="text-label-md text-light-primary hover:underline">
              {isNewCompany ? 'Cancel' : 'Skip to Dashboard'}
            </button>
          )}
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-5 gap-2">
          {steps.map((label, idx) => {
            const num = idx + 1;
            const active = step === num;
            const done = step > num;
            return (
              <button
                key={label}
                type="button"
                onClick={() => goToStep(num)}
                className={`py-2 px-2 rounded-md border text-label-sm text-center transition-colors ${
                  active
                    ? 'bg-light-primary text-light-on-primary border-light-primary'
                    : done
                    ? 'bg-success-container text-on-success-container border-success-container'
                    : 'bg-light-surface-container-lowest text-light-on-surface-variant border-light-outline-variant'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-5">
          {error && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}

          {step === 1 && (
            <>
              <h2 className="font-headline text-headline-md">Step 1 — Business profile</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="font-label text-label-md">Business Legal Name *</span>
                  <input
                    type="text"
                    required
                    value={form.legalName}
                    onChange={(e) => {
                      setForm({ ...form, legalName: e.target.value });
                      if (error) setError('');
                    }}
                    placeholder="Kaveri Precision Engineering Pvt Ltd"
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Business Type</span>
                  <select
                    value={form.businessType}
                    onChange={(e) => setForm({ ...form, businessType: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  >
                    <option>Private Limited (Pvt Ltd)</option>
                    <option>Sole Proprietorship</option>
                    <option>Partnership / LLP</option>
                    <option>Freelancer / Consultant</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Business Email</span>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Phone Number</span>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </label>
              </div>
              <div className="flex justify-end">
                <button type="button" onClick={() => goToStep(2)} className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg">
                  Continue to Tax Details
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2 className="font-headline text-headline-md">Step 2 — Tax details</h2>
              <fieldset className="flex flex-col gap-2">
                <legend className="font-label text-label-md mb-1">GST registration</legend>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {GST_REG_OPTIONS.map(([value, label, hint]) => (
                    <label
                      key={value}
                      className={`flex flex-col gap-0.5 p-3 rounded-md border cursor-pointer ${form.gstRegType === value ? 'border-light-primary bg-light-primary-container/40' : 'border-light-outline-variant'}`}
                    >
                      <span className="flex items-center gap-2 font-label text-label-md">
                        <input
                          type="radio"
                          name="gstRegType"
                          value={value}
                          checked={form.gstRegType === value}
                          onChange={() => setForm({ ...form, gstRegType: value })}
                        />
                        {label}
                      </span>
                      <span className="text-body-sm text-light-on-surface-variant">{hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {form.gstRegType !== 'UNREGISTERED' && (
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-md">GSTIN</span>
                    <input
                      type="text"
                      value={form.gstin}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        const sc = val.length >= 2 && /^\d{2}/.test(val) ? val.slice(0, 2) : form.stateCode;
                        setForm({ ...form, gstin: val, stateCode: sc });
                      }}
                      placeholder="27AABCK4512M1Z8"
                      className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                    />
                  </label>
                )}
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">State of Registration</span>
                  <select
                    value={form.stateCode}
                    onChange={(e) => setForm({ ...form, stateCode: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  >
                    {INDIAN_STATES.map((s) => (
                      <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="font-label text-label-md">Registered Business Address</span>
                  <input
                    type="text"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="Plot 42, MIDC Bhosari Industrial Area, Pune"
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </label>
              </div>
              <div className="flex justify-between">
                <button type="button" onClick={() => setStep(1)} className="h-10 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Back</button>
                <button type="button" onClick={() => setStep(3)} className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg">Continue</button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h2 className="font-headline text-headline-md">Step 3 — Business preferences</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Financial Year</span>
                  <select
                    value={form.financialYear}
                    onChange={(e) => setForm({ ...form, financialYear: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  >
                    <option>FY 2025-26</option>
                    <option>FY 2026-27</option>
                    <option>FY 2024-25</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Invoice Prefix</span>
                  <input
                    type="text"
                    value={form.invoicePrefix}
                    onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Starting Invoice Number</span>
                  <input
                    type="number"
                    value={form.nextInvoiceSeq}
                    onChange={(e) => setForm({ ...form, nextInvoiceSeq: Number(e.target.value) })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Default Price Mode</span>
                  <select
                    value={form.priceMode}
                    onChange={(e) => setForm({ ...form, priceMode: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  >
                    <option value="EXCLUSIVE">Tax Exclusive</option>
                    <option value="INCLUSIVE">Tax Inclusive</option>
                  </select>
                </label>
              </div>
              <div className="flex justify-between">
                <button type="button" onClick={() => setStep(2)} className="h-10 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Back</button>
                <button type="button" onClick={() => setStep(4)} className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg">Continue</button>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h2 className="font-headline text-headline-md">Step 4 — Bank, UPI & Invoice Template</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Bank Name</span>
                  <input type="text" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} placeholder="HDFC Bank Ltd" className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Account Number</span>
                  <input type="text" value={form.bankAccountNo} onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value })} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">IFSC Code</span>
                  <input type="text" value={form.bankIfsc} onChange={(e) => setForm({ ...form, bankIfsc: e.target.value.toUpperCase() })} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">UPI ID (for Payment QR)</span>
                  <input type="text" value={form.upiId} onChange={(e) => setForm({ ...form, upiId: e.target.value })} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
                </label>
              </div>
              <div className="flex justify-between">
                <button type="button" onClick={() => setStep(3)} className="h-10 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Back</button>
                <button type="button" onClick={() => setStep(5)} className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg">Review & Finish</button>
              </div>
            </>
          )}

          {step === 5 && (
            <div className="text-center py-4 flex flex-col items-center gap-4">
              <span className="w-12 h-12 rounded-full bg-success-container text-success flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" />
              </span>
              <h2 className="font-headline text-headline-md">Ready to Launch {form.legalName || 'Your Workspace'}</h2>
              <p className="text-body-md text-light-on-surface-variant max-w-md">
                GSTIN: <span className="font-mono text-mono-sm">{form.gstin || 'Unregistered'}</span> · Series: <span className="font-mono text-mono-sm">{form.invoicePrefix}{form.nextInvoiceSeq}</span>
              </p>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setStep(4)} className="h-10 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Back</button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleFinish}
                  className="h-10 px-6 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
                >
                  {saving ? 'Saving Workspace...' : 'Save & Open Dashboard'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

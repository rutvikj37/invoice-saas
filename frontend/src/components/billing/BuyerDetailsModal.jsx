import React, { useEffect, useState } from 'react';
import { Lock, X } from 'lucide-react';

const EMPTY = { fullName: '', email: '', phone: '', companyName: '', gstin: '' };

/** Normalise an Indian mobile number to +91XXXXXXXXXX, or '' if invalid. */
export function normaliseIndianPhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : '';
}

/**
 * Validates buyer details. Returns { errors, clean } where clean is the
 * prefill object for launchDirectRazorpay (only meaningful when errors is empty).
 */
export function validateBuyerDetails(values) {
  const errors = {};
  const fullName = String(values.fullName || '').trim();
  const email = String(values.email || '').trim().toLowerCase();
  const phone = normaliseIndianPhone(values.phone);
  const gstin = String(values.gstin || '').trim().toUpperCase();
  if (fullName.length < 2) errors.fullName = 'Please enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Please enter a valid email.';
  if (!phone) errors.phone = 'Please enter a valid 10-digit mobile number.';
  if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) errors.gstin = 'GSTIN must be 15 characters.';
  return {
    errors,
    clean: { fullName, email, phone, companyName: String(values.companyName || '').trim(), gstin },
  };
}

/** Name / email / phone fields shared by the modal and the checkout page. */
export function BuyerDetailsFields({ values, onChange, errors = {}, disabled = false }) {
  const field = (key, label, props = {}) => (
    <label className="flex flex-col gap-1 text-left">
      <span className="text-label-md text-light-on-surface-variant">{label}</span>
      <input
        {...props}
        value={values[key]}
        disabled={disabled}
        onChange={(e) => onChange({ ...values, [key]: e.target.value })}
        className={`h-10 px-3 rounded-md border bg-light-surface-container-lowest text-body-md text-light-on-surface ${
          errors[key] ? 'border-red-500' : 'border-light-outline-variant'
        }`}
      />
      {errors[key] && <span className="text-xs text-red-600">{errors[key]}</span>}
    </label>
  );
  return (
    <div className="flex flex-col gap-3">
      {field('fullName', 'Your name *', { type: 'text', autoComplete: 'name', placeholder: 'Full name' })}
      {field('email', 'Email *', { type: 'email', autoComplete: 'email', placeholder: 'you@business.com' })}
      {field('phone', 'Mobile number *', { type: 'tel', autoComplete: 'tel', inputMode: 'tel', placeholder: '98XXXXXXXX' })}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {field('companyName', 'Business name', { type: 'text', autoComplete: 'organization', placeholder: 'Optional' })}
        {field('gstin', 'GSTIN', { type: 'text', placeholder: 'Optional', maxLength: 15 })}
      </div>
    </div>
  );
}

/**
 * Asks the buyer for their own details before Razorpay opens, so Razorpay
 * shows these instead of a contact it remembered from an earlier payment
 * on the same browser.
 */
export function BuyerDetailsModal({ open, busy = false, error = '', onClose, onSubmit }) {
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (open) setErrors({});
  }, [open]);

  if (!open) return null;

  const submit = (e) => {
    e.preventDefault();
    const { errors: errs, clean } = validateBuyerDetails(values);
    setErrors(errs);
    if (Object.keys(errs).length === 0) onSubmit(clean);
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" onClick={busy ? undefined : onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-xl bg-light-surface-container-lowest p-6 shadow-xl flex flex-col gap-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface">Your details</h2>
            <p className="text-body-sm text-light-on-surface-variant">
              Your receipt and account activation link will be sent to this email.
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="p-1 rounded hover:bg-light-surface-container cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}

        <BuyerDetailsFields values={values} onChange={setValues} errors={errors} disabled={busy} />

        <button
          type="submit"
          disabled={busy}
          className="h-12 rounded-md bg-gradient-to-r from-[#1D4ED8] via-[#2563EB] to-[#1D4ED8] text-white font-label text-label-lg inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
        >
          <Lock className="w-4 h-4" />
          <span>{busy ? 'Opening Razorpay...' : 'Continue to payment'}</span>
        </button>
      </form>
    </div>
  );
}

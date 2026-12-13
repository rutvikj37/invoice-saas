import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { FinancialYearPanel } from '../components/settings/FinancialYearPanel.jsx';
import { BranchesPanel } from '../components/settings/BranchesPanel.jsx';
import { MemberBranchAccess } from '../components/settings/MemberBranchAccess.jsx';
import { useBranches } from '../utils/branches.js';
import {
  Building2,
  CheckCircle2,
  FileInput,
  Coins,
  Palette,
  PenLine,
  ExternalLink,
  Hash,
  Image as ImageIcon,
  Landmark,
  Mail,
  MessageCircle,
  Moon,
  RotateCcw,
  Send,
  Shield,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  Users, SlidersHorizontal, GitBranch } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { GST_REG_OPTIONS, companyGstStatus } from '../utils/docTypes.js';
import { useTheme } from '../context/ThemeContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import {
  AddressSection,
  CurrencyFormatTab,
  DesignTab,
  EmailTemplateSection,
  RoleGuide,
  SeriesSection,
  SignatureTab,
} from '../components/settings/AdvancedSettings.jsx';
import { formatDate, INDIAN_STATES } from '../utils/format.js';
import {
  buildWhatsAppMessage,
  buildWhatsAppUrl,
  DEFAULT_WHATSAPP_INVOICE_TEMPLATE,
  DEFAULT_WHATSAPP_REMINDER_TEMPLATE,
} from '../utils/whatsapp.js';

function previewDocNumber(prefix, seq, financialYear, digits) {
  const fyToken = String(financialYear || 'FY 2026-27').replace(/^FY\s*/i, '').trim();
  const resolved = String(prefix || 'TX/{FY}/').replace(/\{FY\}/gi, fyToken);
  const padLen = Math.min(6, Math.max(1, Number(digits || 3)));
  return `${resolved}${String(Math.max(1, Number(seq || 1))).padStart(padLen, '0')}`;
}

export function SettingsPage() {
  const { company, setCompany, can, user } = useAuth();
  const canManage = can('settings.manage');
  const { branches: allBranches } = useBranches(Boolean(company));
  const multiBranch = allBranches.length > 1;
  const { theme, setTheme } = useTheme();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(can('settings.manage') ? (searchParams.get('tab') || 'NUMBERING') : 'SECURITY');
  const [form, setForm] = useState(company || {});
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [resetting, setResetting] = useState('');
  const [members, setMembers] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [emailStatus, setEmailStatus] = useState(null);
  const [testEmailTo, setTestEmailTo] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [changingPw, setChangingPw] = useState(false);
  const [invite, setInvite] = useState({ fullName: '', email: '', role: 'ACCOUNTANT' });

  useEffect(() => {
    if (company) {
      setForm({
        ...company,
        invoice_prefix: company.invoice_prefix || 'TX/{FY}/',
        quotation_prefix: company.quotation_prefix || 'TX/QT/{FY}/',
        number_digits: company.number_digits ?? 3,
        invoice_due_days: company.invoice_due_days ?? 15,
        quotation_valid_days: company.quotation_valid_days ?? 15,
        default_payment_terms: company.default_payment_terms || 'Net 15',
        default_place_of_supply: company.default_place_of_supply || `${company.state_name || 'Gujarat'}`,
        invoice_terms:
          company.invoice_terms ||
          [
            'Prices are as per the quotation / agreed commercial terms.',
            'GST will be charged extra as applicable.',
            'Software license / service access is subject to payment clearance.',
            'Support and AMC (if any) are as per the signed agreement.',
            `Subject to ${company.state_name || 'local'} jurisdiction only.`,
          ].join('\n'),
        quotation_terms:
          company.quotation_terms ||
          [
            'This quotation is valid for the period mentioned above.',
            'Prices are exclusive of GST unless stated otherwise.',
            'Scope of work is limited to the products / services listed.',
            'Payment terms as mentioned; advance may be required to start work.',
          ].join('\n'),
        tagline: company.tagline || 'TECHNOLOGY SOLUTIONS THAT DELIVER',
        whatsapp_enabled: company.whatsapp_enabled !== undefined ? Boolean(company.whatsapp_enabled) : true,
        whatsapp_invoice_template: company.whatsapp_invoice_template || DEFAULT_WHATSAPP_INVOICE_TEMPLATE,
        whatsapp_reminder_template: company.whatsapp_reminder_template || DEFAULT_WHATSAPP_REMINDER_TEMPLATE,
      });
    }
  }, [company]);

  useEffect(() => {
    apiRequest('/company/team').then((d) => setMembers(d.members || [])).catch(loadError);
    apiRequest('/auth/sessions').then((d) => setSessions(d.sessions || [])).catch(() => {});
    apiRequest('/company/email-status')
      .then((d) => {
        setEmailStatus(d);
        setTestEmailTo((prev) => prev || company?.email || d.user || '');
      })
      .catch(() => {});
  }, []);

  const handleSaveCompany = async (e) => {
    e.preventDefault();
    setSavedMsg('');
    setErrorMsg('');
    setSaving(true);
    try {
      const res = await apiRequest('/company/settings', { method: 'PUT', body: form });
      setCompany(res.company);
      setSavedMsg('Company settings saved successfully.');
      setTimeout(() => setSavedMsg(''), 3500);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleResetSequence = async (type) => {
    setSavedMsg('');
    setErrorMsg('');
    setResetting(type);
    try {
      const res = await apiRequest('/company/reset-sequence', {
        method: 'POST',
        body: { type },
      });
      if (res.company) setCompany(res.company);
      setSavedMsg(
        `${type === 'QUOTATION' ? 'Quotation' : 'Invoice'} numbering reset — next document number is ${res.nextNumber}.`
      );
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setResetting('');
    }
  };

  const handleLogoUpload = async (file) => {
    if (!file) return;
    setSavedMsg('');
    setErrorMsg('');
    setUploadingLogo(true);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const res = await apiRequest('/company/logo', {
        method: 'POST',
        body: fd,
        isFormData: true,
      });
      if (res.company) setCompany(res.company);
      setForm((prev) => ({ ...prev, logo_url: res.logoUrl || res.company?.logo_url || '' }));
      setSavedMsg('Company logo uploaded and applied to invoices.');
      setTimeout(() => setSavedMsg(''), 3500);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    setSavedMsg('');
    setErrorMsg('');
    try {
      const res = await apiRequest('/company/logo', { method: 'DELETE' });
      if (res.company) setCompany(res.company);
      setForm((prev) => ({ ...prev, logo_url: '' }));
      setSavedMsg('Company logo removed.');
      setTimeout(() => setSavedMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleInvite = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      const res = await apiRequest('/company/team/invite', { method: 'POST', body: invite });
      setMembers(res.members || []);
      setInvite({ fullName: '', email: '', role: 'ACCOUNTANT' });
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const revokeSession = async (id) => {
    await apiRequest(`/auth/sessions/${id}/revoke`, { method: 'POST' });
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, is_revoked: 1 } : s)));
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setSavedMsg('');
    setErrorMsg('');
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }
    setChangingPw(true);
    try {
      const res = await apiRequest('/auth/change-password', {
        method: 'POST',
        body: {
          currentPassword: pwForm.currentPassword,
          newPassword: pwForm.newPassword,
        },
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setSavedMsg(res.message || 'Password updated successfully.');
      setTimeout(() => setSavedMsg(''), 3500);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setChangingPw(false);
    }
  };

  const handleSendTestEmail = async (e) => {
    e.preventDefault();
    setSavedMsg('');
    setErrorMsg('');
    setSendingTestEmail(true);
    try {
      const res = await apiRequest('/company/test-email', {
        method: 'POST',
        body: { to: testEmailTo },
      });
      setSavedMsg(`Test email delivered to ${res.sentTo} (${res.messageId}).`);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSendingTestEmail(false);
    }
  };

  const nextInvoicePreview = useMemo(
    () =>
      previewDocNumber(
        form.invoice_prefix,
        form.next_invoice_seq || 1,
        form.financial_year,
        form.number_digits
      ),
    [form.invoice_prefix, form.next_invoice_seq, form.financial_year, form.number_digits]
  );

  const nextQuotePreview = useMemo(
    () =>
      previewDocNumber(
        form.quotation_prefix,
        form.next_quotation_seq || 1,
        form.financial_year,
        form.number_digits
      ),
    [form.quotation_prefix, form.next_quotation_seq, form.financial_year, form.number_digits]
  );

  const padZeroExample = String(1).padStart(Math.min(6, Math.max(1, Number(form.number_digits || 3))), '0');

  const saveNow = () => handleSaveCompany({ preventDefault() {} });

  const handleMemberUpdate = async (memberId, patch) => {
    setErrorMsg('');
    try {
      await apiRequest(`/company/team/${memberId}`, { method: 'PATCH', body: patch });
      const res = await apiRequest('/company/team');
      setMembers(res.members || []);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const allNavItems = [
    { id: 'PROFILE', label: 'Company profile', icon: Building2, manage: true },
    { id: 'NUMBERING', label: 'Numbering & terms', icon: Hash, manage: true },
    { id: 'FORMAT', label: 'Currency & format', icon: Coins, manage: true },
    { id: 'DESIGN', label: 'Invoice design', icon: Palette, manage: true },
    { id: 'SIGNATURE', label: 'Signature', icon: PenLine, manage: true },
    { id: 'BANK', label: 'Bank details', icon: Landmark, manage: true },
    { id: 'BRANCHES', label: 'Branches', icon: GitBranch, manage: true },
    { id: 'EMAIL', label: 'Email', icon: Mail, manage: true },
    { id: 'WHATSAPP', label: 'WhatsApp', icon: MessageCircle, manage: true },
    { id: 'TEAM', label: 'Team & roles', icon: Users, manage: true },
    { id: 'SECURITY', label: 'My account', icon: Shield, manage: false },
  ];
  const navItems = allNavItems.filter((n) => !n.manage || canManage);

  const fieldCls =
    'h-9 px-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface placeholder:text-light-outline';
  const labelCls = 'text-[12px] font-medium text-light-on-surface-variant';

  return (
    <div className={`${tab === 'DESIGN' ? 'max-w-7xl' : 'max-w-5xl'} mx-auto flex flex-col gap-5`}>
      <div>
        <h1 className="font-headline text-[20px] leading-tight font-semibold text-light-on-surface">
          Company settings
        </h1>
        <p className="text-[12.5px] text-light-outline mt-0.5">
          {canManage ? 'Details printed on your documents' : 'Your role can manage only your own account here. Ask the workspace owner to change company settings.'}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[190px_1fr] gap-5 items-start">
        {/* Left Vertical Navigation Rail */}
        <nav className="flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-[12.5px] text-left whitespace-nowrap transition-all ${
                  active
                    ? 'bg-light-surface-container-lowest text-brand-crimson font-semibold border border-light-outline-variant/80 shadow-sm'
                    : 'text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-lowest/70 font-medium'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-brand-crimson' : 'text-light-outline'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
          {canManage && (
            <Link
              to="/settings/migrate-tally"
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-[12.5px] text-left whitespace-nowrap text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container font-medium md:mt-2 md:border-t md:border-light-outline-variant md:pt-3"
            >
              <FileInput className="w-4 h-4 shrink-0 text-light-outline" />
              <span>Migrate from Tally</span>
            </Link>
          )}
          {canManage && (
            <Link
              to="/settings/custom-fields"
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-[12.5px] text-left whitespace-nowrap text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container font-medium"
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0 text-light-outline" />
              <span>Custom Fields</span>
            </Link>
          )}
        </nav>

        {/* Main Settings Canvas */}
        <div className="flex flex-col gap-4 min-w-0">
          {savedMsg && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[13px] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> {savedMsg}
            </div>
          )}
          {errorMsg && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[13px]">
              {errorMsg}
            </div>
          )}

          {/* NUMBERING & TERMS (Reference UI) */}
          {tab === 'NUMBERING' && (
            <form
              onSubmit={handleSaveCompany}
              className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-5"
            >
              <p className="text-[12.5px] text-light-outline leading-relaxed">
                Document numbers are assigned automatically from these prefixes — use{' '}
                <code className="font-mono text-[11.5px] bg-light-surface-container text-light-on-surface-variant px-1.5 py-0.5 rounded">
                  {'{FY}'}
                </code>{' '}
                for the financial year (e.g. 2026-27). Numbering restarts at{' '}
                <code className="font-mono text-[11.5px] bg-light-surface-container text-light-on-surface-variant px-1.5 py-0.5 rounded">
                  {padZeroExample}
                </code>{' '}
                every April when the FY changes.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Invoice prefix</span>
                  <input
                    type="text"
                    value={form.invoice_prefix || ''}
                    onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })}
                    className={`${fieldCls} font-mono`}
                  />
                  <span className="text-[11.5px] text-light-outline">
                    Next: <span className="font-mono text-light-on-surface-variant">{nextInvoicePreview}</span>
                  </span>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Quotation prefix</span>
                  <input
                    type="text"
                    value={form.quotation_prefix || ''}
                    onChange={(e) => setForm({ ...form, quotation_prefix: e.target.value })}
                    className={`${fieldCls} font-mono`}
                  />
                  <span className="text-[11.5px] text-light-outline">
                    Next: <span className="font-mono text-light-on-surface-variant">{nextQuotePreview}</span>
                  </span>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Number digits</span>
                  <input
                    type="number"
                    min="1"
                    max="6"
                    value={form.number_digits ?? 3}
                    onChange={(e) => setForm({ ...form, number_digits: e.target.value })}
                    className={`${fieldCls} tabular-nums`}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Invoice due in (days)</span>
                  <input
                    type="number"
                    min="0"
                    value={form.invoice_due_days ?? 15}
                    onChange={(e) => setForm({ ...form, invoice_due_days: e.target.value })}
                    className={`${fieldCls} tabular-nums`}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Quotation valid for (days)</span>
                  <input
                    type="number"
                    min="1"
                    value={form.quotation_valid_days ?? 15}
                    onChange={(e) => setForm({ ...form, quotation_valid_days: e.target.value })}
                    className={`${fieldCls} tabular-nums`}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Default payment terms</span>
                  <input
                    type="text"
                    value={form.default_payment_terms || ''}
                    onChange={(e) => setForm({ ...form, default_payment_terms: e.target.value })}
                    className={fieldCls}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Default place of supply</span>
                  <input
                    type="text"
                    value={form.default_place_of_supply || ''}
                    onChange={(e) => setForm({ ...form, default_place_of_supply: e.target.value })}
                    placeholder="e.g. Ahmedabad, Gujarat"
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Financial Year</span>
                  <input type="text" readOnly value={form.financial_year || ''} className={`${fieldCls} bg-light-surface-container`} title="Change it with “Start new financial year” below" />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Pricing mode</span>
                  <select
                    value={form.price_mode || 'EXCLUSIVE'}
                    onChange={(e) => setForm({ ...form, price_mode: e.target.value })}
                    className={fieldCls}
                  >
                    <option value="EXCLUSIVE">GST Exclusive</option>
                    <option value="INCLUSIVE">GST Inclusive</option>
                  </select>
                </label>
              </div>

              <FinancialYearPanel
                canManage={can('settings.manage')}
                autoValue={form.auto_fy_rollover ?? 1}
                onAutoChange={(v) => setForm({ ...form, auto_fy_rollover: v ? 1 : 0 })}
                onRolled={(c) => c && setCompany(c)}
              />

              <label className="flex flex-col gap-1.5">
                <span className={labelCls}>Invoice general conditions</span>
                <textarea
                  rows={4}
                  value={form.invoice_terms || ''}
                  onChange={(e) => setForm({ ...form, invoice_terms: e.target.value })}
                  className="p-3.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface leading-relaxed resize-y"
                />
                <span className="text-[11.5px] text-light-outline">One per line</span>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className={labelCls}>Quotation general conditions</span>
                <textarea
                  rows={4}
                  value={form.quotation_terms || ''}
                  onChange={(e) => setForm({ ...form, quotation_terms: e.target.value })}
                  className="p-3.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface leading-relaxed resize-y"
                />
                <span className="text-[11.5px] text-light-outline">One per line</span>
              </label>

              {/* RESET NUMBER SEQUENCE CARD */}
              <div className="bg-light-surface/80 border border-light-outline-variant rounded-xl p-4 flex flex-col gap-3">
                <div className="text-[11.5px] font-bold tracking-wider text-light-on-surface-variant uppercase">
                  RESET NUMBER SEQUENCE
                </div>
                <p className="text-[12px] text-light-outline leading-relaxed">
                  Use this when going live so the next document starts from{' '}
                  <code className="font-mono bg-light-surface-container-lowest border border-light-outline-variant px-1 py-0.5 rounded text-[11px]">
                    .../{padZeroExample}
                  </code>
                  . Existing documents keep their numbers. If{' '}
                  <code className="font-mono bg-light-surface-container-lowest border border-light-outline-variant px-1 py-0.5 rounded text-[11px]">
                    {padZeroExample}
                  </code>{' '}
                  already exists, the next free number is used — delete test documents first if you need a clean{' '}
                  <code className="font-mono bg-light-surface-container-lowest border border-light-outline-variant px-1 py-0.5 rounded text-[11px]">
                    {padZeroExample}
                  </code>
                  .
                </p>

                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg px-4 py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-light-on-surface">Invoices</div>
                    <div className="text-[12px] text-light-outline">
                      Next would be <span className="font-mono text-light-on-surface-variant">{nextInvoicePreview}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={resetting === 'INVOICE'}
                    onClick={() => handleResetSequence('INVOICE')}
                    className="h-8 px-3.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface text-[12.5px] font-medium text-light-on-surface-variant inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset to {padZeroExample}
                  </button>
                </div>

                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg px-4 py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-light-on-surface">Quotations</div>
                    <div className="text-[12px] text-light-outline">
                      Next would be <span className="font-mono text-light-on-surface-variant">{nextQuotePreview}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={resetting === 'QUOTATION'}
                    onClick={() => handleResetSequence('QUOTATION')}
                    className="h-8 px-3.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface text-[12.5px] font-medium text-light-on-surface-variant inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset to {padZeroExample}
                  </button>
                </div>
              </div>

              <SeriesSection form={form} setForm={setForm} fieldCls={fieldCls} labelCls={labelCls} preview={(prefix, seq) => previewDocNumber(prefix, seq || 1, form.financial_year, form.number_digits)} />

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-5 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[13.5px] shadow-sm transition-colors"
                >
                  {saving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          )}

          {/* COMPANY PROFILE */}
          {tab === 'PROFILE' && (
            <form
              onSubmit={handleSaveCompany}
              className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Company / Legal Name</span>
                  <input
                    type="text"
                    value={form.legal_name || ''}
                    onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>GST registration</span>
                  <select
                    value={companyGstStatus(form)}
                    onChange={(e) => setForm({ ...form, gst_reg_type: e.target.value, gst_registered: e.target.value === 'UNREGISTERED' ? 0 : 1 })}
                    className={fieldCls}
                  >
                    {GST_REG_OPTIONS.map(([v, l]) => (
                      <option key={v} value={v}>{l}</option>
                    ))}
                  </select>
                  <span className="text-[11.5px] text-light-outline">
                    {GST_REG_OPTIONS.find(([v]) => v === companyGstStatus(form))?.[2]}
                  </span>
                </label>

                {companyGstStatus(form) !== 'UNREGISTERED' && (
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>GSTIN</span>
                  <input
                    type="text"
                    value={form.gstin || ''}
                    onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                    className={`${fieldCls} font-mono`}
                  />
                  {form.gstin?.length >= 12 && (
                    <span className="text-[11.5px] text-light-outline">
                      PAN derived: <span className="font-mono text-light-on-surface-variant">{form.gstin.slice(2, 12)}</span>
                    </span>
                  )}
                </label>
                )}

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>State</span>
                  <select
                    value={form.state_code || '27'}
                    onChange={(e) => setForm({ ...form, state_code: e.target.value })}
                    className={fieldCls}
                  >
                    {INDIAN_STATES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Pincode</span>
                  <input
                    type="text"
                    value={form.pincode || ''}
                    onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                    className={`${fieldCls} font-mono`}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Business Email</span>
                  <input
                    type="email"
                    value={form.email || ''}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Business Phone</span>
                  <input
                    type="text"
                    value={form.phone || ''}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className={fieldCls}
                  />
                </label>

                <label className="sm:col-span-2 flex flex-col gap-1.5">
                  <span className={labelCls}>Registered Address</span>
                  <textarea
                    rows={2}
                    value={form.address || ''}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="p-3.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13.5px] text-light-on-surface"
                  />
                </label>

                <div className="sm:col-span-2 p-4 rounded-xl border border-light-outline-variant bg-light-surface/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-16 h-16 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest flex items-center justify-center overflow-hidden shrink-0">
                      {form.logo_url ? (
                        <img src={form.logo_url} alt="Company Logo" className="w-full h-full object-contain p-1" />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-light-outline" />
                      )}
                    </div>
                    <div>
                      <div className="text-[12.5px] font-semibold text-light-on-surface">Company Logo</div>
                      <div className="text-[11.5px] text-light-outline">
                        PNG, JPG, or WEBP (max 2 MB). Printed on the top-right of every Tax Invoice & Quotation.
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <label className="h-9 px-3.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface text-[12.5px] font-medium text-light-on-surface-variant inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingLogo ? 'Uploading...' : form.logo_url ? 'Change Logo' : 'Upload Logo'}</span>
                      <input
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                        className="hidden"
                        disabled={uploadingLogo}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleLogoUpload(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {form.logo_url && (
                      <button
                        type="button"
                        onClick={handleRemoveLogo}
                        className="h-9 px-3 rounded-lg border border-red-200 bg-light-surface-container-lowest hover:bg-red-50 text-[12.5px] font-medium text-red-700 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    )}
                  </div>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Logo URL (optional fallback)</span>
                  <input
                    type="text"
                    value={form.logo_url || ''}
                    onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
                    placeholder="https://.../logo.png"
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Document Footer Tagline</span>
                  <input
                    type="text"
                    value={form.tagline || ''}
                    onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                    className={fieldCls}
                  />
                </label>
              </div>

              <AddressSection form={form} setForm={setForm} fieldCls={fieldCls} labelCls={labelCls} />

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-5 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[13.5px] shadow-sm transition-colors"
                >
                  {saving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          )}

          {tab === 'FORMAT' && <CurrencyFormatTab form={form} setForm={setForm} saving={saving} onSave={saveNow} fieldCls={fieldCls} labelCls={labelCls} />}
          {tab === 'DESIGN' && <DesignTab form={form} setForm={setForm} saving={saving} onSave={saveNow} labelCls={labelCls} />}
          {tab === 'SIGNATURE' && <SignatureTab form={form} setForm={setForm} saving={saving} onSave={saveNow} fieldCls={fieldCls} labelCls={labelCls} />}

          {/* BANK DETAILS */}
          {tab === 'BRANCHES' && <BranchesPanel company={company} fieldCls={fieldCls} labelCls={labelCls} />}

          {tab === 'BANK' && (
            <form
              onSubmit={handleSaveCompany}
              className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-5"
            >
              <p className="text-[12.5px] text-light-outline">
                Printed in the Bank Details box on every Tax Invoice and public payment link.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Account Holder Name</span>
                  <input
                    type="text"
                    disabled
                    value={(form.legal_name || '').toUpperCase()}
                    className="h-10 px-3.5 rounded-lg border border-light-outline-variant bg-light-surface text-[13.5px] text-light-on-surface-variant"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Bank Name</span>
                  <input
                    type="text"
                    value={form.bank_name || ''}
                    onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Branch</span>
                  <input
                    type="text"
                    value={form.bank_branch || ''}
                    onChange={(e) => setForm({ ...form, bank_branch: e.target.value })}
                    placeholder="e.g. SUMEL BUSINESS PARK - 3"
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Account Number</span>
                  <input
                    type="text"
                    value={form.bank_account_no || ''}
                    onChange={(e) => setForm({ ...form, bank_account_no: e.target.value })}
                    className={`${fieldCls} font-mono`}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>IFSC Code</span>
                  <input
                    type="text"
                    value={form.bank_ifsc || ''}
                    onChange={(e) => setForm({ ...form, bank_ifsc: e.target.value.toUpperCase() })}
                    className={`${fieldCls} font-mono`}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Account Type</span>
                  <input
                    type="text"
                    value={form.bank_account_type || ''}
                    onChange={(e) => setForm({ ...form, bank_account_type: e.target.value })}
                    placeholder="e.g. Business Prime Current"
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>UPI ID (Invoice QR / Pay Now Button)</span>
                  <input
                    type="text"
                    value={form.upi_id || ''}
                    onChange={(e) => setForm({ ...form, upi_id: e.target.value })}
                    placeholder="e.g. business@okaxis"
                    className={fieldCls}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Online Payment Link (Razorpay / Gateway URL)</span>
                  <input
                    type="url"
                    value={form.payment_link_url || ''}
                    onChange={(e) => setForm({ ...form, payment_link_url: e.target.value })}
                    placeholder="https://rzp.io/l/your-business"
                    className={fieldCls}
                  />
                </label>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-5 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[13.5px] shadow-sm transition-colors"
                >
                  {saving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          )}

          {/* EMAIL (SMTP / IMAP) */}
          {tab === 'EMAIL' && (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-headline text-[15px] font-semibold text-light-on-surface">Email & Mail Server</h2>
                  <p className="text-[12px] text-light-outline mt-0.5">
                    Used for Login OTP emails, account activation links, and sending Tax Invoices directly to customers.
                  </p>
                </div>
                <Badge variant={emailStatus?.configured ? 'success' : 'warning'}>
                  {emailStatus?.configured
                    ? emailStatus?.provider === 'resend'
                      ? 'Resend Connected'
                      : 'SMTP Connected'
                    : 'Not Configured'}
                </Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[12.5px]">
                <div className="p-3.5 rounded-lg bg-light-surface border border-light-outline-variant flex flex-col gap-1">
                  <div className="font-semibold text-light-on-surface">Outbound Mail Delivery</div>
                  <div>Sender Email: <span className="font-mono">{emailStatus?.user || 'invoices@techxsolutions.io'}</span></div>
                  <div>Protocol: Encrypted SSL / TLS</div>
                  <div>Status: {emailStatus?.configured ? 'Ready' : 'Pending Configuration'}</div>
                </div>
                <div className="p-3.5 rounded-lg bg-light-surface border border-light-outline-variant flex flex-col gap-1">
                  <div className="font-semibold text-light-on-surface">Reply-To & Inbox</div>
                  <div>Mailbox: <span className="font-mono">{emailStatus?.user || 'invoices@techxsolutions.io'}</span></div>
                  <div>Customer Replies: Direct to your business email</div>
                  <div>Security: TLS Transport Enabled</div>
                </div>
              </div>

              <form onSubmit={handleSendTestEmail} className="pt-3 border-t border-light-outline-variant flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                <label className="flex-1 flex flex-col gap-1.5">
                  <span className={labelCls}>Test Recipient Email</span>
                  <input
                    type="email"
                    required
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                    placeholder="you@domain.com"
                    className={fieldCls}
                  />
                </label>
                <button
                  type="submit"
                  disabled={sendingTestEmail}
                  className="h-9 px-4 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[12.5px] inline-flex items-center justify-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingTestEmail ? 'Sending...' : 'Send Test Email'}
                </button>
              </form>
            </div>
          )}

          {tab === 'EMAIL' && <EmailTemplateSection form={form} setForm={setForm} saving={saving} onSave={saveNow} fieldCls={fieldCls} labelCls={labelCls} />}

          {/* WHATSAPP (DEEP LINK wa.me) */}
          {tab === 'WHATSAPP' && (
            <form
              onSubmit={handleSaveCompany}
              className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-headline text-[15px] font-semibold text-light-on-surface">WhatsApp Sharing & Payment Reminders</h2>
                  <p className="text-[12px] text-light-outline mt-0.5">
                    Uses instant <code className="font-mono bg-light-surface-container px-1 rounded">wa.me</code> deep links to open WhatsApp Web / App with a pre-filled message — zero Business API setup or per-message fees.
                  </p>
                </div>
                <Badge variant={form.whatsapp_enabled ? 'success' : 'neutral'}>
                  {form.whatsapp_enabled ? 'Deep Link Active' : 'Disabled'}
                </Badge>
              </div>

              <label className="flex items-center gap-2.5 text-[13px] font-medium text-light-on-surface cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(form.whatsapp_enabled)}
                  onChange={(e) => setForm({ ...form, whatsapp_enabled: e.target.checked })}
                  className="w-4 h-4 accent-brand-crimson"
                />
                <span>Show 1-click "Send on WhatsApp" button on Invoices & Quotations</span>
              </label>

              <div className="p-3 rounded-lg bg-light-surface border border-light-outline-variant text-[11.5px] text-light-on-surface-variant flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-light-on-surface-variant mr-1">Available variables:</span>
                {[
                  '{customer_name}',
                  '{company_name}',
                  '{doc_type}',
                  '{invoice_number}',
                  '{invoice_date}',
                  '{due_date}',
                  '{grand_total}',
                  '{balance_due}',
                  '{upi_id}',
                  '{invoice_link}',
                ].map((token) => (
                  <code key={token} className="font-mono bg-light-surface-container-lowest border border-light-outline-variant px-1.5 py-0.5 rounded text-light-on-surface-variant">
                    {token}
                  </code>
                ))}
              </div>

              <label className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className={labelCls}>Invoice / Quotation Share Template</span>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, whatsapp_invoice_template: DEFAULT_WHATSAPP_INVOICE_TEMPLATE })}
                    className="text-[11.5px] text-brand-crimson hover:underline"
                  >
                    Reset default
                  </button>
                </div>
                <textarea
                  rows={5}
                  value={form.whatsapp_invoice_template || ''}
                  onChange={(e) => setForm({ ...form, whatsapp_invoice_template: e.target.value })}
                  className="p-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[12.5px] text-light-on-surface font-mono leading-relaxed"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className={labelCls}>Overdue / Payment Reminder Template</span>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, whatsapp_reminder_template: DEFAULT_WHATSAPP_REMINDER_TEMPLATE })}
                    className="text-[11.5px] text-brand-crimson hover:underline"
                  >
                    Reset default
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={form.whatsapp_reminder_template || ''}
                  onChange={(e) => setForm({ ...form, whatsapp_reminder_template: e.target.value })}
                  className="p-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[12.5px] text-light-on-surface font-mono leading-relaxed"
                />
              </label>

              <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-emerald-900">Sample Deep-Link Preview</span>
                  <a
                    href={buildWhatsAppUrl({
                      phone: form.phone,
                      message: buildWhatsAppMessage({
                        template: form.whatsapp_invoice_template,
                        mode: 'INVOICE',
                        company: form,
                        invoice: {
                          party_name: 'Sample Customer Pvt Ltd',
                          doc_type: 'TAX_INVOICE',
                          invoice_number: nextInvoicePreview,
                          invoice_date: new Date().toISOString().slice(0, 10),
                          due_date: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
                          grand_total: 11800,
                          balance_due: 11800,
                        },
                        shareUrl: `${window.location.origin}/preview/sample-token`,
                      }),
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700 hover:underline"
                  >
                    Test in WhatsApp <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <pre className="text-[12px] text-light-on-surface-variant whitespace-pre-wrap font-sans leading-relaxed">
                  {buildWhatsAppMessage({
                    template: form.whatsapp_invoice_template,
                    mode: 'INVOICE',
                    company: form,
                    invoice: {
                      party_name: 'Sample Customer Pvt Ltd',
                      doc_type: 'TAX_INVOICE',
                      invoice_number: nextInvoicePreview,
                      invoice_date: new Date().toISOString().slice(0, 10),
                      due_date: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
                      grand_total: 11800,
                      balance_due: 11800,
                    },
                    shareUrl: `${window.location.origin}/preview/sample-token`,
                  })}
                </pre>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-5 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[13.5px] shadow-sm transition-colors"
                >
                  {saving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          )}

          {/* TEAM */}
          {tab === 'TEAM' && (
            <div className="flex flex-col gap-5">
              <RoleGuide />
              <form
                onSubmit={handleInvite}
                className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Full Name</span>
                  <input
                    type="text"
                    required
                    value={invite.fullName}
                    onChange={(e) => setInvite({ ...invite, fullName: e.target.value })}
                    className={fieldCls}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Work Email *</span>
                  <input
                    type="email"
                    required
                    value={invite.email}
                    onChange={(e) => setInvite({ ...invite, email: e.target.value })}
                    className={fieldCls}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>Role</span>
                  <select
                    value={invite.role}
                    onChange={(e) => setInvite({ ...invite, role: e.target.value })}
                    className={fieldCls}
                  >
                    {company?.effective_role === 'OWNER' && <option value="ADMIN">Admin</option>}
                    <option value="BRANCH_MANAGER">Branch manager</option>
                    <option value="ACCOUNTANT">Accountant / CA</option>
                    <option value="STAFF">Staff</option>
                  </select>
                </label>
                <button
                  type="submit"
                  className="h-10 px-4 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[13px] inline-flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-4 h-4" /> Add Member
                </button>
              </form>

              <div className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl overflow-x-auto shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-light-surface border-b border-light-outline-variant">
                      <th className="px-4 py-3 text-[12px] font-semibold text-light-on-surface-variant">Member</th>
                      <th className="px-4 py-3 text-[12px] font-semibold text-light-on-surface-variant">Role</th>
                      {multiBranch && <th className="px-4 py-3 text-[12px] font-semibold text-light-on-surface-variant">Branches</th>}
                      <th className="px-4 py-3 text-[12px] font-semibold text-light-on-surface-variant">Status</th>
                      <th className="px-4 py-3 text-[12px] font-semibold text-light-on-surface-variant text-right">Access</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {members.map((m) => (
                      <tr key={m.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[13.5px] text-light-on-surface">{m.full_name}</div>
                          <div className="text-[12px] text-light-outline">{m.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          {m.user_id === company?.owner_user_id ? (
                            <Badge variant="primary">OWNER</Badge>
                          ) : (
                            <select
                              value={m.role}
                              aria-label={`Role for ${m.full_name}`}
                              onChange={(e) => handleMemberUpdate(m.id, { role: e.target.value })}
                              className="h-8 px-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[12.5px]"
                            >
                              {company?.effective_role === 'OWNER' && <option value="ADMIN">Admin</option>}
                              {m.role === 'ADMIN' && company?.effective_role !== 'OWNER' && <option value="ADMIN">Admin</option>}
                              <option value="BRANCH_MANAGER">Branch manager</option>
                              <option value="ACCOUNTANT">Accountant</option>
                              <option value="STAFF">Staff</option>
                            </select>
                          )}
                        </td>
                        {multiBranch && (
                          <td className="px-4 py-3">
                            <MemberBranchAccess member={m} isOwner={m.user_id === company?.owner_user_id} canEdit={can('team.manage')} onSaved={(list) => list && setMembers(list)} />
                          </td>
                        )}
                        <td className="px-4 py-3"><Badge variant={m.status === 'ACTIVE' ? 'success' : 'neutral'}>{m.status}</Badge></td>
                        <td className="px-4 py-3 text-right">
                          {m.user_id !== company?.owner_user_id && m.user_id !== user?.id && (
                            <button
                              type="button"
                              onClick={() => handleMemberUpdate(m.id, { status: m.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })}
                              className={`h-8 px-3 rounded-lg border text-[12px] font-medium ${m.status === 'ACTIVE' ? 'border-red-200 text-red-700' : 'border-emerald-200 text-emerald-700'}`}
                            >
                              {m.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SECURITY / MY ACCOUNT */}
          {tab === 'SECURITY' && (
            <div className="flex flex-col gap-5">
              <div className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="font-headline text-[14px] font-semibold text-light-on-surface">Appearance</div>
                  <div className="text-[12px] text-light-outline mt-0.5">
                    Switch between Light and Dark mode across your workspace. Printed invoices always remain crisp white.
                  </div>
                </div>
                <div className="inline-flex rounded-lg border border-light-outline-variant bg-light-surface p-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTheme('light')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                      theme === 'light'
                        ? 'bg-light-surface-container-lowest text-brand-crimson shadow-sm'
                        : 'text-light-on-surface-variant hover:text-light-on-surface'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" /> Light
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('dark')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                      theme === 'dark'
                        ? 'bg-light-primary text-white shadow-sm'
                        : 'text-light-on-surface-variant hover:text-light-on-surface'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" /> Dark
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleChangePassword}
                className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-4"
              >
                <div>
                  <div className="font-headline text-[14px] font-semibold text-light-on-surface">Change Password</div>
                  <div className="text-[12px] text-light-outline mt-0.5">
                    Update your workspace sign-in password anytime (leave Current Password blank if none was set yet).
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex flex-col gap-1.5">
                    <span className={labelCls}>Current Password</span>
                    <input
                      type="password"
                      value={pwForm.currentPassword}
                      onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                      className={fieldCls}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className={labelCls}>New Password *</span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={pwForm.newPassword}
                      onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                      className={fieldCls}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className={labelCls}>Confirm New Password *</span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={pwForm.confirmPassword}
                      onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                      className={fieldCls}
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={changingPw}
                    className="h-9 px-4 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[12.5px]"
                  >
                    {changingPw ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>

              <div className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="p-4 border-b border-light-outline-variant flex items-center gap-2 font-headline text-[14px] font-semibold text-light-on-surface">
                  <Shield className="w-4 h-4 text-brand-crimson" /> Active Login Sessions
              </div>
              <div className="divide-y divide-light-outline-variant">
                {sessions.map((s) => (
                  <div key={s.id} className="p-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-[13.5px] text-light-on-surface">{s.device_label}</div>
                      <div className="text-[12px] text-light-outline">
                        IP {s.ip_address} · {formatDate(s.last_active_at)}
                      </div>
                    </div>
                    {s.is_revoked ? (
                      <Badge variant="neutral">Revoked</Badge>
                    ) : (
                    <button
                      type="button"
                      onClick={() => revokeSession(s.id)}
                      className="h-8 px-3 rounded-lg border border-light-outline-variant text-[12px] font-medium hover:bg-red-50 hover:text-red-700 hover:border-red-200"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
              </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

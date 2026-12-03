import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api/client.js';
import { launchDirectRazorpay } from '../utils/razorpayCheckout.js';

const OFFER_END = new Date('2026-12-07T23:59:00+05:30').getTime();

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatINRPlain(n) {
  return Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function Reveal({ children, className = '', delay = 0 }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { threshold: 0.12 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={`transition-all duration-500 ease-out ${visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-5'
        } ${className}`}
    >
      {children}
    </div>
  );
}

export function LandingPage() {
  const navigate = useNavigate();
  const [countdown, setCountdown] = useState({ d: '06', h: '14', m: '30', s: '00' });
  const [phoneTab, setPhoneTab] = useState('INVOICE'); // INVOICE | SCAN | REPORTS
  const [waToast, setWaToast] = useState(false);
  const [rzpBusy, setRzpBusy] = useState(false);
  const [rzpError, setRzpError] = useState('');

  const handleBuyNow = () => {
    launchDirectRazorpay({
      navigate,
      setBusy: setRzpBusy,
      setError: setRzpError,
    });
  };

  // Interactive GST Calculator state
  const [amount, setAmount] = useState('10000');
  const [rate, setRate] = useState(18);
  const [supplyMode, setSupplyMode] = useState('INTRA'); // INTRA | INTER
  const [priceMode, setPriceMode] = useState('EXCLUSIVE'); // EXCLUSIVE | INCLUSIVE

  const [openFaq, setOpenFaq] = useState(0);
  const [pubConfig, setPubConfig] = useState({
    annual_base_price: 999,
    gst_rate: 18,
    default_ai_pages: 100,
  });

  useEffect(() => {
    apiRequest('/billing/public-config')
      .then((d) => {
        if (d.config) setPubConfig(d.config);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    const tick = () => {
      const left = Math.max(0, Math.floor((OFFER_END - Date.now()) / 1000));
      setCountdown({
        d: pad2(Math.floor(left / 86400)),
        h: pad2(Math.floor((left % 86400) / 3600)),
        m: pad2(Math.floor((left % 3600) / 60)),
        s: pad2(left % 60),
      });
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);

  const numericAmt = Math.max(0, parseFloat(amount) || 0);
  const taxableBase = priceMode === 'INCLUSIVE' ? (numericAmt * 100) / (100 + rate) : numericAmt;
  const totalTax = (taxableBase * rate) / 100;
  const cgst = supplyMode === 'INTRA' ? totalTax / 2 : 0;
  const sgst = supplyMode === 'INTRA' ? totalTax / 2 : 0;
  const igst = supplyMode === 'INTER' ? totalTax : 0;
  const calcTotal = taxableBase + totalTax;

  const basePrice = Number(pubConfig.annual_base_price || 999);
  const gstPct = Number(pubConfig.gst_rate || 18);
  const totalWithGst = basePrice * (1 + gstPct / 100);
  const monthlyEq = Math.round(basePrice / 12);

  const spotlightFeatures = [
    {
      badge: 'AI POWERED · 1 IMAGE = 1 CREDIT',
      title: 'AI Purchase Bill Scanner',
      subtitle: `${pubConfig.default_ai_pages || 100} yearly credits included`,
      desc: 'Snap or drop supplier PDFs & bill photos — Gemini AI extracts vendor GSTIN, HSN/SAC, item lines, and CGST/SGST/IGST automatically with duplicate & math checks.',
      points: ['Zero manual purchase entry', 'Instant stock & ITC ledger update', 'Top-up packs available anytime'],
      accent: '#6D28D9',
      bg: 'linear-gradient(135deg, #F5F3FF 0%, #EDE9FE 100%)',
      border: '#DDD6FE',
    },
    {
      badge: 'CA & GST PORTAL READY',
      title: 'Tally Prime XML, IRN & Bulk ZIP',
      subtitle: '1-click exports for your CA',
      desc: 'Export balanced Tally Prime XML vouchers, NIC e-Invoice (IRN) JSON, E-Way Bill JSON (>₹50k), GSTR-1 JSON, and download all finalized invoice PDFs in one ZIP.',
      points: ['GSTR-2B ITC reconciliation', 'Tally XML with GST & TDS ledgers', 'One-click Bulk Invoice PDF ZIP'],
      accent: '#1D4ED8',
      bg: 'linear-gradient(135deg, #EFF6FF 0%, #DBEAFE 100%)',
      border: '#BFDBFE',
    },
    {
      badge: 'GET PAID FASTER',
      title: 'UPI QR, TDS/TCS & Recurring Bills',
      subtitle: 'Built for Indian B2B & retail',
      desc: 'Print dynamic UPI Scan-to-Pay QR codes & collect customer e-signatures on shared links. Supports 194C/194J TDS deductions, TCS, and automated recurring billing.',
      points: ['Instant UPI Pay QR on invoices', 'TDS (194C/194J/194H) & TCS math', 'Auto-generated monthly invoices'],
      accent: '#15803D',
      bg: 'linear-gradient(135deg, #F0FDF4 0%, #DCFCE7 100%)',
      border: '#BBF7D0',
    },
  ];

  const features = [
    {
      badge: 'Core',
      title: 'GST & non-GST invoices',
      desc: 'Tax invoices, retail bills, export invoices, bills of supply, credit/debit notes & e-signatures.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
          <path d="M14 3v6h6M8 13h8M8 17h5" />
        </svg>
      ),
    },
    {
      badge: 'Highlight',
      title: 'AI bill scanning',
      desc: `${pubConfig.default_ai_pages || 100} yearly credits included (1 image = 1 credit). Auto-fills vendor, HSN & GST.`,
      bg: '#F3EEFF',
      fg: '#6D28D9',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8" />
        </svg>
      ),
    },
    {
      badge: 'CA Ready',
      title: 'Tally XML, e-Invoice & GSTR-1',
      desc: 'Export Tally Prime vouchers, NIC IRN JSON, E-Way Bill JSON, GSTR-2B match & bulk PDF ZIP.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        </svg>
      ),
    },
    {
      badge: 'Highlight',
      title: 'UPI QR & WhatsApp share',
      desc: 'Dynamic Scan-to-Pay UPI QR code on invoices plus 1-tap WhatsApp payment reminders & PDF links.',
      bg: '#DCFCE7',
      fg: '#15803D',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5z" />
        </svg>
      ),
    },
    {
      title: 'Quotations, POs & Challans',
      desc: 'Send estimates, proformas, delivery challans & purchase orders — convert to bills in 1 click.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      ),
    },
    {
      title: 'Purchase & TDS/TCS tracking',
      desc: 'Record vendor bills, ITC eligibility, 194C/194J/194H TDS deductions & TCS with Excel import.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="9" cy="20" r="1.5" />
          <circle cx="18" cy="20" r="1.5" />
          <path d="M2 3h3l2.5 12h11L21 7H6" />
        </svg>
      ),
    },
    {
      title: 'Inventory & stock alerts',
      desc: 'Real-time stock adjustments across sales, purchases & credit notes with low-stock warnings.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" />
        </svg>
      ),
    },
    {
      title: 'Recurring bills & expenses',
      desc: 'Automate monthly retainers, rent and recurring vendor expenses with zero manual follow-up.',
      bg: '#DCFCE7',
      fg: '#15803D',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="2" y="6" width="20" height="13" rx="2" />
          <path d="M2 10h20M6 15h4" />
        </svg>
      ),
    },
    {
      title: 'Multi-company & team roles',
      desc: 'Manage multiple GSTIN firms under one account and invite staff or your CA with granular RBAC permissions.',
      bg: '#E0F2FE',
      fg: '#0369A1',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      ),
    },
    {
      title: 'AI Business Assistant',
      desc: 'Ask questions in plain English like "unpaid invoices this month" or draft invoices from chat.',
      bg: '#F3EEFF',
      fg: '#6D28D9',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z" />
        </svg>
      ),
    },
    {
      title: '6 custom PDF templates',
      desc: 'Customize colors, fonts, logos, signatures, paper sizes (A4/A5) and download GST tax invoice PDFs.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 19l7-7 3 3-7 7-3-3z" />
          <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
        </svg>
      ),
    },
    {
      title: 'Email OTP & audit logs',
      desc: 'Password or OTP login, complete party ledgers, attachments and immutable audit trail.',
      bg: '#E0F2FE',
      fg: '#0369A1',
      icon: (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      ),
    },
  ];

  const faqs = [
    {
      q: 'What is TechX Invoice AI?',
      a: 'TechX Invoice AI is cloud-based GST billing and invoicing software for Indian businesses. It handles invoices, purchases, payments, inventory and reports in one place.',
    },
    {
      q: 'Does it work on mobile?',
      a: "Yes. It's cloud software, so it works on any phone, tablet or computer with a browser. Your data syncs across all devices.",
    },
    {
      q: 'Do I need to install anything?',
      a: 'No. Log in with Email & Password or OTP and start billing. Updates happen automatically.',
    },
    {
      q: 'Can my CA use the reports?',
      a: 'Yes. Export sales, purchase and GSTR-1 preparation reports as PDF, Excel/CSV or Tally-ready format.',
    },
    {
      q: 'Is my data safe in the cloud?',
      a: 'Your data is stored securely in an isolated multi-tenant cloud database with automatic backups and encrypted connections.',
    },
    {
      q: 'How much does it cost?',
      a: `₹${basePrice} per year + ${gstPct}% GST (₹${formatINRPlain(totalWithGst)} total). All core features included with a 7-day money-back guarantee.`,
    },
  ];

  return (
    <div
      style={{ fontFamily: 'Inter, system-ui, sans-serif', color: '#0B1B3F', background: '#fff', minHeight: '100vh', position: 'relative', overflowX: 'clip' }}
    >
      {/* Launch Offer Sticky Countdown Bar */}
      <div
        role="region"
        aria-label="Launch offer"
        className="sticky top-0 z-30 bg-[#0B1B3F] text-white px-3 py-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1"
      >
        <span className="text-xs sm:text-sm font-semibold">₹{basePrice} launch offer ends in</span>
        <span
          className="flex gap-1 font-bold text-xs sm:text-sm"
          style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
        >
          <span className="bg-[#1E3A8A] px-2 py-1 rounded-md tabular-nums">{countdown.d}d</span>
          <span className="bg-[#1E3A8A] px-2 py-1 rounded-md tabular-nums">{countdown.h}h</span>
          <span className="bg-[#1E3A8A] px-2 py-1 rounded-md tabular-nums">{countdown.m}m</span>
          <span className="bg-[#1E3A8A] px-2 py-1 rounded-md tabular-nums">{countdown.s}s</span>
        </span>
        <button
          type="button"
          disabled={rzpBusy}
          onClick={handleBuyNow}
          className="hidden sm:inline-block bg-[#FACC15] hover:bg-[#EAB308] text-[#0B1B3F] font-extrabold text-sm px-4 py-1.5 rounded-lg transition-colors"
        >
          {rzpBusy ? 'Opening...' : 'Claim Offer'}
        </button>
      </div>

      {rzpError && (
        <div className="bg-light-error-container text-light-on-error-container px-4 py-2.5 text-center text-sm font-medium flex items-center justify-center gap-3">
          <span>{rzpError}</span>
          <button type="button" onClick={() => setRzpError('')} className="underline font-bold">Dismiss</button>
        </div>
      )}

      {/* Main Navigation Header */}
      <header className="bg-[#1636A8] text-white">
        <nav aria-label="Main" className="max-w-[1160px] mx-auto px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2">
          <Link
            to="/"
            className="flex items-center gap-2 text-white font-extrabold text-base sm:text-xl shrink-0"
            style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
          >
            <span className="w-8 h-8 rounded-[9px] bg-white text-[#1D4ED8] flex items-center justify-center font-extrabold">
              T
            </span>
            <span>TechX Invoice AI</span>
          </Link>

          <div className="hidden md:flex items-center gap-6 text-sm font-semibold text-[#DCE6FF]">
            <a href="#features" className="hover:text-white transition-colors">Features</a>
            <a href="#calculator" className="hover:text-white transition-colors">GST Calculator</a>
            <a href="#pricing" className="hover:text-white transition-colors">Pricing</a>
            <a href="#faq" className="hover:text-white transition-colors">FAQ</a>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/login"
              className="border border-white/30 hover:bg-white/10 text-white font-semibold text-xs sm:text-sm px-3 py-2 rounded-[10px] transition-colors"
            >
              Login
            </Link>
            <button
              type="button"
              disabled={rzpBusy}
              onClick={handleBuyNow}
              className="bg-[#FACC15] hover:bg-[#EAB308] text-[#0B1B3F] font-extrabold text-xs sm:text-sm px-3.5 sm:px-4 py-2 rounded-[10px] transition-colors whitespace-nowrap"
            >
              {rzpBusy ? 'Opening...' : `Buy ₹${basePrice}/yr`}
            </button>
          </div>
        </nav>
      </header>

      <main>
        {/* Hero Section */}
        <section
          aria-labelledby="hero-h"
          className="text-white px-4 sm:px-5 pt-8 pb-14 sm:pb-16"
          style={{ background: 'radial-gradient(circle at 80% 10%, #2F6BFF 0%, #1D4ED8 40%, #1636A8 100%)' }}
        >
          <div className="max-w-[1160px] mx-auto flex flex-col lg:flex-row gap-10 items-center">
            <div className="flex-1 w-full animate-fade-up">
              <p className="inline-flex items-center gap-2 bg-white/15 font-semibold text-xs sm:text-sm px-3.5 py-2 rounded-full m-0">
                <span className="w-2 h-2 rounded-full bg-[#4ADE80] animate-ping" />
                Cloud GST billing &amp; invoice software
              </p>

              <h1
                id="hero-h"
                className="text-[32px] sm:text-[52px] lg:text-[56px] leading-[1.08] font-extrabold my-4 tracking-[-0.025em]"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Create GST Invoices in 30 Seconds. <span className="text-[#FACC15]">Get Paid Faster.</span>
              </h1>

              <p className="text-base sm:text-[19px] leading-relaxed text-[#DCE6FF] mb-5">
                Online billing software for Indian shops, traders and small businesses. Make GST bills, manage purchases, stock and payments, and export Tally-ready reports — from any phone or laptop, saved safely in the cloud.
              </p>

              <ul className="list-none p-0 m-0 mb-6 flex flex-col gap-2.5 text-sm sm:text-[17px] font-semibold">
                <li className="flex gap-2.5 items-center">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0"><path d="M5 12l5 5 9-10" /></svg>
                  Auto GST calculation — CGST, SGST &amp; IGST
                </li>
                <li className="flex gap-2.5 items-center">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0"><path d="M5 12l5 5 9-10" /></svg>
                  100% cloud — no installation, works on any device
                </li>
                <li className="flex gap-2.5 items-center">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0"><path d="M5 12l5 5 9-10" /></svg>
                  {pubConfig.default_ai_pages || 100} AI bill scan credits/yr (1 image = 1 credit) — zero typing
                </li>
                <li className="flex gap-2.5 items-center">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0"><path d="M5 12l5 5 9-10" /></svg>
                  Tally Prime XML, e-Invoice IRN, E-Way Bill &amp; Bulk PDF ZIP
                </li>
              </ul>

              <button
                type="button"
                disabled={rzpBusy}
                onClick={handleBuyNow}
                className="cta-pulse w-full sm:w-auto inline-flex items-center justify-center gap-3 bg-[#FACC15] hover:bg-[#EAB308] text-[#0B1B3F] font-extrabold text-lg sm:text-xl px-7 sm:px-8 py-4 rounded-[14px] transition-all hover:scale-[1.02]"
              >
                <span>{rzpBusy ? 'Opening Razorpay...' : `Buy Now – ₹${basePrice}/yr`}</span>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </button>

              <p className="mt-3 text-sm sm:text-[15px] text-[#DCE6FF]">
                Only <b className="text-white">₹{monthlyEq}/month</b> · 7-day money-back guarantee · Instant activation
              </p>

              <div className="flex flex-wrap gap-2 mt-3.5">
                {['Razorpay', 'UPI', 'GPay', 'PhonePe', 'Cards', 'Netbanking'].map((badge) => (
                  <span key={badge} className="bg-white/15 text-xs sm:text-[13px] font-semibold px-3 py-1.5 rounded-md">
                    {badge}
                  </span>
                ))}
              </div>
            </div>

            {/* Interactive Mobile Phone Mockup */}
            <div className="w-full lg:w-auto flex-1 flex flex-col items-center relative py-2">
              {/* Interactive Screen Switcher */}
              <div className="mb-4 inline-flex p-1 rounded-full bg-white/15 backdrop-blur-sm">
                {[
                  { id: 'INVOICE', label: 'GST Bill' },
                  { id: 'SCAN', label: 'AI Bill Scan' },
                  { id: 'REPORTS', label: 'CA GSTR-1' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setPhoneTab(t.id)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all ${phoneTab === t.id ? 'bg-[#FACC15] text-[#0B1B3F] shadow' : 'text-white hover:bg-white/10'
                      }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="relative flex justify-center w-full max-w-[360px]">
                <div
                  className="w-[260px] sm:w-[290px] rounded-[40px] bg-[#0B1B3F] p-3 transition-transform duration-300"
                  style={{ boxShadow: '0 40px 80px rgba(0,0,0,0.35)' }}
                >
                  <div className="bg-white text-[#0B1B3F] rounded-[30px] px-4 py-5 flex flex-col gap-2.5 min-h-[305px] justify-between">
                    {phoneTab === 'INVOICE' && (
                      <>
                        <div className="flex flex-col gap-2.5 animate-fade-up">
                          <div className="flex justify-between items-center">
                            <b className="text-[#1D4ED8]" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Tax Invoice #1042</b>
                            <span className="bg-[#DCFCE7] text-[#166534] text-[11px] font-bold px-2 py-0.5 rounded-md">PAID</span>
                          </div>
                          <div className="text-[13px] text-[#4B5875]">Sharma Traders · GSTIN 27AABCA</div>
                          <div className="border-t border-dashed border-[#D5DDEE] pt-2.5 flex flex-col gap-1.5 text-[13px]">
                            <div className="flex justify-between"><span>LED Panel × 10</span><b>₹12,000</b></div>
                            <div className="flex justify-between"><span>Wiring kit × 4</span><b>₹3,200</b></div>
                            <div className="flex justify-between text-[#4B5875]"><span>CGST 9%</span><span>₹1,368</span></div>
                            <div className="flex justify-between text-[#4B5875]"><span>SGST 9%</span><span>₹1,368</span></div>
                          </div>
                          <div className="bg-[#F1F5FF] rounded-[10px] px-3 py-2.5 flex justify-between font-extrabold">
                            <span>Total</span>
                            <span>₹17,936</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setWaToast(true);
                            setTimeout(() => setWaToast(false), 2200);
                          }}
                          className="bg-[#16A34A] hover:bg-[#15803D] text-white text-center font-bold py-3 rounded-[10px] text-sm transition-colors"
                        >
                          {waToast ? '✓ PDF Sent on WhatsApp!' : 'Share on WhatsApp'}
                        </button>
                      </>
                    )}

                    {phoneTab === 'SCAN' && (
                      <>
                        <div className="flex flex-col gap-2.5 animate-fade-up">
                          <div className="flex justify-between items-center">
                            <b className="text-[#6D28D9]" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>AI Bill Scanner</b>
                            <span className="bg-[#F3EEFF] text-[#6D28D9] text-[11px] font-bold px-2 py-0.5 rounded-md">98% MATCH</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#F5F8FF] border border-[#D5DDEE] text-xs">
                            <div className="font-bold">Bharat Steel Traders</div>
                            <div className="text-[#4B5875]">GSTIN: 27AAACB3312F1Z9</div>
                            <div className="text-[#4B5875]">Inv: BST/25-26/884</div>
                          </div>
                          <div className="flex flex-col gap-1 text-xs">
                            <div className="flex justify-between"><span>MS Angle 50mm · 680 Kg</span><b>₹40,847</b></div>
                            <div className="flex justify-between text-[#4B5875]"><span>ITC (CGST+SGST 18%)</span><span>₹7,353</span></div>
                          </div>
                          <div className="bg-[#DCFCE7] text-[#166534] rounded-lg px-3 py-2 text-xs font-bold">
                            ✓ Math &amp; Duplicate Check Passed
                          </div>
                        </div>
                        <Link
                          to="/pricing"
                          className="bg-[#1D4ED8] text-white text-center font-bold py-3 rounded-[10px] text-sm"
                        >
                          Approve Purchase (₹48,200)
                        </Link>
                      </>
                    )}

                    {phoneTab === 'REPORTS' && (
                      <>
                        <div className="flex flex-col gap-2.5 animate-fade-up">
                          <div className="flex justify-between items-center">
                            <b className="text-[#1D4ED8]" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>GSTR-1 Summary</b>
                            <span className="bg-[#E8EFFF] text-[#1D4ED8] text-[11px] font-bold px-2 py-0.5 rounded-md">CA READY</span>
                          </div>
                          <div className="flex flex-col gap-1.5 text-xs pt-1">
                            <div className="p-2 rounded-lg bg-[#F5F8FF] flex justify-between">
                              <span>4A · B2B Invoices (38)</span><b>₹6,42,000</b>
                            </div>
                            <div className="p-2 rounded-lg bg-[#F5F8FF] flex justify-between">
                              <span>7 · B2C Others (14)</span><b>₹84,560</b>
                            </div>
                            <div className="p-2 rounded-lg bg-[#F5F8FF] flex justify-between">
                              <span>ITC Claimable</span><b className="text-[#16A34A]">₹38,520</b>
                            </div>
                          </div>
                        </div>
                        <Link
                          to="/pricing"
                          className="bg-[#0B1B3F] text-[#FACC15] text-center font-bold py-3 rounded-[10px] text-sm"
                        >
                          Export Excel / CSV / Tally
                        </Link>
                      </>
                    )}
                  </div>
                </div>

                {/* Floating Cards */}
                <div
                  className="hidden md:flex animate-float-slow absolute -left-8 top-12 bg-white text-[#0B1B3F] rounded-[14px] px-3.5 py-3 text-[13px] font-bold gap-2 items-center"
                  style={{ boxShadow: '0 14px 30px rgba(0,0,0,0.2)' }}
                >
                  <span className="w-[30px] h-[30px] rounded-lg bg-[#E0F2FE] text-[#0369A1] flex items-center justify-center">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z" /></svg>
                  </span>
                  Synced to cloud
                </div>

                <div
                  className="hidden md:block animate-float-delayed absolute -right-8 bottom-12 bg-white text-[#0B1B3F] rounded-[14px] px-3.5 py-3 text-[13px] font-bold"
                  style={{ boxShadow: '0 14px 30px rgba(0,0,0,0.2)' }}
                >
                  <span className="text-[#16A34A]">+ ₹17,936</span> received
                  <br />
                  <span className="text-[#4B5875] font-medium">via UPI · just now</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Customer Numbers & Review Platforms Strip */}
        <section aria-label="Customer numbers and review platforms" className="bg-[#F5F8FF] px-4 sm:px-5 py-6">
          <div className="max-w-[1160px] mx-auto flex flex-col gap-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
              {[
                ['2,400+', 'businesses billing'],
                ['48,000+', 'invoices created'],
                ['★ 4.9/5', 'from 320+ reviews'],
                ['30 sec', 'per invoice'],
              ].map(([val, lbl]) => (
                <div key={lbl}>
                  <div className="font-extrabold text-xl sm:text-2xl" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{val}</div>
                  <div className="text-xs sm:text-sm text-[#4B5875]">{lbl}</div>
                </div>
              ))}
            </div>

            <div className="pt-4 border-t border-[#E1E8F5] flex flex-wrap items-center justify-center gap-3 sm:gap-5">
              {/* Google Reviews Badge */}
              <div className="inline-flex items-center gap-2 bg-white border border-[#E1E8F5] rounded-full px-3.5 py-1.5 shadow-sm">
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                <span className="text-xs font-bold text-[#0B1B3F]">Google</span>
                <span className="text-xs font-extrabold text-[#B45309]">4.9 ★</span>
              </div>

              {/* Trustpilot Badge */}
              <div className="inline-flex items-center gap-2 bg-white border border-[#E1E8F5] rounded-full px-3.5 py-1.5 shadow-sm">
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#00B67A" d="M12 1.5l2.9 8.9h9.4l-7.6 5.5 2.9 8.9-7.6-5.5-7.6 5.5 2.9-8.9-7.6-5.5h9.4z" />
                </svg>
                <span className="text-xs font-bold text-[#0B1B3F]">Trustpilot</span>
                <span className="text-xs font-extrabold text-[#00B67A]">4.8 ★</span>
              </div>

              {/* G2 Badge */}
              <div className="inline-flex items-center gap-2 bg-white border border-[#E1E8F5] rounded-full px-3.5 py-1.5 shadow-sm">
                <span className="w-[18px] h-[18px] rounded-full bg-[#FF492C] text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                  G2
                </span>
                <span className="text-xs font-bold text-[#0B1B3F]">G2 Crowd</span>
                <span className="text-xs font-extrabold text-[#FF492C]">4.9 ★</span>
              </div>

              {/* Capterra Badge */}
              <div className="inline-flex items-center gap-2 bg-white border border-[#E1E8F5] rounded-full px-3.5 py-1.5 shadow-sm">
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#FF9D28" d="M3 4l18 4-9 13z" />
                  <path fill="#044D80" d="M12 21l9-13-7 3z" />
                </svg>
                <span className="text-xs font-bold text-[#0B1B3F]">Capterra</span>
                <span className="text-xs font-extrabold text-[#044D80]">4.8 ★</span>
              </div>
            </div>
          </div>
        </section>

        {/* Features Grid */}
        <section id="features" aria-labelledby="feat-h" className="px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[1160px] mx-auto">
            <Reveal>
              <p className="text-center text-[#1D4ED8] font-bold text-sm tracking-[0.06em] m-0">MAIN HIGHLIGHTS</p>
              <h2
                id="feat-h"
                className="text-[27px] sm:text-[40px] leading-[1.15] font-extrabold text-center mt-2.5 mb-3"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Built to save hours of billing &amp; CA work every week
              </h2>
              <p className="text-center text-base sm:text-lg text-[#4B5875] mx-auto mb-9 max-w-[680px]">
                From AI purchase scanning and dynamic UPI QR invoices to Tally Prime XML, e-Invoice IRN, TDS/TCS, and one-click bulk PDF ZIP exports.
              </p>
            </Reveal>

            {/* 3 Flagship Main Feature Spotlights */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mb-10">
              {spotlightFeatures.map((sf, idx) => (
                <Reveal key={sf.title} delay={idx * 60}>
                  <article
                    className="h-full rounded-[22px] p-6 flex flex-col justify-between gap-4 border transition-all duration-200 hover:-translate-y-1 hover:shadow-lg"
                    style={{ background: sf.bg, borderColor: sf.border }}
                  >
                    <div>
                      <span
                        className="inline-block text-[11px] font-extrabold tracking-[0.06em] px-2.5 py-1 rounded-full bg-white/90"
                        style={{ color: sf.accent }}
                      >
                        {sf.badge}
                      </span>
                      <h3
                        className="text-xl font-extrabold text-[#0B1B3F] mt-3 mb-0.5"
                        style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                      >
                        {sf.title}
                      </h3>
                      <div className="text-xs font-bold mb-2.5" style={{ color: sf.accent }}>
                        {sf.subtitle}
                      </div>
                      <p className="text-[14.5px] leading-relaxed text-[#334155] m-0">{sf.desc}</p>
                    </div>
                    <ul className="list-none p-0 m-0 flex flex-col gap-1.5 pt-3 border-t border-black/10 text-[13.5px] font-semibold text-[#0B1B3F]">
                      {sf.points.map((pt) => (
                        <li key={pt} className="flex items-center gap-2">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={sf.accent} strokeWidth="3" aria-hidden="true" className="shrink-0">
                            <path d="M5 12l5 5 9-10" />
                          </svg>
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                </Reveal>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {features.map((f, i) => (
                <Reveal key={f.title} delay={i * 35}>
                  <article className={`h-full border rounded-[18px] p-5 bg-white transition-all duration-200 hover:-translate-y-1 hover:shadow-lg ${f.badge === 'Highlight' || f.badge === 'CA Ready' ? 'border-[#BFD3FA] shadow-sm' : 'border-[#E1E8F5] hover:border-[#C9D6F2]'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="w-[46px] h-[46px] rounded-xl flex items-center justify-center"
                        style={{ background: f.bg, color: f.fg }}
                      >
                        {f.icon}
                      </span>
                      {f.badge && (
                        <span
                          className="text-[10.5px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full"
                          style={{ background: f.bg, color: f.fg }}
                        >
                          {f.badge}
                        </span>
                      )}
                    </div>
                    <h3 className="text-lg font-bold mt-3.5 mb-1.5">{f.title}</h3>
                    <p className="m-0 text-[#4B5875] text-[14.5px] leading-relaxed">{f.desc}</p>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Cloud Billing Software Section */}
        <section id="cloud" aria-labelledby="cloud-h" className="bg-[#0B1B3F] text-white px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[1160px] mx-auto flex flex-col lg:flex-row gap-10 items-center">
            <Reveal className="flex-1">
              <p className="text-[#7DD3FC] font-bold text-sm tracking-[0.06em] m-0">CLOUD BILLING SOFTWARE</p>
              <h2
                id="cloud-h"
                className="text-[27px] sm:text-[40px] leading-[1.15] font-extrabold mt-2.5 mb-3.5"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Your business, on every device. Your data, always safe.
              </h2>
              <p className="text-base sm:text-lg leading-relaxed text-[#C7D2EA] m-0">
                TechX runs in the cloud, so there&apos;s nothing to install or update. Bill from the shop counter on your phone, check reports at home on your laptop — everything stays in sync.
              </p>
            </Reveal>

            <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                { t: 'No installation', d: 'Open in browser and start billing.' },
                { t: 'Any device', d: 'Mobile, tablet, laptop or desktop.' },
                { t: 'Auto backup', d: 'Lose your phone, not your data.' },
                { t: 'Real-time sync', d: 'Same data everywhere, instantly.' },
                { t: 'Secure', d: 'Encrypted connection, private account.' },
                { t: 'Always updated', d: 'New features & GST changes, free.' },
              ].map((item, i) => (
                <Reveal key={item.t} delay={i * 50}>
                  <div className="h-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 rounded-2xl p-4 transition-colors">
                    <b className="text-[17px]">{item.t}</b>
                    <p className="mt-1.5 mb-0 text-sm text-[#C7D2EA] leading-snug">{item.d}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive GST Calculator */}
        <section id="calculator" aria-labelledby="calc-h" className="px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[1060px] mx-auto flex flex-col lg:flex-row gap-9 items-center">
            <Reveal className="flex-1">
              <p className="text-[#1D4ED8] font-bold text-sm tracking-[0.06em] m-0">FREE INTERACTIVE GST CALCULATOR</p>
              <h2
                id="calc-h"
                className="text-[27px] sm:text-[40px] leading-[1.15] font-extrabold mt-2.5 mb-3.5"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Type any amount. Watch the GST do itself.
              </h2>
              <p className="text-base sm:text-lg leading-relaxed text-[#33415C] mb-5">
                TechX does this on every invoice automatically — CGST, SGST, IGST and inclusive/exclusive totals, with zero formulas and zero mistakes.
              </p>
              <button
                type="button"
                disabled={rzpBusy}
                onClick={handleBuyNow}
                className="w-full sm:w-auto inline-flex justify-center bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-bold text-lg px-7 py-4 rounded-xl transition-colors"
              >
                {rzpBusy ? 'Opening Razorpay...' : 'I want this on every bill →'}
              </button>
            </Reveal>

            <Reveal className="flex-1 w-full">
              <div
                className="bg-white border border-[#E1E8F5] rounded-[24px] p-5 sm:p-8"
                style={{ boxShadow: '0 24px 60px rgba(29,78,216,0.12)' }}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label htmlFor="amt" className="font-semibold text-[15px]">
                    Item amount (₹)
                  </label>
                  <div className="flex gap-1.5">
                    {['1000', '10000', '50000'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmount(preset)}
                        className="px-2.5 py-1 rounded-md bg-[#F1F5FF] hover:bg-[#E1E8F5] text-[#1D4ED8] text-xs font-bold transition-colors"
                      >
                        ₹{Number(preset).toLocaleString('en-IN')}
                      </button>
                    ))}
                  </div>
                </div>

                <input
                  id="amt"
                  type="number"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full text-[24px] sm:text-[26px] font-bold px-4 py-3 border-2 border-[#C9D6F2] rounded-xl text-[#0B1B3F] tabular-nums focus:border-[#1D4ED8] focus:outline-none"
                />

                <div className="grid grid-cols-2 gap-2 mt-4">
                  <button
                    type="button"
                    onClick={() => setSupplyMode('INTRA')}
                    className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-bold border transition-colors ${supplyMode === 'INTRA' ? 'bg-[#0B1B3F] text-white border-[#0B1B3F]' : 'bg-[#F5F8FF] text-[#0B1B3F] border-[#E1E8F5]'
                      }`}
                  >
                    Same State (CGST+SGST)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSupplyMode('INTER')}
                    className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-bold border transition-colors ${supplyMode === 'INTER' ? 'bg-[#0B1B3F] text-white border-[#0B1B3F]' : 'bg-[#F5F8FF] text-[#0B1B3F] border-[#E1E8F5]'
                      }`}
                  >
                    Other State (IGST)
                  </button>
                </div>

                <div className="flex items-center justify-between mt-4 mb-2">
                  <span className="font-semibold text-[15px]">GST rate</span>
                  <button
                    type="button"
                    onClick={() => setPriceMode((m) => (m === 'EXCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE'))}
                    className="text-xs font-bold text-[#1D4ED8] hover:underline"
                  >
                    Mode: {priceMode === 'EXCLUSIVE' ? 'Tax Exclusive' : 'Tax Inclusive'} (switch)
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {[5, 12, 18, 28].map((r) => {
                    const active = rate === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRate(r)}
                        aria-pressed={active}
                        className={`min-h-[44px] py-2.5 rounded-[10px] font-bold text-sm sm:text-base border-2 transition-all ${active
                          ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white scale-[1.02]'
                          : 'border-[#C9D6F2] bg-white text-[#0B1B3F] hover:border-[#1D4ED8]'
                          }`}
                      >
                        {r}%
                      </button>
                    );
                  })}
                </div>

                <div className="mt-5 flex flex-col gap-2 text-base sm:text-[17px]">
                  <div className="flex justify-between">
                    <span className="text-[#4B5875]">Taxable value</span>
                    <b className="tabular-nums">₹{formatINRPlain(taxableBase)}</b>
                  </div>
                  {supplyMode === 'INTRA' ? (
                    <>
                      <div className="flex justify-between">
                        <span className="text-[#4B5875]">CGST ({rate / 2}%)</span>
                        <b className="tabular-nums">₹{formatINRPlain(cgst)}</b>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#4B5875]">SGST ({rate / 2}%)</span>
                        <b className="tabular-nums">₹{formatINRPlain(sgst)}</b>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between">
                      <span className="text-[#4B5875]">IGST ({rate}%)</span>
                      <b className="tabular-nums">₹{formatINRPlain(igst)}</b>
                    </div>
                  )}
                  <div className="flex justify-between bg-[#0B1B3F] text-white rounded-xl px-4 py-3.5 text-lg sm:text-[19px] mt-1">
                    <span>Invoice total</span>
                    <b className="text-[#FACC15] tabular-nums">₹{formatINRPlain(calcTotal)}</b>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        {/* Excel vs TechX Comparison Table */}
        <section aria-labelledby="cmp-h" className="bg-[#F5F8FF] px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[900px] mx-auto">
            <Reveal>
              <h2
                id="cmp-h"
                className="text-[27px] sm:text-[40px] leading-[1.15] font-extrabold text-center mb-7"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Excel &amp; register books vs TechX billing software
              </h2>
            </Reveal>
            <div className="overflow-x-auto bg-white rounded-[20px]" style={{ boxShadow: '0 10px 30px rgba(11,27,63,0.06)' }}>
              <table className="w-full min-w-[520px] border-collapse text-sm sm:text-base">
                <thead>
                  <tr className="text-left">
                    <th scope="col" className="px-4 py-4 border-b border-[#E6ECF7]"><span className="sr-only">Task</span></th>
                    <th scope="col" className="px-4 py-4 border-b border-[#E6ECF7] text-[#6B7591]">Excel / Paper</th>
                    <th scope="col" className="px-4 py-4 bg-[#1D4ED8] text-white">TechX Invoice AI</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Making a GST bill', 'Manual maths, typos', '30 sec, auto GST'],
                    ['Purchase bills', 'Type every line', 'Snap photo, AI fills it'],
                    ['Access', 'One computer / one book', 'Cloud, any device'],
                    ['Backup', 'Lost if file / book is lost', 'Automatic'],
                    ['Data for your CA', 'Days of sorting', 'Tally XML, e-Invoice IRN, GSTR-1 & ZIP'],
                  ].map(([task, oldWay, techxWay]) => (
                    <tr key={task}>
                      <th scope="row" className="text-left px-4 py-3.5 border-b border-[#EEF2F9] font-semibold">{task}</th>
                      <td className="px-4 py-3.5 border-b border-[#EEF2F9] text-[#9F1239]">{oldWay}</td>
                      <td className="px-4 py-3.5 border-b border-[#EEF2F9] bg-[#F1F5FF] font-bold">{techxWay}</td>
                    </tr>
                  ))}
                  <tr>
                    <th scope="row" className="text-left px-4 py-3.5 font-semibold">Cost</th>
                    <td className="px-4 py-3.5 text-[#9F1239]">Your time, daily</td>
                    <td className="px-4 py-3.5 bg-[#F1F5FF] font-extrabold text-[#1D4ED8]">₹{monthlyEq}/month</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Customer Reviews */}
        <section aria-labelledby="rev-h" className="px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[1160px] mx-auto">
            <Reveal>
              <p className="text-center text-[#1D4ED8] font-bold text-sm tracking-[0.06em] m-0">VERIFIED RATINGS</p>
              <h2
                id="rev-h"
                className="text-[27px] sm:text-[40px] font-extrabold text-center mt-2 mb-3"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Business owners already switched
              </h2>
              <p className="text-center text-sm sm:text-base text-[#4B5875] mb-8">
                Rated 4.9/5 across Google Reviews, Trustpilot, G2, and Capterra
              </p>
            </Reveal>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                {
                  quote: '“Before TechX I spent 2 hours every evening on Excel bills. Now GST invoices take 30 seconds on my phone.”',
                  name: 'Rajesh Kulkarni',
                  loc: 'Electronics shop, Pune',
                  platform: 'Google Review',
                  icon: (
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                    </svg>
                  ),
                },
                {
                  quote: '“The AI bill scan saves me hours of typing supplier invoices. I just verify the GSTIN and approve.”',
                  name: 'Ankit Mehta',
                  loc: 'Wholesaler, Surat',
                  platform: 'Trustpilot',
                  icon: (
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#00B67A" d="M12 1.5l2.9 8.9h9.4l-7.6 5.5 2.9 8.9-7.6-5.5-7.6 5.5 2.9-8.9-7.6-5.5h9.4z" />
                    </svg>
                  ),
                },
                {
                  quote: '“I bill from my phone anywhere and my CA downloads the GSTR-1 CSV directly at month end.”',
                  name: 'Priya Nair',
                  loc: 'Service business, Bengaluru',
                  platform: 'G2 Verified',
                  icon: (
                    <span className="w-4 h-4 rounded-full bg-[#FF492C] text-white text-[9px] font-extrabold inline-flex items-center justify-center">
                      G2
                    </span>
                  ),
                },
              ].map((r, i) => (
                <Reveal key={r.name} delay={i * 70}>
                  <figure className="h-full m-0 bg-[#F5F8FF] border border-[#E1E8F5] rounded-[20px] p-6 transition-transform duration-200 hover:-translate-y-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div aria-label="5 out of 5 stars" className="text-[#B45309] text-lg tracking-[2px]">★★★★★</div>
                        <span className="inline-flex items-center gap-1.5 bg-white border border-[#E1E8F5] rounded-full px-2.5 py-1 text-[11px] font-bold text-[#0B1B3F]">
                          {r.icon}
                          <span>{r.platform}</span>
                        </span>
                      </div>
                      <blockquote className="text-base sm:text-[17px] leading-relaxed my-3.5 font-medium">{r.quote}</blockquote>
                    </div>
                    <figcaption className="pt-2 border-t border-[#E1E8F5] text-sm">
                      <b>{r.name}</b> · <span className="text-[#4B5875]">{r.loc}</span>
                    </figcaption>
                  </figure>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Single ₹999/Year Pricing Launch Offer Card */}
        <section id="pricing" aria-labelledby="price-h" className="bg-[#F5F8FF] px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[820px] mx-auto">
            <Reveal>
              <h2
                id="price-h"
                className="text-[27px] sm:text-[40px] leading-[1.15] font-extrabold text-center mb-2"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                One simple plan. Everything included.
              </h2>
              <p className="text-center text-[#4B5875] text-base sm:text-[17px] mb-8">
                Launch offer ends in{' '}
                <b className="text-[#0B1B3F] tabular-nums">
                  {countdown.d}d {countdown.h}h {countdown.m}m {countdown.s}s
                </b>
              </p>
            </Reveal>

            <Reveal>
              <div
                className="bg-white border-[3px] border-[#1D4ED8] rounded-[28px] p-6 sm:p-9 relative"
                style={{ boxShadow: '0 30px 70px rgba(29,78,216,0.15)' }}
              >
                <div className="absolute -top-4 left-1/2 -translate-x-1/2 bg-[#FACC15] text-[#0B1B3F] font-extrabold text-[13px] px-4 py-1.5 rounded-full whitespace-nowrap">
                  LAUNCH OFFER
                </div>

                <ul className="list-none p-0 m-0 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[15px] sm:text-base">
                  {[
                    'Unlimited GST & non-GST invoices',
                    'AI bill scanning (100 credits/yr · 1 image = 1 credit)',
                    'Tally Prime XML, e-Invoice IRN & E-Way Bill JSON',
                    'Bulk finalized invoice PDFs (ZIP download)',
                    'Dynamic UPI Scan-to-Pay QR & WhatsApp share',
                    'TDS (194C/194J/194H) & TCS support',
                    'GSTR-1 JSON & 1-click GSTR-2B reconciliation',
                    'Recurring billing, inventory & multi-user roles',
                  ].map((item, idx) => (
                    <li key={idx} className="flex gap-2.5 items-center">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#16A34A" strokeWidth="3" aria-hidden="true" className="shrink-0"><path d="M5 12l5 5 9-10" /></svg>
                      <span>{idx === 1 ? `AI bill scanning (${pubConfig.default_ai_pages || 100} credits/yr · 1 image = 1 credit)` : item}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 bg-[#FEF9C3] rounded-xl px-3.5 py-3 text-[15px]">
                  <b className="text-[#854D0E]">BONUS</b> Free onboarding setup &amp; WhatsApp support included
                </div>

                <div className="border-t border-dashed border-[#C9D6F2] my-6" />

                <div className="flex flex-wrap items-end justify-between gap-3.5">
                  <div>
                    <div className="text-lg text-[#6B7591] line-through">₹2,999/yr</div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-[48px] sm:text-[58px] font-extrabold leading-none tabular-nums" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                        ₹{basePrice}
                      </span>
                      <span className="text-lg text-[#4B5875]">/year</span>
                    </div>
                    <div className="text-sm sm:text-[15px] text-[#4B5875] mt-1.5 tabular-nums">
                      + {gstPct}% GST = ₹{formatINRPlain(totalWithGst)} · just ₹{monthlyEq}/month
                    </div>
                  </div>
                  <div className="bg-[#DCFCE7] text-[#166534] font-bold rounded-xl px-3.5 py-2.5 text-sm sm:text-[15px]">
                    Less than 1 chai a day
                  </div>
                </div>

                <button
                  type="button"
                  disabled={rzpBusy}
                  onClick={handleBuyNow}
                  className="cta-pulse w-full mt-5 flex justify-center items-center gap-2.5 bg-[#FACC15] hover:bg-[#EAB308] text-[#0B1B3F] font-extrabold text-lg sm:text-xl p-4 sm:p-5 rounded-[14px] text-center transition-all hover:scale-[1.01]"
                >
                  {rzpBusy ? 'Opening Razorpay Checkout...' : `Buy Now with Razorpay – ₹${formatINRPlain(totalWithGst)}`}
                </button>

                <p className="text-center mt-3 mb-0 text-xs sm:text-sm text-[#4B5875]">
                  Secure Razorpay checkout · UPI / Cards / Netbanking · GST invoice provided
                </p>

                <div className="mt-5 flex gap-3.5 items-center bg-[#F5F8FF] rounded-2xl p-4">
                  <div className="shrink-0 w-[56px] h-[56px] sm:w-[60px] sm:h-[60px] rounded-full border-[3px] border-[#1D4ED8] text-[#1D4ED8] flex flex-col items-center justify-center font-extrabold text-lg leading-none">
                    7<span className="text-[10px]">DAYS</span>
                  </div>
                  <p className="m-0 text-sm sm:text-[15px] leading-relaxed">
                    <b className="text-base">Zero-risk guarantee.</b> Use it for 7 days. Not happy? Read our{' '}
                    <Link to="/refund" className="text-[#1D4ED8] font-semibold underline">7-day refund policy</Link>.
                  </p>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        {/* FAQ Accordion */}
        <section id="faq" aria-labelledby="faq-h" className="px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[760px] mx-auto">
            <Reveal>
              <h2
                id="faq-h"
                className="text-[27px] sm:text-[40px] font-extrabold text-center mb-7"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                GST billing software FAQs
              </h2>
            </Reveal>
            <div className="flex flex-col gap-3">
              {faqs.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q} className="bg-[#F5F8FF] rounded-[14px] px-5 py-4 transition-colors">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                      aria-expanded={isOpen}
                      className="w-full min-h-[36px] flex justify-between items-center gap-3 font-bold text-base sm:text-[17px] text-left"
                    >
                      <span>{item.q}</span>
                      <span className={`text-[#1D4ED8] text-2xl leading-none transition-transform duration-200 ${isOpen ? 'rotate-45' : ''}`}>
                        +
                      </span>
                    </button>
                    {isOpen && <p className="mt-3 mb-0 text-sm sm:text-base text-[#33415C] leading-relaxed animate-fade-up">{item.a}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section
          aria-labelledby="final-h"
          className="text-white px-4 sm:px-5 py-14 sm:py-16 text-center"
          style={{ background: 'radial-gradient(circle at 50% 0%, #2F6BFF, #1636A8)' }}
        >
          <h2
            id="final-h"
            className="text-[28px] sm:text-[42px] leading-[1.15] font-extrabold mb-3"
            style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
          >
            Your next GST invoice could take 30 seconds.
          </h2>
          <p className="text-base sm:text-lg text-[#DCE6FF] mb-6">₹{basePrice}/year · Cloud-based · Instant activation</p>
          <button
            type="button"
            disabled={rzpBusy}
            onClick={handleBuyNow}
            className="cta-pulse w-full sm:w-auto inline-flex justify-center items-center gap-2.5 bg-[#FACC15] hover:bg-[#EAB308] text-[#0B1B3F] font-extrabold text-lg sm:text-xl px-8 py-4 rounded-[14px] transition-colors"
          >
            {rzpBusy ? 'Opening Razorpay...' : `Buy Now – ₹${basePrice}/yr →`}
          </button>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-[#0B1B3F] text-[#A9B5CF] px-5 pt-7 pb-24 sm:pb-10 text-center text-sm">
        <p className="m-0 mb-2 text-white font-bold">TechX Invoice AI — Cloud GST Billing &amp; Invoice Software</p>
        <p className="m-0 flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <Link to="/pricing" className="text-[#A9B5CF] hover:text-white">Buy ₹{basePrice}/yr</Link> ·{' '}
          <Link to="/login" className="text-[#A9B5CF] hover:text-white">Client Login</Link> ·{' '}
          <Link to="/privacy" className="text-[#A9B5CF] hover:text-white">Privacy Policy</Link> ·{' '}
          <Link to="/terms" className="text-[#A9B5CF] hover:text-white">Terms of Service</Link> ·{' '}
          <Link to="/refund" className="text-[#A9B5CF] hover:text-white">Refund Policy</Link>
        </p>
      </footer>

      {/* Mobile Sticky Bottom Offer Bar */}
      <div
        className="sm:hidden fixed bottom-0 inset-x-0 z-20 bg-white border-t border-[#E6ECF7] px-4 py-2.5 flex items-center justify-between gap-3"
        style={{ boxShadow: '0 -6px 20px rgba(0,0,0,0.1)' }}
      >
        <div className="text-[13px] leading-tight">
          <b className="text-lg">₹{basePrice}/yr</b>
          <br />
          <span className="text-[#4B5875]">+GST · ₹{monthlyEq}/month</span>
        </div>
        <button
          type="button"
          disabled={rzpBusy}
          onClick={handleBuyNow}
          className="bg-[#FACC15] hover:bg-[#EAB308] text-[#0B1B3F] font-extrabold px-5 py-3 rounded-xl text-base"
        >
          {rzpBusy ? 'Opening...' : 'Buy Now →'}
        </button>
      </div>

      {/* Floating WhatsApp Support Button */}
      <a
        href="https://wa.me/919823045120"
        target="_blank"
        rel="noreferrer"
        aria-label="Chat with us on WhatsApp"
        className="fixed right-4 bottom-20 sm:bottom-5 z-30 w-[56px] h-[56px] rounded-full bg-[#16A34A] flex items-center justify-center transition-transform hover:scale-105"
        style={{ boxShadow: '0 10px 24px rgba(22,163,74,0.4)' }}
      >
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" aria-hidden="true">
          <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5z" />
          <path d="M9 9.5c0 3 2.5 5.5 5.5 5.5" />
        </svg>
      </a>
    </div>
  );
}

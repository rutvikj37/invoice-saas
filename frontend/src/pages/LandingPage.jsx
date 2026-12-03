import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api/client.js';
import { launchDirectRazorpay, loadRazorpayScript } from '../utils/razorpayCheckout.js';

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
  const [heroMedia, setHeroMedia] = useState('VIDEO'); // VIDEO | MOCKUP
  const [phoneTab, setPhoneTab] = useState('INVOICE'); // INVOICE | SCAN | REPORTS
  const [videoMuted, setVideoMuted] = useState(true);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [videoProgress, setVideoProgress] = useState(0);
  const videoRef = useRef(null);
  const hasRestartedWithSoundRef = useRef(false);
  const [waToast, setWaToast] = useState(false);
  const [rzpBusy, setRzpBusy] = useState(false);
  const [rzpError, setRzpError] = useState('');
  const [activePromo, setActivePromo] = useState(null);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [showPromoPopup, setShowPromoPopup] = useState(false);
  const [showSampleInvoice, setShowSampleInvoice] = useState(false);

  const dismissPromoPopup = () => {
    setShowPromoPopup(false);
    if (activePromo?.code) {
      const until = String(Date.now() + 24 * 60 * 60 * 1000);
      try {
        sessionStorage.setItem(`tx_promo_dismissed_${activePromo.code}`, '1');
        localStorage.setItem(`tx_promo_dismissed_until_${activePromo.code}`, until);
      } catch {
        // ignore storage restrictions
      }
    }
  };

  const handleApplyPromo = async (codeOverride, options = {}) => {
    const { closePopupOnSuccess = false, buyAfterApply = false, scrollToPricing = false } =
      typeof options === 'boolean' ? { closePopupOnSuccess: options } : options;
    const code = String(codeOverride ?? promoInput).trim().toUpperCase();
    if (!code) {
      setPromoError('Please enter a promo code.');
      return;
    }
    setPromoError('');
    setPromoBusy(true);
    try {
      const res = await apiRequest('/billing/promo/validate', {
        method: 'POST',
        body: { code },
      });
      setAppliedPromo({
        ...res.promo,
        discountInr: res.discountInr,
        subtotal: res.subtotal,
        gstAmount: res.gstAmount,
        totalAmount: res.totalAmount,
      });
      setPromoInput(res.promo.code);
      if (closePopupOnSuccess) {
        setShowPromoPopup(false);
      }
      if (buyAfterApply) {
        launchDirectRazorpay({
          navigate,
          setBusy: setRzpBusy,
          setError: setRzpError,
          promoCode: res.promo.code,
        });
      } else if (scrollToPricing) {
        document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err.message || 'Invalid or expired promo code.');
    } finally {
      setPromoBusy(false);
    }
  };

  const clearPromo = () => {
    setAppliedPromo(null);
    setPromoError('');
    setPromoInput('');
  };

  const handleBuyNow = () => {
    launchDirectRazorpay({
      navigate,
      setBusy: setRzpBusy,
      setError: setRzpError,
      promoCode: appliedPromo?.code || '',
    });
  };

  // Interactive GST Calculator state
  const [amount, setAmount] = useState('10000');
  const [rate, setRate] = useState(18);
  const [supplyMode, setSupplyMode] = useState('INTRA'); // INTRA | INTER
  const [priceMode, setPriceMode] = useState('EXCLUSIVE'); // EXCLUSIVE | INCLUSIVE

  const [openFaq, setOpenFaq] = useState(0);
  const [pubConfig, setPubConfig] = useState({
    annual_base_price: 1999,
    gst_rate: 18,
    default_ai_pages: 100,
  });

  useEffect(() => {
    loadRazorpayScript();
    apiRequest('/billing/public-config')
      .then((d) => {
        if (d.config) setPubConfig(d.config);
        if (d.activePromo) setActivePromo(d.activePromo);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || heroMedia !== 'VIDEO') return;
    v.muted = videoMuted;
    if (videoPlaying) {
      v.play().catch(() => {});
    }
  }, [heroMedia, videoMuted, videoPlaying]);

  const handleVideoToggleSound = (e) => {
    e?.stopPropagation?.();
    const v = videoRef.current;
    if (!v) return;
    if (videoMuted) {
      if (!hasRestartedWithSoundRef.current) {
        v.currentTime = 0;
        hasRestartedWithSoundRef.current = true;
      }
      v.muted = false;
      setVideoMuted(false);
      v.play().catch(() => {});
      setVideoPlaying(true);
    } else {
      v.muted = true;
      setVideoMuted(true);
    }
  };

  const handleVideoPlayPause = (e) => {
    e?.stopPropagation?.();
    const v = videoRef.current;
    if (!v) return;
    if (videoMuted) {
      handleVideoToggleSound(e);
      return;
    }
    if (v.paused) {
      v.play().catch(() => {});
      setVideoPlaying(true);
    } else {
      v.pause();
      setVideoPlaying(false);
    }
  };

  // High-converting CRO popup triggers: 6s engaged time OR ~38% scroll OR exit-intent (with 24h cooldown)
  useEffect(() => {
    if (!activePromo || appliedPromo || rzpBusy) return undefined;
    let dismissed = false;
    try {
      const sess = sessionStorage.getItem(`tx_promo_dismissed_${activePromo.code}`) === '1';
      const until = Number(localStorage.getItem(`tx_promo_dismissed_until_${activePromo.code}`) || 0);
      dismissed = sess || (Number.isFinite(until) && until > Date.now());
    } catch {
      dismissed = false;
    }
    if (dismissed) return undefined;

    let fired = false;
    const triggerPopup = () => {
      if (fired) return;
      fired = true;
      setShowPromoPopup(true);
    };

    const timer = setTimeout(triggerPopup, 6000);
    const onScroll = () => {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      if (window.scrollY / maxScroll >= 0.38) triggerPopup();
    };
    const onMouseLeave = (e) => {
      if (e.clientY <= 8) triggerPopup();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [activePromo, appliedPromo, rzpBusy]);

  useEffect(() => {
    if (!showPromoPopup && !showSampleInvoice) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (showSampleInvoice) setShowSampleInvoice(false);
        if (showPromoPopup) dismissPromoPopup();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPromoPopup, showSampleInvoice, activePromo]);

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

  const basePrice = Number(pubConfig.annual_base_price || 1999);
  const effectiveBasePrice = appliedPromo ? Number(appliedPromo.subtotal) : basePrice;
  const basePriceLabel = basePrice.toLocaleString('en-IN');
  const effectivePriceLabel = effectiveBasePrice.toLocaleString('en-IN');
  const gstPct = Number(pubConfig.gst_rate || 18);
  const totalWithGst = appliedPromo ? Number(appliedPromo.totalAmount) : basePrice * (1 + gstPct / 100);
  const monthlyEq = Math.round(effectiveBasePrice / 12);

  const features = [
    {
      title: 'GST & non-GST invoices',
      desc: 'Tax invoices, quotations, challans, exports & 6 PDF templates.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
          <path d="M14 3v6h6M8 13h8M8 17h5" />
        </svg>
      ),
    },
    {
      badge: `${pubConfig.default_ai_pages || 100} SCANS/YR`,
      highlight: true,
      cardBg: '#F9F6FF',
      cardBorder: '#D8B4FE',
      title: 'AI bill scanning',
      desc: 'Snap vendor bills (1 image = 1 credit) — zero manual entry.',
      bg: '#F3EEFF',
      fg: '#6D28D9',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8" />
        </svg>
      ),
    },
    {
      badge: 'CA READY',
      highlight: true,
      cardBg: '#F4F8FF',
      cardBorder: '#93C5FD',
      title: 'Tally XML, IRN & ZIP',
      desc: 'Tally Prime XML, e-Invoice IRN, E-Way Bill, GSTR-2B & PDF ZIP.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        </svg>
      ),
    },
    {
      badge: 'FAST PAY',
      highlight: true,
      cardBg: '#F2FDF5',
      cardBorder: '#86EFAC',
      title: 'UPI Pay QR & WhatsApp',
      desc: 'Dynamic Scan-to-Pay QR, e-signatures & WhatsApp reminders.',
      bg: '#DCFCE7',
      fg: '#15803D',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5z" />
        </svg>
      ),
    },
    {
      title: 'Purchases, POs & TDS',
      desc: 'Vendor bills, ITC tracking, 194C/194J TDS & TCS.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="9" cy="20" r="1.5" />
          <circle cx="18" cy="20" r="1.5" />
          <path d="M2 3h3l2.5 12h11L21 7H6" />
        </svg>
      ),
    },
    {
      title: 'Inventory & stock alerts',
      desc: 'Auto stock updates on finalized sales & approved purchases.',
      bg: '#E8EFFF',
      fg: '#1D4ED8',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" />
        </svg>
      ),
    },
    {
      title: 'Recurring & expenses',
      desc: 'Auto monthly invoices, payment receipts & expense ITC.',
      bg: '#DCFCE7',
      fg: '#15803D',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="2" y="6" width="20" height="13" rx="2" />
          <path d="M2 10h20M6 15h4" />
        </svg>
      ),
    },
    {
      title: 'Multi-company & RBAC',
      desc: 'Multiple GSTINs, staff/CA permissions, OTP login & AI Assistant.',
      bg: '#E0F2FE',
      fg: '#0369A1',
      icon: (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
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
    {
      q: 'Do I get a GST Tax Invoice to claim 18% Input Tax Credit (ITC)?',
      a: 'Yes. Immediately after payment you receive a proper GST Tax Invoice with SAC 998314 and your GSTIN so your business can claim full 18% Input Tax Credit.',
    },
    {
      q: 'How does the 7-day money-back guarantee work?',
      a: 'Try TechX for 7 days across desktop and mobile. If it does not fit your workflow, message us on WhatsApp (+91 92270 48595) or email billing@techxsolutions.io within 7 days for a full refund.',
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
          className="cta-pulse hidden sm:inline-flex items-center gap-1.5 bg-gradient-to-r from-[#FACC15] via-[#FDE047] to-[#FACC15] text-[#0B1B3F] font-extrabold text-sm px-4 py-1.5 rounded-lg cursor-pointer"
        >
          <span>{rzpBusy ? 'Opening...' : 'Claim Offer'}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="cta-arrow"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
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
          className="text-white px-4 sm:px-5 pt-5 pb-10 sm:pt-8 sm:pb-16"
          style={{ background: 'radial-gradient(circle at 80% 10%, #2F6BFF 0%, #1D4ED8 40%, #1636A8 100%)' }}
        >
          <div className="max-w-[1160px] mx-auto flex flex-col lg:flex-row gap-8 lg:gap-10 items-center">
            <div className="flex-1 w-full animate-fade-up">
              <p className="inline-flex items-center gap-2 bg-white/15 font-semibold text-xs sm:text-sm px-3 py-1.5 rounded-full m-0">
                <span className="w-2 h-2 rounded-full bg-[#4ADE80] animate-ping" />
                Cloud GST billing &amp; invoice software
              </p>

              <h1
                id="hero-h"
                className="text-[28px] sm:text-[52px] lg:text-[56px] leading-[1.08] font-extrabold my-3 sm:my-4 tracking-[-0.025em]"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Create GST Invoices in 30 Seconds. <span className="text-[#FACC15]">Get Paid Faster.</span>
              </h1>

              <p className="text-sm sm:text-[18px] leading-relaxed text-[#DCE6FF] mb-4 sm:mb-5">
                Online billing software for Indian shops, traders &amp; SMEs. Make GST bills, scan purchase invoices with AI, track stock, and export CA-ready Tally reports from any phone or laptop.
              </p>

              <ul className="list-none p-0 m-0 mb-4 sm:mb-6 grid grid-cols-2 sm:grid-cols-1 gap-x-2.5 gap-y-2 text-[12px] sm:text-[17px] font-semibold">
                <li className="flex gap-1.5 sm:gap-2.5 items-center">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0 sm:w-5 sm:h-5"><path d="M5 12l5 5 9-10" /></svg>
                  <span>Auto CGST / SGST &amp; IGST</span>
                </li>
                <li className="flex gap-1.5 sm:gap-2.5 items-center">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0 sm:w-5 sm:h-5"><path d="M5 12l5 5 9-10" /></svg>
                  <span>100% cloud, mobile + PC</span>
                </li>
                <li className="flex gap-1.5 sm:gap-2.5 items-center">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0 sm:w-5 sm:h-5"><path d="M5 12l5 5 9-10" /></svg>
                  <span>{pubConfig.default_ai_pages || 100} AI bill scans/yr</span>
                </li>
                <li className="flex gap-1.5 sm:gap-2.5 items-center">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="3" aria-hidden="true" className="shrink-0 sm:w-5 sm:h-5"><path d="M5 12l5 5 9-10" /></svg>
                  <span>Tally XML, IRN &amp; PDF ZIP</span>
                </li>
              </ul>

              <div className="mb-3.5 sm:mb-4 inline-flex flex-wrap items-center gap-2.5 sm:gap-3 bg-[#0B1B3F]/45 border border-white/20 rounded-2xl px-3.5 sm:px-4 py-2 sm:py-2.5">
                <span className="text-xl sm:text-[28px] font-extrabold text-[#FCA5A5] line-through decoration-[#EF4444] decoration-[3px] tabular-nums">
                  ₹5,000
                </span>
                <div className="flex items-baseline gap-1">
                  <span
                    className="text-[28px] sm:text-[40px] font-extrabold leading-none text-[#FACC15] tabular-nums"
                    style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                  >
                    ₹{effectivePriceLabel}
                  </span>
                  <span className="text-sm sm:text-lg font-bold text-white">/year</span>
                </div>
                <span className="bg-[#DC2626] text-white text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider px-2 sm:px-2.5 py-1 rounded-full">
                  {appliedPromo ? `Save ₹${3001 + Math.round(appliedPromo.discountInr)}` : 'Save 60%'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  disabled={rzpBusy}
                  onClick={handleBuyNow}
                  className="cta-pulse w-full sm:w-auto inline-flex items-center justify-center gap-3 bg-gradient-to-r from-[#FACC15] via-[#FDE047] to-[#FACC15] hover:from-[#FDE047] hover:to-[#EAB308] text-[#0B1B3F] font-extrabold text-lg sm:text-xl px-7 sm:px-9 py-3.5 sm:py-4 rounded-[14px] cursor-pointer"
                >
                  <span>{rzpBusy ? 'Opening Razorpay...' : `Buy Now – ₹${effectivePriceLabel}/yr`}</span>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="cta-arrow"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSampleInvoice(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 sm:border sm:border-white/35 sm:hover:bg-white/10 text-white/95 hover:text-white font-semibold text-xs sm:text-sm py-1.5 sm:px-4 sm:py-3 rounded-xl transition-colors cursor-pointer"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>
                  <span className="underline sm:no-underline">View Sample GST Invoice</span>
                </button>
              </div>

              <p className="mt-2.5 sm:mt-3 text-xs sm:text-[15px] text-[#DCE6FF]">
                Only <b className="text-white">₹{monthlyEq}/month</b> · 7-day money-back guarantee · Instant activation
              </p>

              <div className="hidden sm:flex flex-wrap gap-2 mt-3.5">
                {['Razorpay', 'UPI', 'GPay', 'PhonePe', 'Cards', 'Netbanking'].map((badge) => (
                  <span key={badge} className="bg-white/15 text-xs sm:text-[13px] font-semibold px-3 py-1.5 rounded-md">
                    {badge}
                  </span>
                ))}
              </div>
            </div>

            {/* Autoplay VSL Reel Video + Interactive Phone Showcase */}
            <div className="w-full lg:w-[370px] shrink-0 flex flex-col items-center relative py-2">
              {/* Switch between Autoplay 44s Video Demo and Interactive App Mockup */}
              <div className="mb-3.5 inline-flex p-1 rounded-full bg-white/15 backdrop-blur-sm">
                <button
                  type="button"
                  onClick={() => setHeroMedia('VIDEO')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                    heroMedia === 'VIDEO' ? 'bg-[#FACC15] text-[#0B1B3F] shadow' : 'text-white hover:bg-white/10'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full bg-[#DC2626] animate-pulse" />
                  <span>44s Video Demo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHeroMedia('MOCKUP')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    heroMedia === 'MOCKUP' ? 'bg-[#FACC15] text-[#0B1B3F] shadow' : 'text-white hover:bg-white/10'
                  }`}
                >
                  Interactive Screens
                </button>
              </div>

              {heroMedia === 'VIDEO' ? (
                <div className="relative flex flex-col items-center w-full">
                  <div
                    onClick={handleVideoPlayPause}
                    className="relative w-[248px] sm:w-[276px] aspect-[9/16] rounded-[34px] bg-[#06112B] p-2.5 border border-white/20 cursor-pointer group select-none"
                    style={{ boxShadow: '0 36px 80px rgba(0,0,0,0.45)' }}
                  >
                    <div className="relative w-full h-full rounded-[24px] overflow-hidden bg-[#0B1B3F]">
                      <video
                        ref={videoRef}
                        src="/demo-reel.mp4"
                        poster="/demo-reel-poster.jpg"
                        autoPlay
                        muted
                        loop
                        playsInline
                        preload="auto"
                        onPlay={() => setVideoPlaying(true)}
                        onPause={() => setVideoPlaying(false)}
                        onTimeUpdate={(e) => {
                          const v = e.currentTarget;
                          if (v.duration) setVideoProgress((v.currentTime / v.duration) * 100);
                        }}
                        className="w-full h-full object-cover"
                      />

                      {/* Prominent VSL Unmute CTA overlay while muted */}
                      {videoMuted && (
                        <button
                          type="button"
                          onClick={handleVideoToggleSound}
                          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-[#FACC15] hover:bg-[#FDE047] text-[#0B1B3F] font-extrabold text-xs sm:text-sm px-4 py-2.5 rounded-full shadow-2xl border-2 border-white inline-flex items-center gap-2 transition-transform group-hover:scale-105 cursor-pointer whitespace-nowrap"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                            <path d="M11 5L6 9H2v6h4l5 4V5z" />
                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                          </svg>
                          <span>Tap for Sound</span>
                        </button>
                      )}

                      {/* Bottom gradient controls */}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent pt-6 pb-2.5 px-3 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2 text-white text-[11px] font-semibold">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={videoPlaying ? 'Pause video' : 'Play video'}
                              onClick={(e) => {
                                e.stopPropagation();
                                const v = videoRef.current;
                                if (!v) return;
                                if (v.paused) {
                                  v.play().catch(() => {});
                                  setVideoPlaying(true);
                                } else {
                                  v.pause();
                                  setVideoPlaying(false);
                                }
                              }}
                              className="w-6 h-6 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer"
                            >
                              {videoPlaying ? '❚❚' : '▶'}
                            </button>
                            <span className="text-[#FDE68A]">TechX Live Demo</span>
                          </div>
                          <button
                            type="button"
                            aria-label={videoMuted ? 'Unmute video' : 'Mute video'}
                            onClick={handleVideoToggleSound}
                            className="px-2 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[10px] font-bold cursor-pointer"
                          >
                            {videoMuted ? '🔇 Muted' : '🔊 Sound On'}
                          </button>
                        </div>
                        <div className="w-full h-1 rounded-full bg-white/25 overflow-hidden">
                          <div
                            className="h-full bg-[#FACC15] transition-all duration-150"
                            style={{ width: `${Math.min(100, Math.max(0, videoProgress))}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                  <p className="mt-2.5 mb-0 text-xs text-[#DCE6FF] text-center font-medium">
                    Watch how businesses create GST bills in 30 sec
                  </p>
                </div>
              ) : (
                <div className="w-full flex flex-col items-center">
                  <div className="mb-3 inline-flex p-1 rounded-full bg-white/10">
                    {[
                      { id: 'INVOICE', label: 'GST Bill' },
                      { id: 'SCAN', label: 'AI Bill Scan' },
                      { id: 'REPORTS', label: 'CA GSTR-1' },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setPhoneTab(t.id)}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                          phoneTab === t.id ? 'bg-white text-[#0B1B3F] shadow' : 'text-white/85 hover:bg-white/10'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative flex justify-center w-full max-w-[360px]">
                    <div
                      className="w-[260px] sm:w-[285px] rounded-[40px] bg-[#0B1B3F] p-3 transition-transform duration-300"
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
              )}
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
        <section id="features" aria-labelledby="feat-h" className="px-4 sm:px-5 py-10 sm:py-14">
          <div className="max-w-[1160px] mx-auto">
            <Reveal>
              <p className="text-center text-[#1D4ED8] font-bold text-xs tracking-[0.08em] m-0 uppercase">Features &amp; Highlights</p>
              <h2
                id="feat-h"
                className="text-[26px] sm:text-[36px] leading-[1.15] font-extrabold text-center mt-2 mb-2"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Everything your business needs in one place
              </h2>
              <p className="text-center text-sm sm:text-base text-[#4B5875] mx-auto mb-7 max-w-[720px]">
                GST billing, AI bill scanning, Tally XML, e-Invoice IRN, TDS/TCS &amp; instant UPI QR.
              </p>
            </Reveal>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {features.map((f, i) => (
                <Reveal key={f.title} delay={i * 30}>
                  <article
                    className={`h-full border rounded-2xl p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${f.highlight ? 'shadow-sm' : 'bg-white border-[#E1E8F5]'}`}
                    style={f.highlight ? { background: f.cardBg, borderColor: f.cardBorder } : undefined}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="w-10 h-10 rounded-xl flex items-center justify-center"
                        style={{ background: f.highlight ? '#FFFFFF' : f.bg, color: f.fg }}
                      >
                        {f.icon}
                      </span>
                      {f.badge && (
                        <span
                          className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white"
                          style={{ color: f.fg }}
                        >
                          {f.badge}
                        </span>
                      )}
                    </div>
                    <h3 className="text-[16px] font-bold mt-2.5 mb-1 text-[#0B1B3F]">{f.title}</h3>
                    <p className="m-0 text-[#4B5875] text-[13.5px] leading-snug">{f.desc}</p>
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

        {/* Excel & Legacy Apps vs TechX Comparison Table */}
        <section aria-labelledby="cmp-h" className="bg-[#F5F8FF] px-4 sm:px-5 py-12 sm:py-[72px]">
          <div className="max-w-[1000px] mx-auto">
            <Reveal>
              <h2
                id="cmp-h"
                className="text-[26px] sm:text-[38px] leading-[1.15] font-extrabold text-center mb-7"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Why switch from Excel &amp; expensive billing apps to TechX
              </h2>
            </Reveal>
            <div className="overflow-x-auto bg-white rounded-[20px]" style={{ boxShadow: '0 10px 30px rgba(11,27,63,0.06)' }}>
              <table className="w-full min-w-[640px] border-collapse text-sm sm:text-base">
                <thead>
                  <tr className="text-left">
                    <th scope="col" className="px-4 py-4 border-b border-[#E6ECF7]"><span className="sr-only">Feature</span></th>
                    <th scope="col" className="px-4 py-4 border-b border-[#E6ECF7] text-[#6B7591]">Excel / Paper</th>
                    <th scope="col" className="px-4 py-4 border-b border-[#E6ECF7] text-[#6B7591]">Legacy Billing Apps</th>
                    <th scope="col" className="px-4 py-4 bg-[#1D4ED8] text-white">TechX Invoice AI</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Making a GST bill', 'Manual maths, typos', 'Clunky, desktop-locked', '30 sec, auto GST + UPI QR'],
                    ['Purchase bill entry', 'Type every item line', 'Paid add-on / manual', 'Snap photo, AI fills it'],
                    ['Cloud access & sync', 'One PC / one register', 'Paid sync or single device', 'Mobile + PC, real-time sync'],
                    ['CA exports (Tally & IRN)', 'Days of sorting', 'Extra AMC / paid plan', '1-click Tally XML, IRN & ZIP'],
                    ['Backup & data safety', 'Lost if PC crashes', 'Manual backup / dongle', 'Automatic encrypted cloud'],
                  ].map(([task, oldWay, legacyWay, techxWay]) => (
                    <tr key={task}>
                      <th scope="row" className="text-left px-4 py-3.5 border-b border-[#EEF2F9] font-semibold">{task}</th>
                      <td className="px-4 py-3.5 border-b border-[#EEF2F9] text-[#9F1239]">{oldWay}</td>
                      <td className="px-4 py-3.5 border-b border-[#EEF2F9] text-[#64748B]">{legacyWay}</td>
                      <td className="px-4 py-3.5 border-b border-[#EEF2F9] bg-[#F1F5FF] font-bold text-[#0B1B3F]">{techxWay}</td>
                    </tr>
                  ))}
                  <tr>
                    <th scope="row" className="text-left px-4 py-3.5 font-semibold">Annual cost</th>
                    <td className="px-4 py-3.5 text-[#9F1239]">Daily wasted hours</td>
                    <td className="px-4 py-3.5 text-[#64748B]">₹3,500 – ₹22,500+/yr</td>
                    <td className="px-4 py-3.5 bg-[#F1F5FF] font-extrabold text-[#1D4ED8]">₹{effectivePriceLabel}/yr (₹{monthlyEq}/mo)</td>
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

                <div className="flex flex-wrap items-center justify-between gap-4 bg-[#EFF6FF] border-2 border-[#1D4ED8]/30 rounded-2xl p-4 sm:p-5">
                  <div>
                    <div className="flex items-center gap-3 mb-2">
                      <span className="text-2xl sm:text-3xl font-extrabold text-[#64748B] line-through decoration-[#DC2626] decoration-[3px] tabular-nums">
                        ₹5,000/yr
                      </span>
                      <span className="bg-[#DC2626] text-white text-xs font-extrabold uppercase tracking-wide px-3 py-1 rounded-full">
                        Save 60%
                      </span>
                    </div>
                    <div className="inline-flex items-baseline gap-2 bg-[#FEF08A]/70 border border-[#FACC15] rounded-xl px-3.5 py-2">
                      {appliedPromo && (
                        <span className="text-lg sm:text-xl font-bold text-[#64748B] line-through tabular-nums">
                          ₹{basePriceLabel}
                        </span>
                      )}
                      <span className="text-[44px] sm:text-[56px] font-extrabold leading-none tabular-nums text-[#1D4ED8]" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                        ₹{effectivePriceLabel}
                      </span>
                      <span className="text-lg sm:text-xl font-extrabold text-[#0B1B3F]">/year</span>
                    </div>
                    <div className="text-sm sm:text-[15px] text-[#4B5875] mt-2 tabular-nums font-medium">
                      + {gstPct}% GST = ₹{formatINRPlain(totalWithGst)} · just <b className="text-[#0B1B3F]">₹{monthlyEq}/month</b>
                    </div>
                  </div>
                  <div className="bg-[#DCFCE7] text-[#166534] font-bold rounded-xl px-4 py-2.5 text-sm sm:text-[15px] border border-[#BBF7D0]">
                    {appliedPromo
                      ? `Promo ${appliedPromo.code} Active · Extra ₹${appliedPromo.discountInr} Off`
                      : 'Limited Launch Offer · Flat ₹3,001 Off'}
                  </div>
                </div>

                {/* Promo Code Box */}
                <div className="mt-4 rounded-xl border border-[#DCE6FF] bg-[#F8FAFF] p-3.5 flex flex-col gap-2">
                  {appliedPromo ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-lg px-3 py-2">
                      <span>
                        Applied <strong>{appliedPromo.code}</strong> · Flat <strong>₹{appliedPromo.discountInr}</strong> deducted before GST (you save extra ₹{formatINRPlain(basePrice * (1 + gstPct / 100) - totalWithGst)} total)
                      </span>
                      <button
                        type="button"
                        onClick={clearPromo}
                        className="font-bold underline hover:no-underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={promoInput}
                          onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                          placeholder="Enter promo code"
                          aria-label="Promo code"
                          className="flex-1 h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-sm font-mono uppercase text-[#0B1B3F]"
                        />
                        <button
                          type="button"
                          disabled={promoBusy}
                          onClick={() => handleApplyPromo()}
                          className="h-10 px-4 rounded-lg bg-[#0B1B3F] hover:bg-[#1E3A8A] text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {promoBusy ? 'Checking...' : 'Apply'}
                        </button>
                      </div>
                      {activePromo && (
                        <button
                          type="button"
                          onClick={() => setShowPromoPopup(true)}
                          className="self-start text-xs font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                        >
                          View limited-time ₹{activePromo.discountInr} off promo code →
                        </button>
                      )}
                    </>
                  )}
                  {promoError && <p className="text-xs font-semibold text-[#DC2626] m-0">{promoError}</p>}
                </div>

                <button
                  type="button"
                  disabled={rzpBusy}
                  onClick={handleBuyNow}
                  className="cta-pulse w-full mt-5 flex justify-center items-center gap-2.5 bg-gradient-to-r from-[#FACC15] via-[#FDE047] to-[#FACC15] hover:from-[#FDE047] hover:to-[#EAB308] text-[#0B1B3F] font-extrabold text-lg sm:text-xl p-4 sm:p-5 rounded-[14px] text-center cursor-pointer"
                >
                  <span>{rzpBusy ? 'Opening Razorpay Checkout...' : `Buy Now with Razorpay – ₹${formatINRPlain(totalWithGst)}`}</span>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="cta-arrow"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                </button>

                <p className="text-center mt-3 mb-0 text-xs sm:text-sm text-[#4B5875]">
                  Secure Razorpay checkout · UPI / Cards / Netbanking · GST tax invoice for 18% ITC provided
                </p>

                {/* What happens after you pay — 3-step reassurance */}
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-2xl bg-[#F8FAFF] border border-[#DCE6FF] p-3 text-center text-xs">
                  <div className="px-2 py-1.5">
                    <div className="font-extrabold text-[#1D4ED8]">1. Pay on Razorpay</div>
                    <div className="text-[#4B5875] mt-0.5">UPI, GPay, PhonePe or Card</div>
                  </div>
                  <div className="px-2 py-1.5 sm:border-x border-[#DCE6FF]">
                    <div className="font-extrabold text-[#1D4ED8]">2. Instant Account Setup</div>
                    <div className="text-[#4B5875] mt-0.5">Set password immediately on screen</div>
                  </div>
                  <div className="px-2 py-1.5">
                    <div className="font-extrabold text-[#1D4ED8]">3. Start Billing in 30s</div>
                    <div className="text-[#4B5875] mt-0.5">All features unlocked + GST invoice</div>
                  </div>
                </div>

                {/* Pre-sale WhatsApp & Sample Invoice helper links */}
                <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs sm:text-[13px]">
                  <button
                    type="button"
                    onClick={() => setShowSampleInvoice(true)}
                    className="font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    Preview Sample GST Invoice →
                  </button>
                  <span className="text-[#CBD5E1]">|</span>
                  <a
                    href="https://wa.me/919227048595?text=Hi%2C%20I%20have%20a%20question%20before%20buying%20TechX%20Invoice%20AI"
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold text-[#15803D] hover:underline"
                  >
                    Questions before paying? WhatsApp +91 92270 48595 →
                  </a>
                </div>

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
          <p className="text-base sm:text-lg text-[#DCE6FF] mb-6">₹{effectivePriceLabel}/year · Cloud-based · Instant activation</p>
          <button
            type="button"
            disabled={rzpBusy}
            onClick={handleBuyNow}
            className="cta-pulse w-full sm:w-auto inline-flex justify-center items-center gap-2.5 bg-gradient-to-r from-[#FACC15] via-[#FDE047] to-[#FACC15] hover:from-[#FDE047] hover:to-[#EAB308] text-[#0B1B3F] font-extrabold text-lg sm:text-xl px-8 py-4 rounded-[14px] cursor-pointer"
          >
            <span>{rzpBusy ? 'Opening Razorpay...' : `Buy Now – ₹${effectivePriceLabel}/yr`}</span>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="cta-arrow"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </button>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-[#0B1B3F] text-[#A9B5CF] px-5 pt-7 pb-24 sm:pb-10 text-center text-sm">
        <p className="m-0 mb-2 text-white font-bold">TechX Invoice AI — Cloud GST Billing &amp; Invoice Software</p>
        <p className="m-0 flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <Link to="/pricing" className="text-[#A9B5CF] hover:text-white">Buy ₹{basePriceLabel}/yr</Link> ·{' '}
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
          <div className="flex items-baseline gap-1.5">
            <span className="text-xs font-bold text-[#94A3B8] line-through decoration-[#EF4444]">₹5,000</span>
            <b className="text-lg text-[#0B1B3F]">₹{effectivePriceLabel}/yr</b>
          </div>
          <span className="text-[#4B5875]">+GST · ₹{monthlyEq}/month</span>
        </div>
        <button
          type="button"
          disabled={rzpBusy}
          onClick={handleBuyNow}
          className="cta-pulse bg-gradient-to-r from-[#FACC15] via-[#FDE047] to-[#FACC15] text-[#0B1B3F] font-extrabold px-5 py-3 rounded-xl text-base inline-flex items-center gap-1.5"
        >
          <span>{rzpBusy ? 'Opening...' : 'Buy Now'}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="cta-arrow"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </button>
      </div>

      {/* Sample GST Tax Invoice Modal */}
      {showSampleInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sample-inv-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1B3F]/70 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
          onClick={() => setShowSampleInvoice(false)}
        >
          <div
            className="relative w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-[#DCE6FF] overflow-hidden my-auto animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 bg-[#0B1B3F] text-white">
              <div>
                <h3 id="sample-inv-title" className="text-base sm:text-lg font-extrabold m-0">
                  Sample GST Tax Invoice Output (A4 PDF)
                </h3>
                <p className="text-xs text-[#C7D2EA] m-0">Generated automatically in 30 seconds · 6 templates included</p>
              </div>
              <button
                type="button"
                aria-label="Close sample invoice"
                onClick={() => setShowSampleInvoice(false)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-lg font-bold cursor-pointer"
              >
                ×
              </button>
            </div>

            <div className="p-4 sm:p-6 bg-[#F8FAFC] text-[#0B1B3F] text-xs sm:text-[13px]">
              <div className="bg-white border border-[#CBD5E1] rounded-xl p-4 sm:p-5 shadow-xs">
                <div className="flex flex-wrap justify-between gap-3 border-b-2 border-[#1D4ED8] pb-3 mb-3">
                  <div>
                    <div className="text-base sm:text-lg font-extrabold text-[#1D4ED8]">SHREE GANESH ELECTRONICS</div>
                    <div className="text-[#475569]">GSTIN: 27AABCS1429B1Z5 · Pune, Maharashtra (27)</div>
                  </div>
                  <div className="text-right">
                    <span className="inline-block bg-[#EFF6FF] text-[#1D4ED8] font-extrabold px-2.5 py-0.5 rounded text-[11px] uppercase">
                      Tax Invoice
                    </span>
                    <div className="font-bold mt-1">INV-2026-1042 · Date: 03 Dec 2026</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3 bg-[#F8FAFF] p-2.5 rounded-lg border border-[#E2E8F0]">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-[#64748B]">Billed To</div>
                    <div className="font-bold">Sharma Infra &amp; Traders Pvt Ltd</div>
                    <div className="text-[#475569]">GSTIN: 27AABCT8821K1Z2 · State: Maharashtra (27)</div>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-[10px] font-bold uppercase text-[#64748B]">Place of Supply &amp; Terms</div>
                    <div className="font-semibold">27 - Maharashtra · Net 15 Days</div>
                    <div className="text-[#16A34A] font-bold">e-Invoice IRN &amp; UPI QR Ready</div>
                  </div>
                </div>

                <table className="w-full border-collapse text-left mb-3">
                  <thead>
                    <tr className="bg-[#0B1B3F] text-white text-[11px]">
                      <th className="py-2 px-2">Item &amp; HSN</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Rate</th>
                      <th className="py-2 px-2 text-right">GST</th>
                      <th className="py-2 px-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    <tr>
                      <td className="py-2 px-2"><b>LED Flood Light 100W</b> <span className="text-[#64748B]">(HSN 9405)</span></td>
                      <td className="py-2 px-2 text-right tabular-nums">10 Nos</td>
                      <td className="py-2 px-2 text-right tabular-nums">₹1,200</td>
                      <td className="py-2 px-2 text-right tabular-nums">18%</td>
                      <td className="py-2 px-2 text-right font-bold tabular-nums">₹14,160</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-2"><b>Copper Armoured Cable</b> <span className="text-[#64748B]">(HSN 8544)</span></td>
                      <td className="py-2 px-2 text-right tabular-nums">4 Coils</td>
                      <td className="py-2 px-2 text-right tabular-nums">₹800</td>
                      <td className="py-2 px-2 text-right tabular-nums">18%</td>
                      <td className="py-2 px-2 text-right font-bold tabular-nums">₹3,776</td>
                    </tr>
                  </tbody>
                </table>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#E2E8F0] pt-3">
                  <div className="flex items-center gap-2.5 bg-[#ECFDF5] border border-[#BBF7D0] rounded-lg px-3 py-2">
                    <div className="w-10 h-10 rounded bg-white border border-[#16A34A]/30 flex items-center justify-center font-mono text-[10px] font-bold text-[#166534]">
                      UPI QR
                    </div>
                    <div>
                      <div className="font-bold text-[#166534]">Instant Scan &amp; Pay UPI QR</div>
                      <div className="text-[11px] text-[#475569]">Customer scans invoice to pay directly to your bank</div>
                    </div>
                  </div>
                  <div className="text-right tabular-nums ml-auto">
                    <div className="text-[#475569]">Taxable: ₹15,200 · CGST (9%): ₹1,368 · SGST (9%): ₹1,368</div>
                    <div className="text-base font-extrabold text-[#1D4ED8] mt-0.5">Grand Total: ₹17,936.00</div>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-[#475569]">
                  Includes A4 Modern/Classic/Compact, Tally XML, WhatsApp PDF &amp; Thermal prints.
                </span>
                <button
                  type="button"
                  disabled={rzpBusy}
                  onClick={() => {
                    setShowSampleInvoice(false);
                    handleBuyNow();
                  }}
                  className="cta-pulse bg-gradient-to-r from-[#FACC15] via-[#FDE047] to-[#FACC15] text-[#0B1B3F] font-extrabold text-sm px-5 py-2.5 rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                >
                  <span>{rzpBusy ? 'Opening...' : `Buy Now – ₹${effectivePriceLabel}/yr`}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="cta-arrow"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Limited-Time Promo Code Popup Modal */}
      {showPromoPopup && activePromo && !appliedPromo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="promo-popup-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1B3F]/65 backdrop-blur-xs p-4"
          onClick={dismissPromoPopup}
        >
          <div
            className="relative w-full max-w-md rounded-3xl bg-white shadow-2xl border border-[#DCE6FF] overflow-hidden animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Close offer popup"
              onClick={dismissPromoPopup}
              className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-lg font-bold transition-colors cursor-pointer"
            >
              ×
            </button>

            <div className="bg-gradient-to-br from-[#0F2B8C] via-[#1D4ED8] to-[#2563EB] text-white px-6 pt-7 pb-6 text-center">
              <span className="inline-block bg-[#FACC15] text-[#0B1B3F] text-[11px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full mb-3">
                Limited-Time Launch Offer
              </span>
              <h3
                id="promo-popup-title"
                className="text-2xl sm:text-[28px] font-extrabold leading-tight m-0"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                Flat ₹{activePromo.discountInr} Extra Off!
              </h3>
              <p className="text-sm text-[#DCE6FF] mt-2 mb-0">
                Get TechX Invoice AI Annual Plan at just{' '}
                <strong className="text-[#FACC15]">
                  ₹{Math.max(1, Math.round(basePrice - activePromo.discountInr)).toLocaleString('en-IN')}/year
                </strong>{' '}
                (instead of ₹{basePriceLabel}/year) + GST.
              </p>
            </div>

            <div className="p-6 text-center">
              <div className="text-xs font-bold uppercase tracking-wider text-[#64748B] mb-2">
                Use Promo Code
              </div>
              <div className="mx-auto inline-flex items-center gap-3 rounded-2xl border-2 border-dashed border-[#1D4ED8] bg-[#EFF6FF] px-6 py-3 mb-5">
                <span className="font-mono text-2xl font-extrabold tracking-widest text-[#0B1B3F]">
                  {activePromo.code}
                </span>
              </div>

              {promoError && (
                <p className="text-xs font-semibold text-[#DC2626] mb-3">{promoError}</p>
              )}

              <button
                type="button"
                disabled={promoBusy || rzpBusy}
                onClick={() => handleApplyPromo(activePromo.code, { closePopupOnSuccess: true, buyAfterApply: true })}
                className="cta-pulse w-full bg-gradient-to-r from-[#FACC15] via-[#FDE047] to-[#FACC15] text-[#0B1B3F] font-extrabold text-base sm:text-lg py-3.5 px-5 rounded-xl cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <span>
                  {promoBusy || rzpBusy
                    ? 'Applying & Opening Checkout...'
                    : `Claim ₹${activePromo.discountInr} Off & Buy Now – ₹${Math.max(1, Math.round(basePrice - activePromo.discountInr)).toLocaleString('en-IN')}/yr`}
                </span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="cta-arrow"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </button>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
                <button
                  type="button"
                  disabled={promoBusy}
                  onClick={() => handleApplyPromo(activePromo.code, { closePopupOnSuccess: true, scrollToPricing: true })}
                  className="text-xs font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  Apply code &amp; view plans first
                </button>
                <span className="text-[#CBD5E1]">·</span>
                <button
                  type="button"
                  onClick={dismissPromoPopup}
                  className="text-xs font-semibold text-[#64748B] hover:text-[#0B1B3F] underline cursor-pointer"
                >
                  No thanks
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating WhatsApp Support Button */}
      <a
        href="https://wa.me/919227048595"
        target="_blank"
        rel="noreferrer"
        aria-label="Chat with us on WhatsApp (+91 92270 48595)"
        className="fixed right-3.5 bottom-[74px] sm:right-4 sm:bottom-5 z-30 w-12 h-12 sm:w-[56px] sm:h-[56px] rounded-full bg-[#16A34A] flex items-center justify-center transition-transform hover:scale-105"
        style={{ boxShadow: '0 10px 24px rgba(22,163,74,0.4)' }}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" aria-hidden="true" className="sm:w-7 sm:h-7">
          <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5z" />
          <path d="M9 9.5c0 3 2.5 5.5 5.5 5.5" />
        </svg>
      </a>
    </div>
  );
}

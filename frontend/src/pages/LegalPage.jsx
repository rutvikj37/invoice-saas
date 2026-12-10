import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ReceiptIndianRupee } from 'lucide-react';
import { apiRequest } from '../api/client.js';

export function LegalPage({ type = 'privacy' }) {
  const [supportEmail, setSupportEmail] = useState('billing@techxsolutions.io');
  const [price, setPrice] = useState(1999);
  const [gst, setGst] = useState(18);

  useEffect(() => {
    apiRequest('/billing/public-config')
      .then((d) => {
        if (d.config?.support_email) setSupportEmail(d.config.support_email);
        if (d.config?.annual_base_price) setPrice(Number(d.config.annual_base_price));
        if (d.config?.gst_rate) setGst(Number(d.config.gst_rate));
      })
      .catch(() => {});
  }, []);

  const total = (price * (1 + gst / 100)).toFixed(2);

  const titles = {
    privacy: 'Privacy Policy',
    terms: 'Terms of Service',
    refund: 'Cancellation & Refund Policy',
  };

  return (
    <div className="min-h-screen bg-light-surface text-light-on-surface flex flex-col">
      <header className="h-16 bg-light-surface-container-lowest border-b border-light-outline-variant px-4 sm:px-6 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-light-primary text-light-on-primary">
            <ReceiptIndianRupee className="w-4 h-4" />
          </span>
          <span className="font-title text-title-md">TechX Invoice AI</span>
        </Link>
        <div className="flex items-center gap-4 text-label-md">
          <Link to="/privacy" className={type === 'privacy' ? 'text-light-primary font-semibold' : 'text-light-on-surface-variant'}>Privacy</Link>
          <Link to="/terms" className={type === 'terms' ? 'text-light-primary font-semibold' : 'text-light-on-surface-variant'}>Terms</Link>
          <Link to="/refund" className={type === 'refund' ? 'text-light-primary font-semibold' : 'text-light-on-surface-variant'}>Refunds</Link>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-10 flex flex-col gap-6">
        <Link to="/" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface w-fit">
          <ArrowLeft className="w-4 h-4" /> Back to TechX Invoice AI
        </Link>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 sm:p-8 flex flex-col gap-4 leading-relaxed text-body-md text-light-on-surface-variant">
          <h1 className="font-headline text-headline-lg text-light-on-surface">{titles[type]}</h1>
          <div className="text-body-sm text-light-outline">Effective Date: 01 December 2026 · TechX Invoice AI</div>

          {type === 'privacy' && (
            <>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">1. Information We Collect</h2>
              <p>
                We collect business and billing details you provide during checkout, account creation (Email &amp; Password), onboarding, and invoice/purchase entry — including name, work email, phone number, business legal name, GSTIN, and uploaded vendor bills.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">2. How We Use &amp; Isolate Your Data</h2>
              <p>
                All business accounting records are logically isolated per tenant workspace in encrypted cloud storage. Your invoices, customer GSTINs, and purchase bills are never sold to third parties or shared across tenants.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">3. Payment Processing</h2>
              <p>
                Subscription payments are processed securely by Razorpay. TechX Invoice AI does not store your card numbers, CVV, or UPI PINs; we store only Razorpay order/payment reference IDs for billing and GST invoicing.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">4. Data Retention &amp; Contact</h2>
              <p>
                After subscription expiry, your workspace enters read-only mode so you can download GSTR-1 and accounting registers anytime. For privacy or deletion requests, contact <strong className="text-light-on-surface">{supportEmail}</strong>.
              </p>
            </>
          )}

          {type === 'terms' && (
            <>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">1. Service Scope</h2>
              <p>
                TechX Invoice AI provides cloud GST invoicing, purchase bill tracking, inventory, payment tracking, and GSTR-1 preparation reports for Indian businesses. Reports are structured for review by your Chartered Accountant and do not perform automated statutory filing on the GSTN portal.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">2. Subscription Plans &amp; Expiry</h2>
              <p>
                Plans are prepaid for a fixed period (currently 6 months or 1 year) at the price shown at checkout, plus {gst}% GST. Payments are non-refundable (see the Cancellation &amp; Refund Policy). Upon expiration, creating or modifying invoices, purchases, parties, or payments is paused until renewal, while read-only access and CSV/PDF report exports remain available.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">3. AI Bill Scanning Credits</h2>
              <p>
                Each plan includes an AI credit allowance for bill scanning and confirmed AI assistant actions. Manual purchase entry and deterministic GST invoicing always consume 0 AI credits. Extracted AI bill fields must be reviewed and approved by an authorized user before posting.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">4. Contact</h2>
              <p>
                For billing or legal inquiries, write to <strong className="text-light-on-surface">{supportEmail}</strong>.
              </p>
            </>
          )}

          {type === 'refund' && (
            <>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">1. No refunds</h2>
              <p>
                All TechX plan purchases and AI credit top-ups are final. We do not offer refunds, full or partial, once a payment is confirmed. Please watch the product demo, view the sample invoice, or contact us for a walkthrough before you buy.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">2. Payment problems</h2>
              <p>
                If a payment failed but money was debited, or you were charged more than once for the same order, write to <strong className="text-light-on-surface">{supportEmail}</strong> with your Razorpay Payment ID (`pay_...`) and registered email address so we can look into it.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">3. Cancellation</h2>
              <p>
                Plans do not auto-renew or charge you again without your action. You may stop using the service at any time; your plan stays active until its end date, and your historical reports remain exportable in read-only mode afterwards.
              </p>
            </>
          )}
        </article>
      </main>
    </div>
  );
}

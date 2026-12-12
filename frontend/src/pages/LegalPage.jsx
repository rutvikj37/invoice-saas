import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ReceiptIndianRupee } from 'lucide-react';
import { apiRequest } from '../api/client.js';

const CONTACT_EMAIL = 'contact@techxsolutions.in';

export function LegalPage({ type = 'privacy' }) {
  const [gst, setGst] = useState(18);

  useEffect(() => {
    apiRequest('/billing/public-config')
      .then((d) => {
        if (d.config?.gst_rate) setGst(Number(d.config.gst_rate));
      })
      .catch(() => {});
  }, []);

  const titles = {
    privacy: 'Privacy Policy',
    terms: 'Terms of Service',
    refund: 'Refund Policy',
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
          <div className="text-body-sm text-light-outline">Effective Date: 12 December 2026 · TechX Invoice AI</div>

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
                After your plan ends, your workspace stays in read-only mode for 30 days so you can download GSTR-1, invoices and accounting registers. After 30 days, we may permanently delete your workspace data. Please export everything you need before then.
              </p>
              <p>
                For privacy or deletion requests, write to <strong className="text-light-on-surface">{CONTACT_EMAIL}</strong>. Techxsolutions, Ahmedabad, Gujarat, India. All communication is by email only.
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
                Plans are prepaid for a fixed period (currently 6 months or 1 year) at the price shown at checkout, plus {gst}% GST. We do not offer a free trial, and plans do not renew automatically. Payments are non-refundable (see the <Link to="/refund" className="text-light-primary hover:underline">Refund Policy</Link>). Upon expiration, creating or modifying invoices, purchases, parties, or payments is paused until renewal, while read-only access and CSV/PDF report exports remain available for 30 days. After that, we may permanently delete your workspace data.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">3. AI Bill Scanning Credits</h2>
              <p>
                Each plan includes an AI credit allowance for bill scanning and confirmed AI assistant actions. Manual purchase entry and deterministic GST invoicing always consume 0 AI credits. Extracted AI bill fields must be reviewed and approved by an authorized user before posting.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">4. Support</h2>
              <p>
                If you face any problem with the Platform, raise a support ticket from the customer support section inside the app (available 24 hours a day, 7 days a week) or write to <strong className="text-light-on-surface">{CONTACT_EMAIL}</strong>. Our team works Monday to Friday, 10:00 AM to 6:30 PM IST, except public holidays. Support is by email and in-app tickets only; we do not provide phone support.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">5. Governing Law &amp; Jurisdiction</h2>
              <p>
                These Terms are governed by the laws of India. The courts at Ahmedabad, Gujarat, India have exclusive jurisdiction over all disputes relating to these Terms, any payment, or the use of TechX Invoice AI. Disputes may first be referred to arbitration seated in Ahmedabad under the Arbitration and Conciliation Act, 1996, as described in the Refund Policy.
              </p>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">6. Contact</h2>
              <p>
                <strong className="text-light-on-surface">Techxsolutions</strong><br />
                Ahmedabad, Gujarat, India<br />
                Email: {CONTACT_EMAIL}<br />
                GSTIN: 24AAYFT1888M1Z4
              </p>
              <p>All billing, legal and support communication must be made by email to <strong className="text-light-on-surface">{CONTACT_EMAIL}</strong>.</p>
            </>
          )}

          {type === 'refund' && (
            <>
              <h2 className="font-title text-title-md text-light-on-surface pt-2">1. Introduction and scope</h2>
              <p>
                All payments made to Techxsolutions are final and non-refundable. This Refund Policy (&quot;Policy&quot;) applies to every subscription plan, AI credit top-up, add-on and other paid service of the TechX Invoice AI invoicing software-as-a-service platform (the &quot;Platform&quot;), whether bought on our website, in the app or through a sales invoice.
              </p>
              <p>
                In this Policy, &quot;we&quot;, &quot;us&quot; and &quot;our&quot; mean Techxsolutions, Ahmedabad, Gujarat, India. &quot;You&quot; and &quot;Customer&quot; mean any person or business that registers for, buys or uses the Platform. This Policy forms part of our{' '}
                <Link to="/terms" className="text-light-primary hover:underline">Terms of Service</Link> and should be read with them. By making a payment, you confirm that you have read, understood and accepted this Policy.
              </p>

              <h2 className="font-title text-title-md text-light-on-surface pt-2">2. No refund policy</h2>
              <p>We do not offer refunds, whether full, partial or pro-rata, for any fees paid. This applies in every case, including when:</p>
              <ol className="list-decimal pl-6 flex flex-col gap-1">
                <li>You choose not to use the Platform after paying, or use it only partly.</li>
                <li>You stop using the Platform before the end of your plan period.</li>
                <li>You do not use the AI credits included in your plan or bought as a top-up.</li>
                <li>Your account is suspended or terminated for breach of our Terms of Service, misuse, fraud or non-payment.</li>
                <li>You no longer need the service, change your business, or move to another provider.</li>
                <li>Features, pricing or plans change in line with our Terms of Service.</li>
                <li>You bought the wrong plan, quantity or add-on.</li>
              </ol>
              <p>
                No credit, voucher or cash adjustment will be given in place of a refund, unless we choose to offer one in writing at our sole discretion. Such a goodwill gesture in one case does not create a right to it in any other case.
              </p>

              <h2 className="font-title text-title-md text-light-on-surface pt-2">3. No free trial, cancellation and plan changes</h2>
              <p>
                We do not offer any free trial, demo period or money-back guarantee. Please review the features, pricing and plan details on our website, and contact us with any questions, before you pay.
              </p>
              <ul className="list-disc pl-6 flex flex-col gap-1">
                <li><strong className="text-light-on-surface">No free trial:</strong> TechX Invoice AI is offered on paid plans only. By paying, you confirm that you have checked that the Platform&apos;s features, invoice formats, GST settings and integrations meet your needs.</li>
                <li><strong className="text-light-on-surface">No auto-renewal:</strong> Plans are prepaid for a fixed period and do not renew or charge you again without your action.</li>
                <li><strong className="text-light-on-surface">Cancellation:</strong> You may stop using the Platform at any time. Your plan stays active until the end of the period already paid for, and no refund is due for the rest of that period.</li>
                <li><strong className="text-light-on-surface">Plan changes:</strong> If you move to a different plan, the new price applies from the date of the change. No refund or cash adjustment is given for the earlier plan.</li>
                <li><strong className="text-light-on-surface">Data after your plan ends:</strong> Please export your invoices, customer records and reports before your plan ends. We keep account data for 30 days after the plan ends, as set out in our{' '}
                  <Link to="/privacy" className="text-light-primary hover:underline">Privacy Policy</Link>.</li>
              </ul>

              <h2 className="font-title text-title-md text-light-on-surface pt-2">4. Platform issues and support</h2>
              <p>
                If you face any problem with the Platform, we will provide support to fix it instead of a refund. Technical issues, bugs, downtime, slow performance or problems with features do not create a right to a refund.
              </p>
              <p>To get help:</p>
              <ol className="list-decimal pl-6 flex flex-col gap-1">
                <li>Raise a support ticket from the customer support section inside the Platform. Ticket generation is available 24 hours a day, 7 days a week. You may also write to <strong className="text-light-on-surface">{CONTACT_EMAIL}</strong>.</li>
                <li>Give your registered email or account ID, a clear description of the problem, and screenshots or error messages if any.</li>
                <li>Our support team works Monday to Friday, 10:00 AM to 6:30 PM IST, except public holidays. Tickets raised outside these hours are taken up on the next working day.</li>
                <li>All support and communication is by email and in-platform tickets only. We do not provide phone support.</li>
              </ol>
              <p>
                Support covers bugs, login and access issues, invoice generation and formatting problems, GST and tax setting help, data import and export, payment gateway or integration errors, and general guidance on using the Platform.
              </p>
              <p>
                Resolution times depend on the nature of the issue. We do not guarantee that the Platform will be error-free or available without interruption. Problems caused by your own systems, internet connection, third-party services, incorrect data entered by you, or misuse are outside our responsibility, though we will still try to guide you.
              </p>

              <h2 className="font-title text-title-md text-light-on-surface pt-2">5. Duplicate payments, chargebacks and taxes</h2>
              <p>The only case we will correct is a billing error made by us or our payment gateway.</p>
              <ul className="list-disc pl-6 flex flex-col gap-1">
                <li><strong className="text-light-on-surface">Duplicate or wrong charge:</strong> If a payment failed but money was debited, or you were charged twice for the same order, write to <strong className="text-light-on-surface">{CONTACT_EMAIL}</strong> within 7 days of the charge with your Razorpay Payment ID (pay_...) and registered email. After checking, we will reverse the extra amount to the original payment method. This is a correction of an error, not a refund.</li>
                <li><strong className="text-light-on-surface">Chargebacks:</strong> Please contact us before raising a dispute or chargeback with your bank or card issuer. An unjustified chargeback is a breach of this Policy. We may suspend your account until it is resolved and recover the disputed amount plus any bank or gateway fees.</li>
                <li><strong className="text-light-on-surface">Taxes:</strong> All fees are charged with applicable Goods and Services Tax (GST, currently {gst}%) and other taxes. Taxes paid are not refundable. GST invoices issued for a payment will not be cancelled because of a cancellation by you.</li>
                <li><strong className="text-light-on-surface">Statutory rights:</strong> Nothing in this Policy limits any right you have that cannot be excluded under applicable Indian law, including the Consumer Protection Act, 2019, where it applies.</li>
              </ul>

              <h2 className="font-title text-title-md text-light-on-surface pt-2">6. Governing law and jurisdiction</h2>
              <p>
                This Policy is governed by the laws of India. The courts at Ahmedabad, Gujarat, India have exclusive jurisdiction over every dispute arising out of or relating to this Policy, any payment, or the use of the Platform.
              </p>
              <ol className="list-decimal pl-6 flex flex-col gap-1">
                <li><strong className="text-light-on-surface">Amicable resolution first:</strong> Before taking any legal step, you agree to write to us at {CONTACT_EMAIL} with the details of your complaint. Both parties will try in good faith to settle it within 30 days.</li>
                <li><strong className="text-light-on-surface">Arbitration:</strong> If not settled, the dispute may be referred to a sole arbitrator appointed by Techxsolutions under the Arbitration and Conciliation Act, 1996. The seat and venue of arbitration will be Ahmedabad, Gujarat, and the proceedings will be in English.</li>
                <li><strong className="text-light-on-surface">Exclusive courts:</strong> Subject to the above, only the competent courts at Ahmedabad, Gujarat shall have jurisdiction. You agree not to file any claim in any other court, wherever you are located or wherever the payment was made.</li>
              </ol>
              <p>
                Our total liability for any claim relating to the Platform shall not exceed the fees you actually paid to us in the 3 months before the claim arose.
              </p>

              <h2 className="font-title text-title-md text-light-on-surface pt-2">7. Changes to this Policy and contact</h2>
              <p>
                We may update this Policy at any time by posting the new version on this page with a new effective date. Continued use of the Platform or any payment after an update means you accept the updated Policy.
              </p>
              <p>
                <strong className="text-light-on-surface">Techxsolutions</strong><br />
                Ahmedabad, Gujarat, India<br />
                Email: {CONTACT_EMAIL}<br />
                GSTIN: 24AAYFT1888M1Z4
              </p>
              <p>
                All communication with us, including refund queries, billing issues, disputes and legal notices, must be made by email to <strong className="text-light-on-surface">{CONTACT_EMAIL}</strong>.
              </p>
            </>
          )}
        </article>
      </main>
    </div>
  );
}

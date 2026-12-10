import { apiRequest } from '../api/client.js';

let sdkLoadPromise = null;

export function loadRazorpayScript() {
  if (typeof window !== 'undefined' && window.Razorpay) {
    return Promise.resolve(true);
  }
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[data-rzp="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener('error', () => { sdkLoadPromise = null; resolve(false); }, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.dataset.rzp = '1';
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => {
      sdkLoadPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return sdkLoadPromise;
}

export async function launchDirectRazorpay({ navigate, setBusy, setError, prefill = {}, promoCode = '', planCode = '' }) {
  setError?.('');
  // Never open Razorpay without the buyer's own details: with empty prefill,
  // Razorpay shows the contact remembered from an earlier payment on this browser.
  if (!String(prefill.email || '').includes('@') || !String(prefill.phone || '').trim()) {
    setError?.('Please enter your email and mobile number before paying.');
    return;
  }
  setBusy?.(true);
  try {
    const cleanPromo = String(promoCode || '').trim().toUpperCase();
    const [sdkLoaded, order] = await Promise.all([
      loadRazorpayScript(),
      apiRequest('/billing/checkout/create-order', {
        method: 'POST',
        body: { ...prefill, ...(planCode ? { planCode } : {}), ...(cleanPromo ? { promoCode: cleanPromo } : {}) },
      }),
    ]);
    if (!sdkLoaded) {
      throw new Error('Could not load Razorpay Checkout SDK. Please check your internet connection.');
    }

    const options = {
      key: order.keyId,
      amount: order.amountPaise,
      currency: order.currency,
      name: 'TechX Invoice AI',
      description: order.promoCode
        ? `${order.plan.name} plan (Promo ${order.promoCode} · ${order.plan.durationLabel || '1 year'} + ${order.plan.gstPct}% GST)`
        : `${order.plan.name} plan (${order.plan.durationLabel || '1 year'} + ${order.plan.gstPct}% GST)`,
      order_id: order.orderId,
      prefill: {
        name: prefill.fullName || '',
        email: prefill.email || '',
        contact: prefill.phone || '',
      },
      // Keep Razorpay's record matching what the buyer typed on our form,
      // and don't remember this buyer for the next person on the same device.
      readonly: { email: true, contact: true },
      remember_customer: false,
      theme: {
        color: '#1D4ED8',
      },
      modal: {
        ondismiss: () => {
          setBusy?.(false);
        },
      },
      handler: async (response) => {
        try {
          setBusy?.(true);
          const verified = await apiRequest('/billing/checkout/verify', {
            method: 'POST',
            body: {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              fullName: prefill.fullName || '',
              email: prefill.email || '',
              phone: prefill.phone || '',
              companyName: prefill.companyName || '',
              gstin: prefill.gstin || '',
              promoCode: order.promoCode || cleanPromo || '',
            },
          });
          setBusy?.(false);
          navigate(`/thank-you?token=${encodeURIComponent(verified.activationToken)}`);
        } catch (verifyErr) {
          setBusy?.(false);
          setError?.(verifyErr.message);
        }
      },
    };

    const rzp = new window.Razorpay(options);
    rzp.on('payment.failed', (resp) => {
      setBusy?.(false);
      setError?.(resp?.error?.description || 'Razorpay payment failed.');
    });
    rzp.open();
  } catch (err) {
    setBusy?.(false);
    setError?.(err.message);
  }
}

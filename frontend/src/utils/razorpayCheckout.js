import { apiRequest } from '../api/client.js';

export function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const existing = document.querySelector('script[data-rzp="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.dataset.rzp = '1';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export async function launchDirectRazorpay({ navigate, setBusy, setError, prefill = {} }) {
  setError?.('');
  setBusy?.(true);
  try {
    const sdkLoaded = await loadRazorpayScript();
    if (!sdkLoaded) {
      throw new Error('Could not load Razorpay Checkout SDK. Please check your internet connection.');
    }

    const order = await apiRequest('/billing/checkout/create-order', {
      method: 'POST',
      body: prefill,
    });

    const options = {
      key: order.keyId,
      amount: order.amountPaise,
      currency: order.currency,
      name: 'TechX Invoice AI',
      description: `${order.plan.name} (1 Year + ${order.plan.gstPct}% GST)`,
      order_id: order.orderId,
      prefill: {
        name: prefill.fullName || '',
        email: prefill.email || '',
        contact: prefill.phone || '',
      },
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
            },
          });
          setBusy?.(false);
          navigate(`/activate?token=${encodeURIComponent(verified.activationToken)}`);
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

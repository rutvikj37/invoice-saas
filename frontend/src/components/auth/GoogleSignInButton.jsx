import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';

function loadGoogleGsi() {
  return new Promise((resolve) => {
    if (window.google?.accounts?.id) {
      resolve(true);
      return;
    }
    const existing = document.querySelector('script[data-gsi="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.defer = true;
    s.dataset.gsi = '1';
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

export function GoogleSignInButton({ clientId, text = 'continue_with', onCredential, onError }) {
  const btnRef = useRef(null);
  const [sdkReady, setSdkReady] = useState(false);

  useEffect(() => {
    if (!clientId) return;
    let active = true;
    loadGoogleGsi().then((ok) => {
      if (!active || !ok || !window.google?.accounts?.id || !btnRef.current) return;
      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (resp?.credential) onCredential(resp.credential);
            else onError?.('Google sign-in did not return a credential.');
          },
        });
        btnRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(btnRef.current, {
          theme: 'outline',
          size: 'large',
          text,
          width: 340,
          shape: 'rectangular',
        });
        setSdkReady(true);
      } catch (err) {
        onError?.(err.message);
      }
    });
    return () => {
      active = false;
    };
  }, [clientId, text]);

  if (!clientId) {
    return (
      <div className="p-3 rounded-lg bg-light-surface border border-light-outline-variant text-body-sm text-light-on-surface-variant flex items-start gap-2">
        <AlertCircle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
        <span>Google Sign-In is currently unavailable. Please continue with Email or OTP.</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <div ref={btnRef} className="min-h-[44px] flex items-center justify-center" />
      {!sdkReady && <span className="text-body-sm text-light-outline mt-1">Loading Google Sign-In...</span>}
    </div>
  );
}

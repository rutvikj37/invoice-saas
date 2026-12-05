import React from 'react';

const VARIANTS = {
  success: 'bg-success-container text-on-success-container',
  warning: 'bg-warning-container text-on-warning-container',
  error: 'bg-light-error-container text-light-on-error-container',
  info: 'bg-info-container text-on-info-container',
  primary: 'bg-light-primary-container text-light-on-primary-container',
  neutral: 'bg-light-surface-container text-light-on-surface-variant',
};

const DOTS = {
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-light-error',
  info: 'bg-info',
  primary: 'bg-light-primary',
  neutral: 'bg-light-outline',
};

export function Badge({ variant = 'neutral', dot = false, children, className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-label text-label-md whitespace-nowrap ${VARIANTS[variant] || VARIANTS.neutral} ${className}`}
    >
      {dot && <span className={`w-1.5 h-1.5 rounded-full ${DOTS[variant] || DOTS.neutral}`} />}
      {children}
    </span>
  );
}

export function statusVariant(status) {
  const s = String(status || '').toUpperCase();
  if (['PAID', 'FINALIZED', 'APPROVED', 'ACTIVE', 'RESOLVED', 'CONVERTED'].includes(s)) return 'success';
  if (['OPEN', 'SENT'].includes(s)) return 'primary';
  if (['PARTIAL', 'DRAFT', 'READY_FOR_REVIEW', 'IN_PROGRESS', 'PENDING', 'TRIAL'].includes(s)) return 'warning';
  if (['OVERDUE', 'CANCELLED', 'REJECTED', 'EXPIRED', 'FAILED'].includes(s)) return 'error';
  return 'neutral';
}

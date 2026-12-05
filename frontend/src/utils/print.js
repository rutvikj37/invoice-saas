import { resolvePdfSettings } from './pdfSettings.js';

const PAPER = { A4: 'A4', LETTER: 'letter', A5: 'A5', LEGAL: 'legal' };

/** Prints the page using the company's paper size & margin from PDF settings. */
export function printDocument(pdfSettingsRaw) {
  const s = resolvePdfSettings(pdfSettingsRaw);
  const mm = Math.round((Number(s.margin) || 28) * 0.3528);
  const style = document.createElement('style');
  style.setAttribute('data-print-page', '1');
  style.textContent = `@page { size: ${PAPER[s.paperSize] || 'A4'}; margin: ${mm}mm; }`;
  document.head.appendChild(style);
  const cleanup = () => {
    style.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 5000);
}

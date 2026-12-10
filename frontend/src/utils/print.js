import { resolvePdfSettings } from './pdfSettings.js';

const PAPER = { A4: 'A4', LETTER: 'letter', A5: 'A5', LEGAL: 'legal' };

/**
 * Prints the document using the company's paper size & margin from PDF settings.
 *
 * Only the document sheet is printed: it is copied into a top-level #print-root
 * and everything else is display:none while printing. That stops the app layout
 * (sidebar, panels, scroll containers) from adding scrollbars, cutting columns
 * or pushing the invoice onto an extra blank page.
 */
export function printDocument(pdfSettingsRaw, selector = '.tax-invoice-sheet') {
  const s = resolvePdfSettings(pdfSettingsRaw);
  const mm = Math.round((Number(s.margin) || 28) * 0.3528);
  const style = document.createElement('style');
  style.setAttribute('data-print-page', '1');
  style.textContent = `@page { size: ${PAPER[s.paperSize] || 'A4'}; margin: ${mm}mm; }`;
  document.head.appendChild(style);

  const sheet = selector ? document.querySelector(selector) : null;
  let root = null;
  if (sheet) {
    document.getElementById('print-root')?.remove();
    root = document.createElement('div');
    root.id = 'print-root';
    root.appendChild(sheet.cloneNode(true));
    document.body.appendChild(root);
    document.body.classList.add('printing-doc');
  }

  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    style.remove();
    root?.remove();
    document.body.classList.remove('printing-doc');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  // Let the browser lay out the copy (and decode images) before opening the dialog.
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1000);
  }, 50);
}

/**
 * Formatting helpers driven by the active company's Currency & Format settings.
 * AuthContext calls setFormatSettings(company) whenever the company changes, so
 * every formatINR / formatDate call across the app follows the company preferences.
 */
export const CURRENCIES = [
  { code: 'INR', symbol: '₹', name: 'Indian Rupee' },
  { code: 'USD', symbol: '$', name: 'US Dollar' },
  { code: 'EUR', symbol: '€', name: 'Euro' },
  { code: 'GBP', symbol: '£', name: 'British Pound' },
  { code: 'AED', symbol: 'AED ', name: 'UAE Dirham' },
  { code: 'SGD', symbol: 'S$', name: 'Singapore Dollar' },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar' },
  { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar' },
  { code: 'JPY', symbol: '¥', name: 'Japanese Yen' },
  { code: 'SAR', symbol: 'SAR ', name: 'Saudi Riyal' },
  { code: 'NPR', symbol: 'Rs ', name: 'Nepalese Rupee' },
  { code: 'BDT', symbol: '৳', name: 'Bangladeshi Taka' },
  { code: 'LKR', symbol: 'Rs ', name: 'Sri Lankan Rupee' },
];

export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD MMM YYYY', 'MMM DD, YYYY'];

const settings = {
  currency: 'INR',
  showSymbol: true,
  showCode: false,
  decimals: 2,
  numberSystem: 'INDIAN',
  dateFormat: 'DD/MM/YYYY',
};

export function setFormatSettings(company) {
  if (!company) return;
  settings.currency = company.currency_code || 'INR';
  settings.showSymbol = company.show_currency_symbol !== 0;
  settings.showCode = company.show_currency_code === 1;
  settings.decimals = Number.isFinite(Number(company.decimal_places)) ? Number(company.decimal_places) : 2;
  settings.numberSystem = company.number_system || 'INDIAN';
  settings.dateFormat = company.date_format || 'DD/MM/YYYY';
}

export function getFormatSettings() {
  return { ...settings };
}

export function currencySymbol(code = settings.currency) {
  return CURRENCIES.find((c) => c.code === code)?.symbol ?? `${code} `;
}

function numberLocale() {
  return settings.numberSystem === 'INTERNATIONAL' ? 'en-US' : 'en-IN';
}

/** Formats an amount using the company currency (or an explicit `currency` code). */
export function formatMoney(value, currency = settings.currency) {
  const num = Number(value || 0);
  const formatted = Math.abs(num).toLocaleString(numberLocale(), {
    minimumFractionDigits: settings.decimals,
    maximumFractionDigits: settings.decimals,
  });
  const symbol = settings.showSymbol ? currencySymbol(currency) : '';
  const code = settings.showCode ? ` ${currency}` : '';
  return `${num < 0 ? '−' : ''}${symbol}${formatted}${code}`;
}

/** Back-compat alias used across the app. */
export function formatINR(value) {
  return formatMoney(value);
}

export function formatNumberIN(value) {
  const num = Number(value || 0);
  const formatted = Math.abs(num).toLocaleString(numberLocale(), {
    minimumFractionDigits: settings.decimals,
    maximumFractionDigits: settings.decimals,
  });
  return `${num < 0 ? '-' : ''}${formatted}`;
}

function parseDate(dateStr) {
  if (!dateStr) return null;
  if (dateStr instanceof Date) return dateStr;
  const s = String(dateStr);
  // Treat plain YYYY-MM-DD as a calendar date (no timezone shift).
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.slice(0, 10));
  if (m && s.length <= 10) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateWith(dateStr, format = settings.dateFormat) {
  const d = parseDate(dateStr);
  if (!d) return dateStr ? String(dateStr).slice(0, 10) : '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const mon = d.toLocaleString('en-GB', { month: 'short' });
  switch (format) {
    case 'MM/DD/YYYY': return `${mm}/${dd}/${yyyy}`;
    case 'YYYY-MM-DD': return `${yyyy}-${mm}-${dd}`;
    case 'DD-MM-YYYY': return `${dd}-${mm}-${yyyy}`;
    case 'DD MMM YYYY': return `${dd} ${mon} ${yyyy}`;
    case 'MMM DD, YYYY': return `${mon} ${dd}, ${yyyy}`;
    default: return `${dd}/${mm}/${yyyy}`;
  }
}

export function formatDate(dateStr) {
  if (!dateStr) return '—';
  return formatDateWith(dateStr, settings.dateFormat === 'DD/MM/YYYY' ? 'DD MMM YYYY' : settings.dateFormat);
}

export function formatDateSlash(dateStr) {
  if (!dateStr) return '—';
  return formatDateWith(dateStr);
}

export function amountInWordsINR(amount, currency = 'INR') {
  const totalPaise = Math.round(Math.abs(Number(amount || 0)) * 100);
  const num = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const unit = currency === 'INR' ? 'Rupees' : currency;
  if (!num && !paise) return `${unit} Zero Only`;
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const twoDigits = (n) => {
    if (n < 20) return ones[n];
    return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`.trim();
  };
  const threeDigits = (n) => {
    if (n < 100) return twoDigits(n);
    return `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${twoDigits(n % 100)}` : ''}`.trim();
  };

  let n = Math.abs(num);
  const parts = [];
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;

  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  if (!parts.length) parts.push('Zero');
  const fraction = paise ? ` and ${twoDigits(paise)} ${currency === 'INR' ? 'Paise' : 'Cents'}` : '';

  return `${unit} ${parts.join(' ').trim()}${fraction} Only`;
}

export const INDIAN_STATES = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman & Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

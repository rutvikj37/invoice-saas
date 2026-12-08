/** Mirrors backend/src/services/pdfService.js DEFAULT_PDF_SETTINGS. */
export const DEFAULT_PDF_SETTINGS = {
  template: 'MODERN',
  accentColor: '#B91C1C',
  textColor: '#111111',
  borderColor: '#111111',
  fillColor: '#FAF0F0',
  fillTextColor: '#111111',
  font: 'Helvetica',
  fontSize: 'MEDIUM',
  paperSize: 'A4',
  margin: 28,
  showHorizontalLines: true,
  showVerticalLines: true,
  outerBorder: true,
  compactMode: false,
  sections: {
    header: true,
    logo: true,
    companyDetails: true,
    contactDetails: true,
    customerDetails: true,
    shippingAddress: true,
    summary: true,
    amountInWords: true,
    bankDetails: true,
    upiQr: true,
    notesTerms: true,
    signature: true,
    footer: true,
  },
};

export const TEMPLATE_META = {
  MODERN: { name: 'Modern Crimson', subtitle: 'Crisp bordered GST layout' },
  CLASSIC: { name: 'Classic Tally', subtitle: 'Formal serif accounting' },
  ROYAL_INDIGO: { name: 'Royal Indigo', subtitle: 'Clean SaaS brand accent' },
  EMERALD_GST: { name: 'Emerald GST', subtitle: 'Fresh green tax sheet' },
  MINIMAL_SLATE: { name: 'Minimal Clean', subtitle: 'Borderless airy rows' },
  COMPACT: { name: 'Compact Pro', subtitle: 'Dense single-page fit' },
};

export const TEMPLATE_PRESETS = {
  MODERN: { accentColor: '#B91C1C', fillColor: '#FAF0F0', fillTextColor: '#111111', borderColor: '#111111', font: 'Helvetica', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  CLASSIC: { accentColor: '#111111', fillColor: '#F1F5F9', fillTextColor: '#111111', borderColor: '#334155', font: 'Times', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  ROYAL_INDIGO: { accentColor: '#4338CA', fillColor: '#EEF2FF', fillTextColor: '#1E1B4B', borderColor: '#4338CA', font: 'Helvetica', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  EMERALD_GST: { accentColor: '#047857', fillColor: '#ECFDF5', fillTextColor: '#064E3B', borderColor: '#047857', font: 'Helvetica', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  MINIMAL_SLATE: { accentColor: '#0F172A', fillColor: '#F8FAFC', fillTextColor: '#0F172A', borderColor: '#CBD5E1', font: 'Helvetica', showVerticalLines: false, showHorizontalLines: true, outerBorder: false, compactMode: false },
  COMPACT: { accentColor: '#1D4ED8', fillColor: '#EFF6FF', fillTextColor: '#1E3A8A', borderColor: '#94A3B8', font: 'Helvetica', showVerticalLines: false, showHorizontalLines: true, outerBorder: true, compactMode: true },
};

export const SECTION_LABELS = {
  header: 'Header',
  logo: 'Logo',
  companyDetails: 'Company details',
  contactDetails: 'Contact details',
  customerDetails: 'Customer details',
  shippingAddress: 'Shipping address',
  summary: 'Totals summary',
  amountInWords: 'Amount in words',
  bankDetails: 'Bank details',
  upiQr: 'UPI QR code',
  notesTerms: 'Notes & terms',
  signature: 'Signature',
  footer: 'Footer tagline',
};

export const FONT_FAMILIES = {
  Helvetica: 'Arial, Helvetica, sans-serif',
  Times: '"Times New Roman", Times, serif',
  Courier: '"Courier New", Courier, monospace',
};

export function resolvePdfSettings(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  parsed = parsed || {};
  return {
    ...DEFAULT_PDF_SETTINGS,
    ...parsed,
    sections: { ...DEFAULT_PDF_SETTINGS.sections, ...(parsed.sections || {}) },
  };
}

/** Document labels for the printed sheet, by document language. */
const LABELS = {
  en: {
    TAX_INVOICE: 'Tax Invoice', B2C_RETAIL: 'Retail Invoice', EXPORT: 'Export Invoice', BILL_OF_SUPPLY: 'Bill of Supply', SALES_RECEIPT: 'Sales Receipt',
    QUOTATION: 'Quotation', PROFORMA: 'Proforma Invoice', SALES_ORDER: 'Sales Order', DELIVERY_CHALLAN: 'Delivery Challan', CREDIT_NOTE: 'Credit Note', DEBIT_NOTE: 'Debit Note', PURCHASE_ORDER: 'Purchase Order',
    number: 'Number', date: 'Date', dueDate: 'Due Date', validTill: 'Valid Till', expected: 'Expected By', state: 'State', stateCode: 'State Code', placeOfSupply: 'Place of Supply',
    contactPerson: 'Contact Person', phone: 'Phone No', email: 'Email', customer: 'Details of Customer', vendor: 'Details of Vendor', shipTo: 'Ship To',
    name: 'Name', address: 'Address', gstNo: 'GST No.', customerCode: 'Customer Code', paymentTerms: 'Payment Terms', srNo: 'Sr No.', itemCode: 'Item Code',
    description: 'Item / Service Description', hsn: 'HSN / SAC', qty: 'Qty', uom: 'UOM', unitPrice: 'Unit Price', mrp: 'MRP', disc: 'Disc', afterDisc: 'Taxable',
    totalAmount: 'Total Amount', bankDetails: 'Bank Details', subTotal: 'Taxable Value', discount: 'Discount', shipping: 'Shipping', totalGst: 'Total GST',
    roundOff: 'Round Off', total: 'Total', deposit: 'Deposit Received', paid: 'Paid', balanceDue: 'Balance Due', inWords: 'Amount in Words', remarks: 'Remarks',
    conditions: 'Terms & Conditions', for: 'For', signatory: 'Authorised Signatory', scanToPay: 'Scan to Pay', acceptedBy: 'Accepted & signed by',
    poNo: 'PO No.', salesperson: 'Salesperson', shippingMethod: 'Shipping', recipient: 'Recipient', unregistered: 'Unregistered', paymentMode: 'Paid via',
  },
  hi: {
    TAX_INVOICE: 'कर बीजक', B2C_RETAIL: 'खुदरा बीजक', EXPORT: 'निर्यात बीजक', BILL_OF_SUPPLY: 'आपूर्ति बिल', SALES_RECEIPT: 'बिक्री रसीद',
    QUOTATION: 'कोटेशन', PROFORMA: 'प्रोफ़ॉर्मा बीजक', SALES_ORDER: 'बिक्री आदेश', DELIVERY_CHALLAN: 'डिलीवरी चालान', CREDIT_NOTE: 'क्रेडिट नोट', DEBIT_NOTE: 'डेबिट नोट', PURCHASE_ORDER: 'क्रय आदेश',
    number: 'संख्या', date: 'दिनांक', dueDate: 'देय तिथि', validTill: 'मान्य तिथि', expected: 'अपेक्षित तिथि', state: 'राज्य', stateCode: 'राज्य कोड', placeOfSupply: 'आपूर्ति का स्थान',
    contactPerson: 'संपर्क व्यक्ति', phone: 'फ़ोन', email: 'ईमेल', customer: 'ग्राहक का विवरण', vendor: 'विक्रेता का विवरण', shipTo: 'भेजने का पता',
    name: 'नाम', address: 'पता', gstNo: 'जीएसटी नं.', customerCode: 'ग्राहक कोड', paymentTerms: 'भुगतान शर्तें', srNo: 'क्र.', itemCode: 'आइटम कोड',
    description: 'वस्तु / सेवा विवरण', hsn: 'एचएसएन / एसएसी', qty: 'मात्रा', uom: 'इकाई', unitPrice: 'दर', mrp: 'एमआरपी', disc: 'छूट', afterDisc: 'कर योग्य',
    totalAmount: 'कुल राशि', bankDetails: 'बैंक विवरण', subTotal: 'कर योग्य मूल्य', discount: 'छूट', shipping: 'शिपिंग', totalGst: 'कुल जीएसटी',
    roundOff: 'राउंड ऑफ', total: 'कुल', deposit: 'अग्रिम प्राप्त', paid: 'भुगतान', balanceDue: 'शेष राशि', inWords: 'राशि शब्दों में', remarks: 'टिप्पणी',
    conditions: 'नियम एवं शर्तें', for: 'कृते', signatory: 'अधिकृत हस्ताक्षरकर्ता', scanToPay: 'स्कैन कर भुगतान करें', acceptedBy: 'स्वीकृत एवं हस्ताक्षरित',
    poNo: 'पीओ नं.', salesperson: 'विक्रेता', shippingMethod: 'शिपिंग', recipient: 'प्राप्तकर्ता', unregistered: 'अपंजीकृत', paymentMode: 'भुगतान माध्यम',
  },
  gu: {
    TAX_INVOICE: 'ટેક્સ ઇન્વૉઇસ', B2C_RETAIL: 'રિટેલ ઇન્વૉઇસ', EXPORT: 'નિકાસ ઇન્વૉઇસ', BILL_OF_SUPPLY: 'બિલ ઑફ સપ્લાય', SALES_RECEIPT: 'વેચાણ રસીદ',
    QUOTATION: 'ભાવપત્રક', PROFORMA: 'પ્રોફોર્મા ઇન્વૉઇસ', SALES_ORDER: 'વેચાણ ઓર્ડર', DELIVERY_CHALLAN: 'ડિલિવરી ચલણ', CREDIT_NOTE: 'ક્રેડિટ નોટ', DEBIT_NOTE: 'ડેબિટ નોટ', PURCHASE_ORDER: 'ખરીદ ઓર્ડર',
    number: 'નંબર', date: 'તારીખ', dueDate: 'ચુકવણી તારીખ', validTill: 'માન્ય તારીખ', expected: 'અપેક્ષિત તારીખ', state: 'રાજ્ય', stateCode: 'રાજ્ય કોડ', placeOfSupply: 'પુરવઠાનું સ્થળ',
    contactPerson: 'સંપર્ક વ્યક્તિ', phone: 'ફોન', email: 'ઈમેલ', customer: 'ગ્રાહકની વિગતો', vendor: 'વેન્ડરની વિગતો', shipTo: 'મોકલવાનું સરનામું',
    name: 'નામ', address: 'સરનામું', gstNo: 'જીએસટી નં.', customerCode: 'ગ્રાહક કોડ', paymentTerms: 'ચુકવણી શરતો', srNo: 'ક્રમ', itemCode: 'આઇટમ કોડ',
    description: 'વસ્તુ / સેવા વર્ણન', hsn: 'HSN / SAC', qty: 'જથ્થો', uom: 'એકમ', unitPrice: 'દર', mrp: 'MRP', disc: 'છૂટ', afterDisc: 'કરપાત્ર',
    totalAmount: 'કુલ રકમ', bankDetails: 'બેંક વિગતો', subTotal: 'કરપાત્ર મૂલ્ય', discount: 'છૂટ', shipping: 'શિપિંગ', totalGst: 'કુલ જીએસટી',
    roundOff: 'રાઉન્ડ ઑફ', total: 'કુલ', deposit: 'અગાઉથી મળેલ', paid: 'ચૂકવેલ', balanceDue: 'બાકી રકમ', inWords: 'શબ્દોમાં રકમ', remarks: 'નોંધ',
    conditions: 'નિયમો અને શરતો', for: 'માટે', signatory: 'અધિકૃત સહી', scanToPay: 'સ્કેન કરી ચૂકવો', acceptedBy: 'સ્વીકાર્યું અને સહી કરી',
    poNo: 'પીઓ નં.', salesperson: 'સેલ્સપર્સન', shippingMethod: 'શિપિંગ', recipient: 'મેળવનાર', unregistered: 'અનોંધાયેલ', paymentMode: 'ચુકવણી માધ્યમ',
  },
  mr: {
    TAX_INVOICE: 'कर बीजक', B2C_RETAIL: 'किरकोळ बीजक', EXPORT: 'निर्यात बीजक', BILL_OF_SUPPLY: 'पुरवठा बिल', SALES_RECEIPT: 'विक्री पावती',
    QUOTATION: 'दरपत्रक', PROFORMA: 'प्रोफॉर्मा बीजक', SALES_ORDER: 'विक्री ऑर्डर', DELIVERY_CHALLAN: 'डिलिव्हरी चलन', CREDIT_NOTE: 'क्रेडिट नोट', DEBIT_NOTE: 'डेबिट नोट', PURCHASE_ORDER: 'खरेदी आदेश',
    number: 'क्रमांक', date: 'दिनांक', dueDate: 'देय दिनांक', validTill: 'वैध दिनांक', expected: 'अपेक्षित दिनांक', state: 'राज्य', stateCode: 'राज्य कोड', placeOfSupply: 'पुरवठ्याचे ठिकाण',
    contactPerson: 'संपर्क व्यक्ती', phone: 'फोन', email: 'ईमेल', customer: 'ग्राहकाचा तपशील', vendor: 'विक्रेत्याचा तपशील', shipTo: 'पाठवण्याचा पत्ता',
    name: 'नाव', address: 'पत्ता', gstNo: 'जीएसटी क्र.', customerCode: 'ग्राहक कोड', paymentTerms: 'देय अटी', srNo: 'अ.क्र.', itemCode: 'आयटम कोड',
    description: 'वस्तू / सेवा तपशील', hsn: 'HSN / SAC', qty: 'नग', uom: 'एकक', unitPrice: 'दर', mrp: 'MRP', disc: 'सूट', afterDisc: 'करपात्र',
    totalAmount: 'एकूण रक्कम', bankDetails: 'बँक तपशील', subTotal: 'करपात्र मूल्य', discount: 'सूट', shipping: 'शिपिंग', totalGst: 'एकूण जीएसटी',
    roundOff: 'राउंड ऑफ', total: 'एकूण', deposit: 'आगाऊ मिळालेले', paid: 'भरलेले', balanceDue: 'शिल्लक रक्कम', inWords: 'अक्षरी रक्कम', remarks: 'शेरा',
    conditions: 'अटी व शर्ती', for: 'करिता', signatory: 'अधिकृत स्वाक्षरीकर्ता', scanToPay: 'स्कॅन करून भरा', acceptedBy: 'स्वीकारले व स्वाक्षरी केली',
    poNo: 'पीओ क्र.', salesperson: 'विक्रेता', shippingMethod: 'शिपिंग', recipient: 'प्राप्तकर्ता', unregistered: 'नोंदणीकृत नाही', paymentMode: 'देय माध्यम',
  },
};

export const DOCUMENT_LANGUAGES = [
  ['en', 'English'],
  ['hi', 'हिन्दी (Hindi)'],
  ['gu', 'ગુજરાતી (Gujarati)'],
  ['mr', 'मराठी (Marathi)'],
];

export function sheetLabels(lang = 'en') {
  return { ...LABELS.en, ...(LABELS[lang] || {}) };
}

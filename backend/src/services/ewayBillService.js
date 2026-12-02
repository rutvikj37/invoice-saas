import { round2 } from './gstEngine.js';

function fmtEwayDate(dateStr) {
  const s = String(dateStr || '').slice(0, 10);
  const parts = s.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : s;
}

/**
 * Generates NIC E-Way Bill JSON (v1.0.0821) payload for a finalized sales invoice.
 */
export function buildEwayBillJson({ company = {}, invoice = {}, items = [] }) {
  const fromGstin = String(company.gstin || '').trim().toUpperCase() || 'URP';
  const toGstin = String(invoice.party_gstin || '').trim().toUpperCase() || 'URP';
  const fromStateCode = Number(company.state_code || (fromGstin.length >= 2 ? fromGstin.slice(0, 2) : 27)) || 27;
  const toStateCode = Number(invoice.place_of_supply_code || (toGstin.length >= 2 ? toGstin.slice(0, 2) : fromStateCode)) || fromStateCode;

  const isCreditNote = String(invoice.doc_type || '').toUpperCase() === 'CREDIT_NOTE';
  const docType = isCreditNote ? 'CNT' : 'INV';

  return {
    version: '1.0.0821',
    billLists: [
      {
        userGstin: fromGstin,
        supplyType: 'O',
        subSupplyType: 1,
        subSupplyDesc: '',
        docType,
        docNo: invoice.invoice_number,
        docDate: fmtEwayDate(invoice.invoice_date),
        fromGstin,
        fromTrdName: company.legal_name || company.name || 'Seller',
        fromAddr1: company.address || '',
        fromStateCode,
        actFromStateCode: fromStateCode,
        toGstin,
        toTrdName: invoice.party_name || 'Buyer',
        toAddr1: invoice.party_address || invoice.shipping_address || '',
        toStateCode,
        actToStateCode: toStateCode,
        transactionType: 1,
        totalValue: round2(Number(invoice.taxable_total || 0)),
        cgstValue: round2(Number(invoice.cgst_total || 0)),
        sgstValue: round2(Number(invoice.sgst_total || 0)),
        igstValue: round2(Number(invoice.igst_total || 0)),
        cessValue: 0,
        totInvValue: round2(Number(invoice.grand_total || 0)),
        transMode: 1,
        itemList: (items || []).map((it, idx) => ({
          itemNo: idx + 1,
          productName: it.item_name || it.itemName || 'Item',
          productDesc: it.description || it.item_name || 'Item',
          hsnCode: Number(String(it.hsn_sac || it.hsnSac || '').replace(/\D/g, '')) || 0,
          quantity: Number(it.qty || 1),
          qtyUnit: String(it.unit || 'NOS').toUpperCase().slice(0, 8),
          taxableAmount: round2(Number(it.taxable_amount || it.taxableAmount || 0)),
          cgstRate: Number(it.igst_amount || 0) > 0 ? 0 : round2(Number(it.gst_rate || 0) / 2),
          sgstRate: Number(it.igst_amount || 0) > 0 ? 0 : round2(Number(it.gst_rate || 0) / 2),
          igstRate: Number(it.igst_amount || 0) > 0 ? round2(Number(it.gst_rate || 0)) : 0,
          cessRate: 0,
        })),
      },
    ],
  };
}

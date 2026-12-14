import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';
import { parseLabelDimensions, formatLabelCode, parseLabelCode, DEFAULT_LABEL_SIZE, LABEL_SIZES } from './labelHelper.js';

/**
 * Universal POS Printing Service
 * Conforms to Indian GST compliance and thermal/A4 printing specifications in docs/INVOICE_RECEIPT_SPEC.md.
 * 
 * Supports:
 *  1. printThermalReceipt(invoice, options) - 80mm / 58mm POS thermal receipt rolls
 *  2. printA4Invoice(invoice, options)      - Formal GST Tax Invoice on A4 paper
 *  3. printBarcodeLabels(items, options)    - Shelf/product barcode stickers (Unit QR & Barcode)
 *  4. printDebitNote(note, options)         - Vendor Material Return Debit Note
 */

const GST_STATE_CODES = {
  'jammu and kashmir': '01',
  'himachal pradesh': '02',
  punjab: '03',
  chandigarh: '04',
  uttarakhand: '05',
  haryana: '06',
  delhi: '07',
  rajasthan: '08',
  'uttar pradesh': '09',
  bihar: '10',
  sikkim: '11',
  assam: '18',
  'west bengal': '19',
  jharkhand: '20',
  odisha: '21',
  chhattisgarh: '22',
  'madhya pradesh': '23',
  gujarat: '24',
  maharashtra: '27',
  'andhra pradesh': '37',
  karnataka: '29',
  goa: '30',
  kerala: '32',
  'tamil nadu': '33',
  telangana: '36'
};

export function getGstStateCode(stateName = 'Maharashtra') {
  const key = String(stateName || 'Maharashtra').trim().toLowerCase();
  return GST_STATE_CODES[key] || '27';
}

/**
 * Converts numeric amount to Indian Rupee Words (e.g. 315 -> Three Hundred and Fifteen Rupees Only)
 */
export function numberToWordsINR(amount) {
  const num = Math.floor(Math.abs(Number(amount) || 0));
  if (num === 0) return 'Zero Rupees Only';

  const a = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function inWords(n) {
    if (n < 20) return a[n];
    if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : '');
    if (n < 1000) return a[Math.floor(n / 100)] + ' Hundred' + (n % 100 !== 0 ? ' and ' + inWords(n % 100) : '');
    if (n < 100000) return inWords(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 !== 0 ? ' ' + inWords(n % 1000) : '');
    if (n < 10000000) return inWords(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 !== 0 ? ' ' + inWords(n % 100000) : '');
    return inWords(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 !== 0 ? ' ' + inWords(n % 10000000) : '');
  }

  return inWords(num).trim() + ' Rupees Only';
}

/**
 * Executes print via a hidden iframe to prevent modifying or distorting the active React DOM.
 */
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Returns a copy with every string HTML-escaped, so names and notes typed by staff or customers
 * cannot inject markup or scripts into the print documents built below with template strings.
 */
export function escapeForPrint(value) {
  if (typeof value === 'string') return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
  if (Array.isArray(value)) return value.map(escapeForPrint);
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, escapeForPrint(v)]));
  }
  return value;
}

function printHtmlViaIframe(htmlContent, title = 'POS Print') {
  return new Promise((resolve) => {
    let iframe = document.getElementById('pos_print_iframe');
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'pos_print_iframe';
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0px';
      iframe.style.height = '0px';
      iframe.style.border = 'none';
      iframe.style.zIndex = '-9999';
      document.body.appendChild(iframe);
    }

    const doc = iframe.contentWindow || iframe.contentDocument;
    const iframeDoc = doc.document || doc;

    iframeDoc.open();
    iframeDoc.write(htmlContent);
    iframeDoc.close();

    // Allow styles, fonts, and images to settle before triggering print
    setTimeout(() => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        resolve(true);
      } catch (err) {
        console.error('Error invoking iframe print:', err);
        // Fallback to opening a print window if iframe printing is blocked
        const printWin = window.open('', '_blank', 'width=800,height=600');
        if (printWin) {
          printWin.document.write(htmlContent);
          printWin.document.close();
          printWin.focus();
          printWin.print();
          printWin.close();
        }
        resolve(false);
      }
    }, 250);
  });
}

/**
 * 1. Thermal POS Receipt (80mm / 58mm standard)
 */
export function printThermalReceipt(rawInvoice, rawOptions = {}) {
  if (!rawInvoice) return;
  const invoice = escapeForPrint(rawInvoice);
  const options = escapeForPrint(rawOptions);

  const paperWidth = options.paperWidth || '80mm';
  const widthPx = paperWidth === '58mm' ? '200px' : '290px';
  const isCancelled = (invoice.recordStatus ?? invoice.RecordStatus) === 1;

  const items = Array.isArray(invoice.items) ? invoice.items : (Array.isArray(invoice.Items) ? invoice.Items : []);
  const docNum = invoice.documentNumber || invoice.DocumentNumber || 'INV-0001';
  const storeName = invoice.storeName || invoice.StoreName || 'DailyMart Express';
  const storeAddress = invoice.storeAddress || invoice.StoreAddress || 'Plot 12, Commercial Hub, MG Road, Mumbai';
  const storeGst = invoice.storeGst || invoice.StoreGst || '27AABCU9603R1ZM';
  const storeFssai = invoice.storeFssai || invoice.StoreFssai || '11522001000123';
  const custName = invoice.customerName || invoice.CustomerName || 'Walk-in Customer';
  const rawMobile = invoice.mobileNumber || invoice.MobileNumber || '';
  const cleanMobile = rawMobile.replace(/[^0-9]/g, '');
  const modeOfPayment = invoice.modeOfPayment !== undefined ? invoice.modeOfPayment : (invoice.ModeOfPayment !== undefined ? invoice.ModeOfPayment : 0);
  const paymentModeStr = modeOfPayment === 0 ? 'Cash' : (modeOfPayment === 1 ? 'UPI' : 'Card');

  const subtotal = Number(invoice.subtotal ?? invoice.Subtotal ?? 0);
  const cgst = Number(invoice.cgst ?? invoice.Cgst ?? 0);
  const sgst = Number(invoice.sgst ?? invoice.Sgst ?? 0);
  const igst = Number(invoice.igst ?? invoice.Igst ?? 0);
  const roundOff = Number(invoice.roundOff ?? invoice.RoundOff ?? 0);
  const amount = Number(invoice.amount ?? invoice.Amount ?? 0);

  // Derive tax slabs summary
  const taxSlabs = {};
  items.forEach(item => {
    const rate = Number(item.taxPercent ?? item.TaxPercent ?? 0);
    const key = `${rate}%`;
    const qty = Number(item.quantity ?? item.Quantity ?? 1);
    const itemRate = Number(item.rate ?? item.Rate ?? item.cost ?? item.Cost ?? 0);
    const lineBase = itemRate * qty;
    const itemCgst = Number(item.cgst ?? item.Cgst ?? 0);
    const itemSgst = Number(item.sgst ?? item.Sgst ?? 0);
    const itemIgst = Number(item.igst ?? item.Igst ?? 0);

    if (!taxSlabs[key]) {
      taxSlabs[key] = { rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    }
    taxSlabs[key].taxable += lineBase;
    taxSlabs[key].cgst += itemCgst;
    taxSlabs[key].sgst += itemSgst;
    taxSlabs[key].igst += itemIgst;
  });

  const invDate = invoice.date || invoice.Date;
  const formattedDate = invDate ? new Date(invDate).toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN');
  const formattedTime = invDate ? new Date(invDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Receipt - ${docNum}</title>
  <style>
    @page {
      size: ${paperWidth} auto;
      margin: 0mm;
    }
    body {
      margin: 0;
      padding: 6px 8px;
      font-family: 'Courier New', Courier, monospace, sans-serif;
      font-size: 11px;
      line-height: 1.25;
      color: #000;
      background: #fff;
      width: ${widthPx};
      max-width: ${widthPx};
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .bold { font-weight: bold; }
    .divider {
      border-top: 1px dashed #000;
      margin: 5px 0;
    }
    .double-divider {
      border-top: 2px solid #000;
      margin: 5px 0;
    }
    .store-name {
      font-size: 15px;
      font-weight: 800;
      margin-bottom: 2px;
      letter-spacing: 0.5px;
    }
    .store-info {
      font-size: 10px;
      line-height: 1.2;
    }
    .flex-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 2px;
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin: 4px 0;
    }
    .items-table th {
      border-bottom: 1px dashed #000;
      padding: 3px 0;
      font-size: 10px;
      text-align: left;
    }
    .items-table td {
      padding: 2px 0;
      font-size: 10.5px;
      vertical-align: top;
    }
    .tax-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.5px;
      margin-top: 3px;
    }
    .tax-table th, .tax-table td {
      padding: 1px 0;
      text-align: right;
    }
    .tax-table th:first-child, .tax-table td:first-child {
      text-align: left;
    }
    .grand-total {
      font-size: 14px;
      font-weight: 800;
      margin: 4px 0;
    }
    .cancelled-badge {
      border: 2px solid #000;
      text-align: center;
      font-weight: 800;
      font-size: 14px;
      padding: 3px;
      margin: 6px 0;
      letter-spacing: 2px;
    }
    .footer-note {
      font-size: 9.5px;
      text-align: center;
      margin-top: 6px;
      line-height: 1.3;
    }
  </style>
</head>
<body>
  ${isCancelled ? '<div class="cancelled-badge">*** CANCELLED ***</div>' : ''}

  <div class="text-center">
    <img src="/favicon.svg" alt="Logo" style="width: 34px; height: 34px; margin-bottom: 4px;" />
    <div class="store-name">${storeName}</div>
    <div class="store-info">${storeAddress}</div>
    <div class="store-info">GSTIN: ${storeGst}</div>
    <div class="store-info">FSSAI: ${storeFssai}</div>
    <div class="store-info">Phone: +91 98765 43210</div>
  </div>

  <div class="double-divider"></div>

  <div class="flex-row">
    <span>INV NO: <strong>${docNum}</strong></span>
  </div>
  <div class="flex-row">
    <span>DATE: ${formattedDate} ${formattedTime}</span>
    <span>PAY: <strong>${paymentModeStr}</strong></span>
  </div>
  <div class="flex-row">
    <span>CUST: ${custName.slice(0, 20)}</span>
  </div>
  ${cleanMobile ? `<div class="flex-row"><span>MOB: +91 ${cleanMobile.slice(-10)}</span></div>` : ''}

  <div class="divider"></div>

  <table class="items-table">
    <thead>
      <tr>
        <th style="width: 44%;">ITEM</th>
        <th style="width: 18%; text-align: center;">QTY/UNIT</th>
        <th style="width: 18%; text-align: right;">RATE</th>
        <th style="width: 20%; text-align: right;">TOTAL</th>
      </tr>
    </thead>
    <tbody>
      ${items.map(item => {
        const name = item.productName || item.ProductName || item.name || item.Name || 'Item';
        const u = (item.unit || item.Unit || '').toUpperCase();
        const q = Number(item.quantity ?? item.Quantity ?? 1);
        const qStr = q % 1 === 0 ? q : q.toFixed(3);
        const itemRate = Number(item.rate ?? item.Rate ?? item.cost ?? item.Cost ?? 0);
        const itemTotal = Number(item.total ?? item.Total ?? (itemRate * q));
        return `
        <tr>
          <td>${name}</td>
          <td style="text-align: center;">${qStr} ${u ? `<span style="font-size: 8.5px;">${u}</span>` : ''}</td>
          <td style="text-align: right;">${itemRate.toFixed(2)}</td>
          <td style="text-align: right;" class="bold">${itemTotal.toFixed(2)}</td>
        </tr>
        `;
      }).join('')}
    </tbody>
  </table>

  <div class="divider"></div>

  <div class="flex-row">
    <span>TAXABLE VALUE:</span>
    <span>₹${subtotal.toFixed(2)}</span>
  </div>
  <div class="flex-row">
    <span>CGST:</span>
    <span>₹${cgst.toFixed(2)}</span>
  </div>
  <div class="flex-row">
    <span>SGST:</span>
    <span>₹${sgst.toFixed(2)}</span>
  </div>
  ${igst > 0 ? `
  <div class="flex-row">
    <span>IGST:</span>
    <span>₹${igst.toFixed(2)}</span>
  </div>` : ''}
  ${roundOff !== 0 ? `
  <div class="flex-row">
    <span>ROUND OFF:</span>
    <span>${roundOff > 0 ? '+' : ''}₹${roundOff.toFixed(2)}</span>
  </div>` : ''}

  <div class="double-divider"></div>

  <div class="flex-row grand-total">
    <span>GRAND TOTAL:</span>
    <span>₹${amount.toFixed(2)}</span>
  </div>

  <div class="double-divider"></div>

  <div class="bold" style="font-size: 10px; margin-top: 4px;">TAX SUMMARY:</div>
  <table class="tax-table">
    <thead>
      <tr>
        <th>Rate</th>
        <th>Taxable</th>
        <th>CGST</th>
        <th>SGST</th>
      </tr>
    </thead>
    <tbody>
      ${Object.keys(taxSlabs).map(k => `
        <tr>
          <td>${k}</td>
          <td>₹${taxSlabs[k].taxable.toFixed(2)}</td>
          <td>₹${taxSlabs[k].cgst.toFixed(2)}</td>
          <td>₹${taxSlabs[k].sgst.toFixed(2)}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>

  <div class="divider"></div>

  <div class="footer-note">
    <strong>Thank You For Shopping With Us!</strong><br />
    No Exchange After 7 Days.<br />
    Computer Generated Tax Invoice
  </div>
</body>
</html>
`;

  return printHtmlViaIframe(html, `Receipt_${docNum}`);
}

/**
 * 2. Formal A4 Tax Invoice (GST Compliant)
 */
export function printA4Invoice(rawInvoice, rawOptions = {}) {
  if (!rawInvoice) return;
  const invoice = escapeForPrint(rawInvoice);
  const options = escapeForPrint(rawOptions);

  const isCancelled = (invoice.recordStatus ?? invoice.RecordStatus) === 1;
  const items = Array.isArray(invoice.items) ? invoice.items : (Array.isArray(invoice.Items) ? invoice.Items : []);
  const docNum = invoice.documentNumber || invoice.DocumentNumber || 'INV';
  const storeName = invoice.storeName || invoice.StoreName || invoice.Store?.Name || 'DailyMart Express';
  const storeAddress = invoice.storeAddress || invoice.StoreAddress || invoice.Store?.Address || 'Plot 12, Commercial Hub, MG Road, Mumbai, Maharashtra 400001';
  const storeGst = invoice.storeGst || invoice.StoreGst || invoice.Store?.GstNumber || '27AABCU9603R1ZM';
  const storeFssai = invoice.storeFssai || invoice.StoreFssai || invoice.Store?.FoodLicenseNumber || '11522001000123';
  const storeState = invoice.storeState || invoice.StoreState || invoice.Store?.State || 'Maharashtra';
  const storePhone = invoice.storePhone || invoice.StorePhone || invoice.Store?.MobileNumber || invoice.Store?.PhoneNumber || '+91 98765 43210';
  const storeStateCode = getGstStateCode(storeState);
  const custName = invoice.customerName || invoice.CustomerName || 'Walk-in Customer';
  const rawMobile = invoice.mobileNumber || invoice.MobileNumber || '';
  const cleanMobile = rawMobile.replace(/[^0-9]/g, '');
  const custGst = invoice.customerGst || invoice.CustomerGst || invoice.customer?.gstin || '';
  const custState = invoice.customerState || invoice.CustomerState || invoice.customer?.state || storeState;
  const custStateCode = getGstStateCode(custState);
  const cashierLabel = options.cashierName || invoice.cashierName || invoice.CashierName || 'Store Staff';
  const modeOfPayment = invoice.modeOfPayment !== undefined ? invoice.modeOfPayment : (invoice.ModeOfPayment !== undefined ? invoice.ModeOfPayment : 0);
  const paymentModeStr = modeOfPayment === 0 ? 'Cash' : (modeOfPayment === 1 ? 'UPI' : 'Card');

  const subtotal = Number(invoice.subtotal ?? invoice.Subtotal ?? 0);
  const cgst = Number(invoice.cgst ?? invoice.Cgst ?? 0);
  const sgst = Number(invoice.sgst ?? invoice.Sgst ?? 0);
  const igst = Number(invoice.igst ?? invoice.Igst ?? 0);
  const roundOff = Number(invoice.roundOff ?? invoice.RoundOff ?? 0);
  const amount = Number(invoice.amount ?? invoice.Amount ?? 0);
  const invDate = invoice.date || invoice.Date;
  const formattedDate = invDate ? new Date(invDate).toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN');
  const amountWords = numberToWordsINR(amount);

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Tax Invoice - ${docNum}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 15mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 12px;
      line-height: 1.4;
      color: #1F2937;
      background: #fff;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .invoice-card {
      width: 100%;
      position: relative;
    }
    .header-table {
      width: 100%;
      border-bottom: 2px solid #3B5BDB;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .header-table td {
      vertical-align: top;
    }
    .store-brand {
      font-size: 24px;
      font-weight: 800;
      color: #1F2937;
      margin-bottom: 3px;
    }
    .store-address {
      font-size: 11px;
      color: #4B5563;
      line-height: 1.35;
    }
    .invoice-title {
      font-size: 22px;
      font-weight: 800;
      color: #3B5BDB;
      text-align: right;
      letter-spacing: 0.5px;
    }
    .invoice-meta {
      font-size: 12px;
      text-align: right;
      margin-top: 4px;
    }
    .meta-box {
      width: 100%;
      border: 1px solid #E2E8F0;
      border-radius: 4px;
      margin-bottom: 16px;
      background: #F8FAFC;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
    }
    .meta-table td {
      padding: 8px 12px;
      vertical-align: top;
      width: 50%;
      font-size: 11.5px;
    }
    .meta-table td:first-child {
      border-right: 1px solid #E2E8F0;
    }
    .meta-title {
      font-size: 10.5px;
      font-weight: 700;
      color: #64748B;
      text-transform: uppercase;
      margin-bottom: 4px;
      letter-spacing: 0.5px;
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
    }
    .items-table th {
      background: #F1F5F9;
      color: #334155;
      font-weight: 700;
      font-size: 11px;
      text-transform: uppercase;
      padding: 8px 6px;
      border: 1px solid #CBD5E1;
      text-align: right;
    }
    .items-table th:first-child, .items-table th:nth-child(2) {
      text-align: left;
    }
    .items-table td {
      padding: 7px 6px;
      border: 1px solid #E2E8F0;
      font-size: 11.5px;
      text-align: right;
    }
    .items-table td:first-child, .items-table td:nth-child(2) {
      text-align: left;
    }
    .items-table tbody tr:nth-child(even) {
      background: #FAFAFA;
    }
    .totals-wrapper {
      width: 100%;
      margin-bottom: 16px;
    }
    .totals-table {
      width: 320px;
      float: right;
      border-collapse: collapse;
    }
    .totals-table td {
      padding: 4px 8px;
      font-size: 12px;
    }
    .totals-table tr.grand-row td {
      font-size: 15px;
      font-weight: 800;
      color: #1F2937;
      border-top: 2px solid #3B5BDB;
      border-bottom: 2px solid #3B5BDB;
      padding: 6px 8px;
    }
    .words-box {
      clear: both;
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
      padding: 8px 12px;
      border-radius: 4px;
      margin-bottom: 16px;
      font-size: 11.5px;
    }
    .footer-table {
      width: 100%;
      margin-top: 24px;
      border-top: 1px solid #CBD5E1;
      padding-top: 12px;
    }
    .footer-table td {
      vertical-align: top;
      font-size: 10.5px;
      color: #4B5563;
    }
    .sign-box {
      text-align: center;
      width: 180px;
      float: right;
      border-top: 1px solid #94A3B8;
      padding-top: 4px;
      margin-top: 40px;
      font-weight: 700;
    }
    .watermark-cancelled {
      position: absolute;
      top: 35%;
      left: 15%;
      font-size: 80px;
      font-weight: 900;
      color: rgba(220, 38, 38, 0.12);
      transform: rotate(-30deg);
      border: 6px solid rgba(220, 38, 38, 0.12);
      padding: 10px 40px;
      border-radius: 12px;
      letter-spacing: 8px;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div class="invoice-card">
    ${isCancelled ? '<div class="watermark-cancelled">CANCELLED</div>' : ''}

    <table class="header-table">
      <tr>
        <td style="width: 60%;">
          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 4px;">
            <img src="/favicon.svg" alt="Logo" style="width: 44px; height: 44px; border-radius: 8px; object-fit: contain;" />
            <div>
              <div class="store-brand">${storeName}</div>
              <div class="store-address">${storeAddress}</div>
            </div>
          </div>
          <div class="store-address"><strong>GSTIN:</strong> ${storeGst} | <strong>FSSAI:</strong> ${storeFssai}</div>
          <div class="store-address">State: ${storeState} (Code: ${storeStateCode}) | Phone: ${storePhone}</div>
        </td>
        <td style="width: 40%;">
          <div class="invoice-title">TAX INVOICE</div>
          <div class="invoice-meta"><strong>Invoice No:</strong> ${docNum}</div>
          <div class="invoice-meta"><strong>Date:</strong> ${formattedDate}</div>
          <div class="invoice-meta"><strong>Payment Mode:</strong> ${paymentModeStr}</div>
          ${isCancelled ? '<div class="invoice-meta" style="color: #DC2626; font-weight: bold;">STATUS: CANCELLED</div>' : ''}
        </td>
      </tr>
    </table>

    <div class="meta-box">
      <table class="meta-table">
        <tr>
          <td>
            <div class="meta-title">Bill To (Customer Details)</div>
            <div style="font-size: 13px; font-weight: 700;">${custName}</div>
            ${cleanMobile ? `<div>Phone: +91 ${cleanMobile.slice(-10)}</div>` : ''}
            ${custGst ? `<div><strong>Customer GSTIN:</strong> ${custGst}</div>` : ''}
            <div>State: ${custState} (Code: ${custStateCode})</div>
          </td>
          <td>
            <div class="meta-title">Invoice & Dispatch Details</div>
            <div><strong>Place of Supply:</strong> ${custState} (${custStateCode})</div>
            <div><strong>Reverse Charge:</strong> No</div>
            <div><strong>Outlet:</strong> ${storeName}</div>
            <div><strong>Cashier:</strong> ${cashierLabel}</div>
          </td>
        </tr>
      </table>
    </div>

    <table class="items-table">
      <thead>
        <tr>
          <th style="width: 5%;">#</th>
          <th style="width: 35%;">Description of Goods</th>
          <th style="width: 12%; text-align: center;">Qty & Unit</th>
          <th style="width: 12%;">Rate (₹)</th>
          <th style="width: 12%;">Taxable (₹)</th>
          <th style="width: 10%;">GST (%)</th>
          <th style="width: 14%;">Total (₹)</th>
        </tr>
      </thead>
      <tbody>
        ${items.map((item, idx) => {
          const name = item.productName || item.ProductName || item.name || item.Name || 'Item';
          const u = (item.unit || item.Unit || 'PCS').toUpperCase();
          const q = Number(item.quantity ?? item.Quantity ?? 1);
          const qStr = q % 1 === 0 ? q : q.toFixed(3);
          const r = Number(item.rate ?? item.Rate ?? item.cost ?? item.Cost ?? 0);
          const taxable = Number(item.subtotal ?? item.Subtotal ?? (r * q));
          const taxPct = Number(item.taxPercent ?? item.TaxPercent ?? 5);
          const t = Number(item.total ?? item.Total ?? (taxable + Number(item.cgst ?? item.Cgst ?? 0) + Number(item.sgst ?? item.Sgst ?? 0) + Number(item.igst ?? item.Igst ?? 0)));
          return `
          <tr>
            <td>${idx + 1}</td>
            <td><strong>${name}</strong></td>
            <td style="text-align: center;"><strong>${qStr}</strong> <span style="font-size: 11px; color: #555;">${u}</span></td>
            <td>${r.toFixed(2)}</td>
            <td>${taxable.toFixed(2)}</td>
            <td>${taxPct}%</td>
            <td><strong>${t.toFixed(2)}</strong></td>
          </tr>
          `;
        }).join('')}
      </tbody>
    </table>

    <div class="totals-wrapper">
      <table class="totals-table">
        <tr>
          <td>Taxable Subtotal:</td>
          <td style="text-align: right; font-weight: 600;">₹${subtotal.toFixed(2)}</td>
        </tr>
        <tr>
          <td>Total CGST:</td>
          <td style="text-align: right; font-weight: 600;">₹${cgst.toFixed(2)}</td>
        </tr>
        <tr>
          <td>Total SGST:</td>
          <td style="text-align: right; font-weight: 600;">₹${sgst.toFixed(2)}</td>
        </tr>
        ${igst > 0 ? `
        <tr>
          <td>Total IGST:</td>
          <td style="text-align: right; font-weight: 600;">₹${igst.toFixed(2)}</td>
        </tr>` : ''}
        ${roundOff !== 0 ? `
        <tr>
          <td>Round Off:</td>
          <td style="text-align: right; font-weight: 600;">${roundOff > 0 ? '+' : ''}₹${roundOff.toFixed(2)}</td>
        </tr>` : ''}
        <tr class="grand-row">
          <td>GRAND TOTAL:</td>
          <td style="text-align: right; color: #3B5BDB;">₹${amount.toFixed(2)}</td>
        </tr>
      </table>
    </div>

    <div class="words-box">
      <strong>Amount in Words:</strong> ${amountWords}
    </div>

    ${isCancelled && (invoice.cancellationReason || invoice.CancellationReason) ? `
    <div style="background: #FEF2F2; border: 1px solid #F87171; padding: 8px 12px; border-radius: 4px; color: #991B1B; margin-bottom: 16px; font-size: 11.5px;">
      <strong>Cancellation Notice:</strong> Cancelled on ${new Date(invoice.cancelledAt || invoice.CancelledAt || invoice.updated || invoice.Updated || Date.now()).toLocaleString('en-IN')}. Reason: ${invoice.cancellationReason || invoice.CancellationReason}
    </div>` : ''}

    <table class="footer-table">
      <tr>
        <td style="width: 65%;">
          <div style="font-weight: 700; margin-bottom: 2px;">Terms & Conditions:</div>
          <div>1. Goods once sold can be exchanged within 7 days against original invoice.</div>
          <div>2. Perishable items and cut bakery goods are non-returnable.</div>
          <div>3. Subject to Mumbai Jurisdiction.</div>
        </td>
        <td style="width: 35%;">
          <div class="sign-box">
            Authorized Signatory<br />
            <span style="font-size: 9.5px; font-weight: normal; color: #64748B;">For ${storeName}</span>
          </div>
        </td>
      </tr>
    </table>
  </div>
</body>
</html>
`;

  return printHtmlViaIframe(html, `Invoice_${docNum}`);
}

/**
 * 3. Unique Unit QR & Barcode Labels Printing (Material Inward)
 * Supports multi-unit packet serialization (e.g. 7 milk packets -> 7 unique stickers),
 * rendered with vector SVG QR codes and Code 128 barcodes, printable in one PDF document.
 */
export async function printBarcodeLabels(rawItemsOrUnits, rawOptions = {}) {
  if (!rawItemsOrUnits || rawItemsOrUnits.length === 0) return;
  const itemsOrUnits = escapeForPrint(rawItemsOrUnits);
  const options = escapeForPrint(rawOptions);

  const storeName = options.storeName || 'DailyMart';
  const layout = options.layout || 'thermal'; // 'thermal' (Individual stickers) | 'sheet' (A4 Multi-label Sheet)
  const isThermal = layout === 'thermal';

  // Sizing parameters (support '50x25', '50x30', '58x40', '80x50', or custom dimensions)
  const sizeKey = options.labelSize || options.paperWidth || DEFAULT_LABEL_SIZE;
  const dim = parseLabelDimensions(sizeKey);
  const { width, height, qrSize, fontSize } = dim;

  // Printer alignment offset calibration (in millimeters)
  const offsetX = parseFloat(options.offsetX || options.offset_x || 0) || 0;
  const offsetY = parseFloat(options.offsetY || options.offset_y || 0) || 0;

  // 1. Expand items into individual unit labels
  const unitLabels = [];
  (itemsOrUnits || []).forEach((item, itemIdx) => {
    if (item.code || item.Code) {
      // Already an individual serialized label unit from PostgreSQL label_units table
      const code = item.code || item.Code;
      const parsed = parseLabelCode(code);
      unitLabels.push({
        Code: code,
        ProductNumber: parsed.productNumber || item.productNumber || item.ProductNumber || item.barcode || item.Barcode || '',
        ProductName: item.productName || item.ProductName || item.name || item.Name || 'Product',
        Mrp: item.mrp || item.Mrp || item.cost || item.Cost || item.rate || item.Rate || 0,
        BatchNo: item.batchNo || item.BatchNo || parsed.batchNo || 'B0001',
        ExpiryDate: item.expiryDate || item.ExpiryDate || null,
        UnitIndex: item.unitIndex || item.UnitIndex || (itemIdx + 1),
        TotalUnits: item.totalUnits || item.TotalUnits || itemsOrUnits.length
      });
    } else if (item.Serial && (item.UnitIndex !== undefined || item.QrPayload)) {
      // Legacy unit-level label object
      const parsed = parseLabelCode(item.Serial);
      unitLabels.push({
        Code: parsed.cleanCode || item.Serial,
        ProductNumber: parsed.productNumber || item.Barcode || item.ProductNumber || '',
        ProductName: item.ProductName || item.name || 'Product',
        Mrp: item.Mrp || item.Rate || 0,
        BatchNo: parsed.batchNo || item.BatchNo || 'B0001',
        ExpiryDate: item.ExpiryDate || null,
        UnitIndex: item.UnitIndex || 1,
        TotalUnits: item.TotalUnits || 1
      });
    } else if (Array.isArray(item.UnitBarcodes) && item.UnitBarcodes.length > 0) {
      // Line item containing precomputed UnitBarcodes
      item.UnitBarcodes.forEach((u, uIdx) => {
        const uCode = u.Code || u.code || u.Serial || u.serial;
        const parsed = parseLabelCode(uCode);
        unitLabels.push({
          Code: parsed.cleanCode || uCode,
          ProductNumber: parsed.productNumber || item.ProductNumber || item.Barcode || '',
          ProductName: item.ProductName || item.name || 'Product',
          Mrp: u.Mrp || item.Mrp || item.Rate || 0,
          BatchNo: parsed.batchNo || item.BatchNo || 'B0001',
          ExpiryDate: u.ExpiryDate || item.ExpiryDate || null,
          UnitIndex: u.UnitIndex || (uIdx + 1),
          TotalUnits: u.TotalUnits || item.UnitBarcodes.length
        });
      });
    } else {
      // Line item without precomputed labels - expand by ReceivedQty
      const baseBarcode = item.Barcode || item.ProductNumber || `200100${String(Date.now()).slice(-4)}${String(itemIdx + 1).padStart(2, '0')}`;
      const batchNo = item.BatchNo || item.batchNo || 'B0001';
      const qty = Math.max(1, Math.round(Number(item.ReceivedQty || item.Quantity || 1)));
      for (let i = 1; i <= qty; i++) {
        const labelCode = formatLabelCode(baseBarcode, batchNo, i);
        unitLabels.push({
          Code: labelCode,
          ProductNumber: baseBarcode,
          ProductName: item.ProductName || item.name || 'Product',
          Mrp: item.Mrp || item.mrp || item.Rate || item.Cost || 0,
          BatchNo: batchNo,
          ExpiryDate: item.ExpiryDate || item.expiryDate || null,
          UnitIndex: i,
          TotalUnits: qty
        });
      }
    }
  });

  if (unitLabels.length === 0) return;

  // 2. Generate vector QR data URLs with strict canonical label code (NEVER JSON)
  const cardsHtml = await Promise.all(unitLabels.map(async (unit) => {
    let qrElement = '';
    const qrData = unit.Code; // Strictly <ProductNumber>-<BatchNo>-<Serial>

    try {
      // A white border (quiet zone) round the code is what lets a phone or laptop camera find it
      const qrDataUrl = await QRCode.toDataURL(qrData, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 360,
        color: { dark: '#000000', light: '#ffffff' }
      });
      qrElement = `<img src="${qrDataUrl}" class="qr-img" alt="QR" />`;
    } catch {
      try {
        const qrSvg = await QRCode.toString(qrData, {
          type: 'svg',
          margin: 2,
          errorCorrectionLevel: 'M',
          color: { dark: '#000000', light: '#ffffff' }
        });
        qrElement = `<div class="qr-svg-wrap">${qrSvg}</div>`;
      } catch {
        qrElement = `<div class="qr-err">QR Error</div>`;
      }
    }

    const mrp = Number(unit.Mrp || 0).toFixed(2);
    const unitBadge = unit.TotalUnits > 1 ? `${unit.UnitIndex}/${unit.TotalUnits}` : '1/1';
    // Only a real date prints; products that don't track expiry get no EXP line at all
    const cleanExp = /^\d{4}-\d{2}-\d{2}/.test(String(unit.ExpiryDate || '')) ? String(unit.ExpiryDate).slice(0, 10) : '';

    return `
      <div class="${isThermal ? 'label-card' : 'sheet-card'}">
        <div class="card-top">
          <span class="store-tag">${storeName}</span>
          <span class="pkt-badge">${unitBadge}</span>
        </div>

        <div class="prod-title" title="${unit.ProductName}">${unit.ProductName}</div>

        <div class="card-body">
          <div class="qr-box">
            ${qrElement}
          </div>
          <div class="info-box">
            <div class="lbl-code">${unit.Code}</div>
            <div class="lbl-row"><span>BATCH:</span> <strong>${unit.BatchNo}</strong></div>
            ${cleanExp ? `<div class="lbl-row"><span>EXP:</span> <strong>${cleanExp}</strong></div>` : ''}
            <div class="lbl-mrp">MRP: <strong>₹${mrp}</strong></div>
            <div class="lbl-tax-tag">INCL. OF ALL TAXES</div>
          </div>
        </div>
      </div>
    `;
  }));

  // Calculate A4 sheet columns
  // A4 width: 210mm. Printable margin: 8mm on left and right = 194mm.
  const sheetCols = Math.max(1, Math.min(4, Math.floor(194 / (width + 3))));

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>DailyMart QR Labels (${unitLabels.length} Units)</title>
  <style>
    @page {
      size: ${isThermal ? `${width}mm ${height}mm` : 'A4 portrait'};
      margin: ${isThermal ? '0mm' : '8mm 6mm'};
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      background: #ffffff;
      color: #000000;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    ${isThermal ? `
      /* Thermal Sticker Roll Layout */
      body {
        width: ${width}mm;
      }
      .label-card {
        width: ${width}mm;
        height: ${height}mm;
        max-width: ${width}mm;
        max-height: ${height}mm;
        padding: 1.2mm 1.8mm;
        box-sizing: border-box;
        page-break-after: always;
        break-after: page;
        page-break-inside: avoid;
        break-inside: avoid;
        overflow: hidden;
        position: relative;
        background: #ffffff;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        transform: translate(${offsetX}mm, ${offsetY}mm);
      }
    ` : `
      /* A4 Multi-label Sheet Layout */
      .sheet-grid {
        display: grid;
        grid-template-columns: repeat(${sheetCols}, 1fr);
        gap: 2.5mm;
        width: 100%;
      }
      .sheet-card {
        width: 100%;
        height: ${height}mm;
        max-height: ${height}mm;
        padding: 1.5mm 2mm;
        box-sizing: border-box;
        border: 1px dashed #94a3b8;
        border-radius: 2px;
        page-break-inside: avoid;
        break-inside: avoid;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        background: #ffffff;
      }
    `}

    .card-top {
      width: 100%;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 0.8px solid #000;
      padding-bottom: 0.5mm;
      line-height: 1;
    }
    .store-tag {
      font-size: ${Math.max(6.5, fontSize * 0.9)}pt;
      font-weight: 900;
      letter-spacing: 0.5px;
      text-transform: uppercase;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 72%;
    }
    .pkt-badge {
      font-size: ${Math.max(6, fontSize * 0.8)}pt;
      font-weight: 800;
      background: #000;
      color: #fff;
      padding: 0.5px 3px;
      border-radius: 2px;
      line-height: 1.1;
    }

    .prod-title {
      width: 100%;
      font-size: ${Math.max(7, fontSize * 0.95)}pt;
      font-weight: 800;
      line-height: 1.15;
      margin: 0.5mm 0;
      overflow: hidden;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      word-break: break-word;
    }

    .card-body {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1.5mm;
      flex: 1;
      overflow: hidden;
    }

    .qr-box {
      width: ${qrSize}mm;
      height: ${qrSize}mm;
      min-width: ${qrSize}mm;
      min-height: ${qrSize}mm;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #fff;
    }
    .qr-box img, .qr-box svg {
      width: ${qrSize}mm !important;
      height: ${qrSize}mm !important;
      object-fit: contain;
      display: block;
    }

    .info-box {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: center;
      min-width: 0;
      line-height: 1.15;
    }

    .lbl-code {
      font-family: 'Courier New', Courier, monospace;
      font-size: ${Math.max(5.5, fontSize * 0.75)}pt;
      font-weight: 900;
      letter-spacing: 0.3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-bottom: 0.5mm;
    }

    .lbl-row {
      font-size: ${Math.max(6, fontSize * 0.8)}pt;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lbl-row span {
      color: #333;
      font-weight: 600;
      margin-right: 1px;
    }
    .lbl-row strong {
      font-weight: 800;
      color: #000;
    }

    .lbl-mrp {
      font-size: ${Math.max(7.5, fontSize * 1.05)}pt;
      font-weight: 900;
      margin-top: 0.5mm;
      white-space: nowrap;
    }
    .lbl-mrp strong {
      font-size: ${Math.max(8, fontSize * 1.15)}pt;
      font-weight: 900;
    }

    .lbl-tax-tag {
      font-size: ${Math.max(5, fontSize * 0.65)}pt;
      color: #444;
      font-weight: 700;
      letter-spacing: 0.2px;
    }
  </style>
</head>
<body>
  ${isThermal ? `
    <div class="thermal-container">
      ${cardsHtml.join('')}
    </div>
  ` : `
    <div class="sheet-grid">
      ${cardsHtml.join('')}
    </div>
  `}
</body>
</html>
  `;

  return printHtmlViaIframe(html, `DailyMart_QR_Labels_${unitLabels.length}_Packets`);
}

/**
 * Generates and prints a single alignment calibration test label
 */
export async function printTestLabel(options = {}) {
  const sample = {
    Code: '200100008401-B0001-001',
    ProductNumber: '200100008401',
    ProductName: 'DailyMart Test Product 500g',
    Mrp: 99.00,
    BatchNo: 'B0001',
    ExpiryDate: new Date(Date.now() + 60 * 86400000).toISOString().split('T')[0],
    UnitIndex: 1,
    TotalUnits: 1
  };
  return printBarcodeLabels([sample], { ...options, isTestPrint: true });
}


/**
 * 4. Material Return Debit Note Printing
 */
export function printDebitNote(rawNote, rawOptions = {}) {
  if (!rawNote) return;
  const note = escapeForPrint(rawNote);
  const options = escapeForPrint(rawOptions);

  const formattedDate = note.Date ? new Date(note.Date).toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN');
  const amountWords = numberToWordsINR(note.TotalReturnAmount || 0);

  const noteNo = note.DocumentNumber || note.ReturnNoteNumber || 'MRN-2026-00000';
  const store = options.store || note.Store || {};
  const storeName = store.name || store.Name || 'DailyMart Express';
  const storeAddress = store.address || store.Address || 'Plot 12, Commercial Hub, MG Road, Mumbai';
  const storeGst = store.gstin || store.gstNumber || store.GstNumber || '27AABCU9603R1ZM';

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Debit Note - ${noteNo}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 15mm;
    }
    body {
      font-family: Arial, sans-serif;
      font-size: 12px;
      color: #1F2937;
      margin: 0;
    }
    .header {
      display: flex;
      justify-content: space-between;
      border-bottom: 2px solid #E03131;
      padding-bottom: 10px;
      margin-bottom: 16px;
    }
    .title {
      font-size: 22px;
      font-weight: 800;
      color: #E03131;
    }
    .box {
      border: 1px solid #CBD5E1;
      padding: 10px;
      border-radius: 4px;
      margin-bottom: 16px;
      background: #F8FAFC;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
    }
    th, td {
      border: 1px solid #CBD5E1;
      padding: 8px;
    }
    th {
      background: #F1F5F9;
      text-align: left;
    }
    .sign-row {
      display: flex;
      justify-content: space-between;
      margin-top: 50px;
    }
    .sign-item {
      width: 200px;
      border-top: 1px solid #000;
      text-align: center;
      padding-top: 4px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="header">
    <div style="display: flex; align-items: center; gap: 10px;">
      <img src="/favicon.svg" alt="Logo" style="width: 44px; height: 44px; border-radius: 8px; object-fit: contain;" />
      <div>
        <h2 style="margin: 0;">${storeName}</h2>
        <div style="font-size: 11px; color: #4B5563;">${storeAddress}</div>
        <div style="font-size: 11px;">GSTIN: ${storeGst}</div>
      </div>
    </div>
    <div style="text-align: right;">
      <div class="title">DEBIT NOTE</div>
      <div><strong>Note No:</strong> ${noteNo}</div>
      <div><strong>Date:</strong> ${formattedDate}</div>
    </div>
  </div>

  <div class="box">
    <strong>DEBIT TO VENDOR:</strong><br />
    <span style="font-size: 14px; font-weight: 700;">${note.VendorName || 'Supplier'}</span><br />
    Reason for Return: <strong>${note.ReturnReason || 'Damaged goods'}</strong><br />
    Status: <strong>${note.Status || 'Credit Note Pending'}</strong>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 8%;">#</th>
        <th style="width: 47%;">Item Description</th>
        <th style="width: 15%; text-align: center;">Returned Qty</th>
        <th style="width: 15%; text-align: right;">Rate (₹)</th>
        <th style="width: 15%; text-align: right;">Debit Amount (₹)</th>
      </tr>
    </thead>
    <tbody>
      ${Array.isArray(note.Items) && note.Items.length > 0
        ? note.Items.map((itm, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td>
              <strong>${itm.ProductName || 'Item'}</strong>
              ${itm.ProductId ? `<br><small style="color:#6B7280;">SKU: ${itm.ProductId}</small>` : ''}
              ${itm.BatchBarcode ? `<br><small style="color:#6B7280;">Batch: ${itm.BatchBarcode}</small>` : ''}
            </td>
            <td style="text-align: center;">${itm.Quantity || itm.ReturnQty || 1}</td>
            <td style="text-align: right;">₹${Number(itm.Rate || 0).toFixed(2)}</td>
            <td style="text-align: right; font-weight: 700;">₹${Number(itm.Total || (itm.Quantity * itm.Rate) || 0).toFixed(2)}</td>
          </tr>
        `).join('')
        : `
          <tr>
            <td>1</td>
            <td>Stock Return against ${note.ReturnReason || 'Damage / Expiry'}</td>
            <td style="text-align: center;">1 Lot</td>
            <td style="text-align: right;">₹${Number(note.TotalReturnAmount || 0).toFixed(2)}</td>
            <td style="text-align: right; font-weight: 700;">₹${Number(note.TotalReturnAmount || 0).toFixed(2)}</td>
          </tr>
        `
      }
    </tbody>
  </table>

  <div style="text-align: right; font-size: 16px; font-weight: 800; margin-bottom: 12px; color: #E03131;">
    TOTAL DEBIT AMOUNT: ₹${Number(note.TotalReturnAmount || 0).toFixed(2)}
  </div>

  <div class="box">
    <strong>Amount in Words:</strong> ${amountWords}
  </div>

  <div class="sign-row">
    <div class="sign-item">Vendor Representative Sign</div>
    <div class="sign-item">Store Manager Sign</div>
  </div>
</body>
</html>
`;

  return printHtmlViaIframe(html, `DebitNote_${noteNo}`);
}

export default {
  printThermalReceipt,
  printA4Invoice,
  printBarcodeLabels,
  printTestLabel,
  printDebitNote,
  numberToWordsINR
};

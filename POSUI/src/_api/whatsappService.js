import apiClient from './apiClient';

export const whatsappService = {
  checkStatus: async () => {
    try {
      const data = await apiClient.get('/api/whatsapp/status');
      if (data) {
        return {
          isReady: Boolean(data.isReady),
          isConnected: Boolean(data.isConnected || data.phoneConnected),
          phoneConnected: Boolean(data.phoneConnected || data.isConnected),
          pairedNumber: data.phone || data.pairedNumber || null,
          batteryPercent: data.battery ? parseInt(data.battery, 10) : 98,
          qrDataUrl: data.qrDataUrl || null,
          lastMessageSent: data.lastMessageSent || null
        };
      }
    } catch (e) {
      console.warn('WhatsApp status check failed:', e.message);
    }

    return {
      isReady: false,
      isConnected: false,
      phoneConnected: false,
      pairedNumber: null,
      batteryPercent: 0,
      qrDataUrl: null
    };
  },

  getQrCode: async () => {
    try {
      const data = await apiClient.get('/api/whatsapp/qr');
      if (data && data.qrDataUrl) return data.qrDataUrl;
    } catch (e) {
      console.warn('WhatsApp getQrCode failed:', e.message);
    }
    return null;
  },

  requestPairingCode: async (phoneNumber) => {
    return await apiClient.post('/api/whatsapp/request-code', { phoneNumber });
  },

  refreshQr: async () => {
    return await apiClient.post('/api/whatsapp/refresh-qr');
  },

  resetSession: async () => {
    return await apiClient.post('/api/whatsapp/reset');
  },

  sendTestMessage: async (to, message) => {
    const formattedPhone = (to || '9876543210').replace(/[^0-9]/g, '');
    const payload = {
      to: `+91${formattedPhone.slice(-10)}`,
      message: message || 'DailyMart POS: Test connection successful! WhatsApp gateway is paired & functional.'
    };
    return await apiClient.post('/api/whatsapp/send', payload);
  },

  sendInvoiceReceipt: async (invoice) => {
    if (!invoice) {
      return { success: false, reason: 'No invoice data provided' };
    }

    const rawMobile = invoice.mobileNumber || invoice.MobileNumber || '';
    const cleanMobile = rawMobile.replace(/[^0-9]/g, '');
    if (!cleanMobile || cleanMobile.length < 10) {
      return { success: false, reason: 'No valid 10-digit mobile number provided' };
    }

    const items = Array.isArray(invoice.items) ? invoice.items : (Array.isArray(invoice.Items) ? invoice.Items : []);
    const itemsList = items.map((item, idx) => {
      const name = item.productName || item.ProductName || item.name || item.Name || 'Item';
      const qty = item.quantity ?? item.Quantity ?? 1;
      const rate = Number(item.rate ?? item.Rate ?? item.cost ?? item.Cost ?? 0);
      const total = Number(item.total ?? item.Total ?? (rate * qty));
      return `${idx + 1}. ${name} x ${qty} = ₹${total.toFixed(2)}`;
    }).join('\n');

    const storeName = invoice.storeName || invoice.StoreName || 'DailyMart Express';
    const storeAddress = invoice.storeAddress || invoice.StoreAddress || 'Plot 12, MG Road, Mumbai';
    const storeGst = invoice.storeGst || invoice.StoreGst || '27AABCU9603R1ZM';
    const storeFssai = invoice.storeFssai || invoice.StoreFssai || '11522001000123';
    const docNumber = invoice.documentNumber || invoice.DocumentNumber || 'INV-000000';
    const customerName = invoice.customerName || invoice.CustomerName || 'Customer';
    const invDate = invoice.date || invoice.Date ? new Date(invoice.date || invoice.Date).toLocaleString('en-IN') : new Date().toLocaleString('en-IN');
    const paymentMode = invoice.modeOfPayment !== undefined ? invoice.modeOfPayment : (invoice.ModeOfPayment !== undefined ? invoice.ModeOfPayment : 0);
    const subtotal = Number(invoice.subtotal ?? invoice.Subtotal ?? 0);
    const cgst = Number(invoice.cgst ?? invoice.Cgst ?? 0);
    const sgst = Number(invoice.sgst ?? invoice.Sgst ?? 0);
    const igst = Number(invoice.igst ?? invoice.Igst ?? 0);
    const roundOff = Number(invoice.roundOff ?? invoice.RoundOff ?? 0);
    const amount = Number(invoice.amount ?? invoice.Amount ?? 0);
    const invoiceId = invoice.id || invoice.Id;

    const formattedMessage = 
`*${storeName}*
${storeAddress}
GSTIN: ${storeGst} | FSSAI: ${storeFssai}
--------------------------------
*INVOICE: ${docNumber}*
Date: ${invDate}
Customer: ${customerName} (+91${cleanMobile.slice(-10)})
Payment Mode: ${paymentMode === 0 ? 'Cash' : 'UPI'} (Paid)
--------------------------------
${itemsList}
--------------------------------
Subtotal: ₹${subtotal.toFixed(2)}
CGST: ₹${cgst.toFixed(2)}
SGST: ₹${sgst.toFixed(2)}
${igst > 0 ? `IGST: ₹${igst.toFixed(2)}\n` : ''}${roundOff !== 0 ? `Round-off: ₹${roundOff.toFixed(2)}\n` : ''}*GRAND TOTAL: ₹${amount.toFixed(2)}*
--------------------------------
Thank you for shopping with us!
Visit again: https://dailymart.in`;

    try {
      const res = await apiClient.post('/api/whatsapp/send', {
        to: `+91${cleanMobile.slice(-10)}`,
        message: formattedMessage,
        invoiceId: invoiceId
      });
      const isOk = res && (res.status === 'success' || res.status === 'queued' || res.success === true);
      return {
        success: isOk,
        status: res?.status || (isOk ? 'success' : 'error'),
        message: res?.message || 'Digital tax invoice receipt sent successfully via OpenWA Gateway',
        ...res
      };
    } catch (err) {
      return {
        success: false,
        status: 'error',
        error: err.message || 'WhatsApp gateway unreachable on port 2785',
        reason: err.message || 'WhatsApp gateway unreachable on port 2785'
      };
    }
  },

  getOutboxMessages: async () => {
    const data = await apiClient.get('/api/whatsapp/outbox');
    return Array.isArray(data) ? data : [];
  },

  retryOutboxMessage: async (id) => {
    return await apiClient.post(`/api/whatsapp/outbox/${id}/retry`);
  }
};

export default whatsappService;

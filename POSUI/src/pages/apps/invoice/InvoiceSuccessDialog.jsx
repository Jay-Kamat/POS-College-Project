import React, { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  Button,
  Divider,
  Paper,
  Chip,
  CircularProgress,
  Alert
} from '@mui/material';
import {
  CheckCircle as CheckIcon,
  WhatsApp as WhatsAppIcon,
  Print as PrintIcon,
  Description as A4Icon,
  AddShoppingCart as NewBillIcon
} from '@mui/icons-material';
import whatsappService from '../../../_api/whatsappService';
import { printThermalReceipt, printA4Invoice } from '../../../utils/printService';
import { formatQtyWithUnit } from '../../../utils/uomHelper';

export default function InvoiceSuccessDialog({ open, invoice, onClose }) {
  const [isSendingWa, setIsSendingWa] = useState(false);
  const [waStatus, setWaStatus] = useState(null); // 'success' | 'error' | null
  const [waError, setWaError] = useState('');

  if (!invoice) return null;

  // Normalize properties supporting both camelCase and PascalCase
  const docNum = invoice.documentNumber || invoice.DocumentNumber || 'INV-000000';
  const storeName = invoice.storeName || invoice.StoreName || 'DailyMart Express';
  const storeAddress = invoice.storeAddress || invoice.StoreAddress || 'Plot 12, Commercial Hub, MG Road, Mumbai';
  const storeGst = invoice.storeGst || invoice.StoreGst || '27AABCU9603R1ZM';
  const storeFssai = invoice.storeFssai || invoice.StoreFssai || '11522001000123';
  const customerName = invoice.customerName || invoice.CustomerName || 'Walk-in Customer';
  const mobileNumber = invoice.mobileNumber || invoice.MobileNumber || '';
  const modeOfPayment = invoice.modeOfPayment !== undefined ? invoice.modeOfPayment : (invoice.ModeOfPayment !== undefined ? invoice.ModeOfPayment : 0);
  const items = Array.isArray(invoice.items) ? invoice.items : (Array.isArray(invoice.Items) ? invoice.Items : []);
  
  const subtotal = Number(invoice.subtotal ?? invoice.Subtotal ?? 0);
  const cgst = Number(invoice.cgst ?? invoice.Cgst ?? 0);
  const sgst = Number(invoice.sgst ?? invoice.Sgst ?? 0);
  const igst = Number(invoice.igst ?? invoice.Igst ?? 0);
  const roundOff = Number(invoice.roundOff ?? invoice.RoundOff ?? 0);
  const amount = Number(invoice.amount ?? invoice.Amount ?? 0);

  const handleShareWhatsApp = async () => {
    setIsSendingWa(true);
    setWaStatus(null);
    setWaError('');

    try {
      const res = await whatsappService.sendInvoiceReceipt(invoice);
      setIsSendingWa(false);
      const isOk = res && (res.success === true || res.status === 'success' || res.status === 'queued');
      if (isOk) {
        setWaStatus('success');
      } else {
        setWaStatus('error');
        setWaError(res?.error || res?.reason || res?.message || 'WhatsApp delivery failed');
      }
    } catch (err) {
      setIsSendingWa(false);
      setWaStatus('error');
      setWaError(err.message || 'WhatsApp delivery failed');
    }
  };

  const handlePrintThermal = () => {
    printThermalReceipt(invoice);
  };

  const handlePrintA4 = () => {
    printA4Invoice(invoice);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ textAlign: 'center', pt: 3 }}>
        <CheckIcon sx={{ fontSize: 64, color: '#2F9E44', mb: 1 }} />
        <Typography variant="h3" sx={{ fontWeight: 700, color: '#1F2937' }}>
          Payment Successful!
        </Typography>
        <Typography variant="body2" sx={{ color: '#6B7280' }}>
          Invoice <strong>{docNum}</strong> has been generated and saved.
        </Typography>
      </DialogTitle>

      <DialogContent sx={{ px: 4, pb: 1 }}>
        {/* Receipt Preview Card */}
        <Paper
          sx={{
            p: 2.5,
            bgcolor: '#F8FAFC',
            border: '1px dashed #CBD5E1',
            borderRadius: 2,
            fontFamily: 'monospace'
          }}
        >
          <Box sx={{ textAlign: 'center', mb: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {storeName}
            </Typography>
            <Typography variant="caption" sx={{ color: '#4B5563', display: 'block' }}>
              {storeAddress}
            </Typography>
            <Typography variant="caption" sx={{ color: '#6B7280' }}>
              GSTIN: {storeGst} | FSSAI: {storeFssai}
            </Typography>
          </Box>
          <Divider sx={{ my: 1 }} />

          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, mb: 0.5 }}>
            <span>Invoice No: <strong>{docNum}</strong></span>
            <span>Mode: <strong>{modeOfPayment === 0 ? 'Cash' : 'UPI'}</strong></span>
          </Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, mb: 1 }}>
            <span>Customer: {customerName}</span>
            <span>Ph: {mobileNumber || 'N/A'}</span>
          </Box>
          <Divider sx={{ my: 1 }} />

          {/* Items */}
          <Box sx={{ mb: 1 }}>
            {items.map((item, idx) => {
              const itemName = item.productName || item.ProductName || item.name || item.Name || 'Item';
              const itemQty = Number(item.quantity ?? item.Quantity ?? 1);
              const itemUnit = item.unit || item.Unit || 'PCS';
              const itemRate = Number(item.rate ?? item.Rate ?? item.cost ?? item.Cost ?? 0);
              const itemTotal = Number(item.total ?? item.Total ?? (itemRate * itemQty));
              return (
                <Box key={idx} sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, py: 0.3 }}>
                  <span>{itemName} x {formatQtyWithUnit(itemQty, itemUnit)}</span>
                  <span>₹{itemTotal.toFixed(2)}</span>
                </Box>
              );
            })}
          </Box>
          <Divider sx={{ my: 1 }} />

          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>Subtotal:</span>
            <span>₹{subtotal.toFixed(2)}</span>
          </Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>CGST:</span>
            <span>₹{cgst.toFixed(2)}</span>
          </Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>SGST:</span>
            <span>₹{sgst.toFixed(2)}</span>
          </Box>
          {igst > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>IGST:</span>
              <span>₹{igst.toFixed(2)}</span>
            </Box>
          )}
          {roundOff !== 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>Round-off:</span>
              <span>₹{roundOff.toFixed(2)}</span>
            </Box>
          )}
          <Divider sx={{ my: 1 }} />

          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 16, fontWeight: 700, color: '#1F2937' }}>
            <span>GRAND TOTAL:</span>
            <span>₹{amount.toFixed(2)}</span>
          </Box>
        </Paper>

        {/* WhatsApp Delivery Feedback */}
        {waStatus === 'success' && (
          <Alert severity="success" sx={{ mt: 2 }}>
            WhatsApp receipt sent successfully to +91{mobileNumber}!
          </Alert>
        )}
        {waStatus === 'error' && (
          <Alert severity="warning" sx={{ mt: 2 }} action={
            <Button color="inherit" size="small" onClick={handleShareWhatsApp}>
              Retry
            </Button>
          }>
            {waError}
          </Alert>
        )}
      </DialogContent>

      <DialogActions sx={{ p: 3, pt: 1, justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            color="primary"
            startIcon={<PrintIcon />}
            onClick={handlePrintThermal}
            sx={{ fontWeight: 600, bgcolor: '#3B5BDB', '&:hover': { bgcolor: '#2B44B8' } }}
          >
            Print Thermal (80mm)
          </Button>
          <Button
            variant="outlined"
            startIcon={<A4Icon />}
            onClick={handlePrintA4}
            sx={{ fontWeight: 600 }}
          >
            Print A4
          </Button>
          <Button
            variant="contained"
            color="success"
            startIcon={isSendingWa ? <CircularProgress size={16} color="inherit" /> : <WhatsAppIcon />}
            onClick={handleShareWhatsApp}
            disabled={isSendingWa || !mobileNumber}
            sx={{ bgcolor: '#25D366', '&:hover': { bgcolor: '#128C7E' } }}
          >
            Share WhatsApp
          </Button>
        </Box>

        <Button
          variant="contained"
          color="primary"
          startIcon={<NewBillIcon />}
          onClick={onClose}
          sx={{ fontWeight: 700, px: 3 }}
        >
          New Bill
        </Button>
      </DialogActions>
    </Dialog>
  );
}

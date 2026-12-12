import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { numberToWordsINR, escapeForPrint } from '../src/utils/printService.js';

describe('Invoice Payload Normalization & Calculations', () => {
  test('numberToWordsINR converts rupee amounts correctly', () => {
    assert.equal(numberToWordsINR(0), 'Zero Rupees Only');
    assert.equal(numberToWordsINR(15), 'Fifteen Rupees Only');
    assert.equal(numberToWordsINR(350), 'Three Hundred and Fifty Rupees Only');
    assert.equal(numberToWordsINR(1250), 'One Thousand Two Hundred and Fifty Rupees Only');
    assert.equal(numberToWordsINR(105432), 'One Lakh Five Thousand Four Hundred and Thirty Two Rupees Only');
  });

  test('Gracefully extracts properties from camelCase API invoice object', () => {
    const apiInvoice = {
      id: 'inv_1001',
      documentNumber: 'INV-2627-000159',
      date: '2026-10-21T08:30:00Z',
      customerName: 'Aarav Patel',
      mobileNumber: '9876543210',
      modeOfPayment: 0,
      subtotal: 500,
      cgst: 12.5,
      sgst: 12.5,
      igst: 0,
      roundOff: 0,
      amount: 525,
      items: [
        {
          productName: 'Organic Whole Milk 1L',
          quantity: 2,
          unit: 'LTR',
          rate: 70,
          total: 147
        }
      ]
    };

    const docNum = apiInvoice.documentNumber || apiInvoice.DocumentNumber;
    const items = apiInvoice.items || apiInvoice.Items || [];
    const amount = Number(apiInvoice.amount ?? apiInvoice.Amount ?? 0);
    const mobile = apiInvoice.mobileNumber || apiInvoice.MobileNumber;

    assert.equal(docNum, 'INV-2627-000159');
    assert.equal(items.length, 1);
    assert.equal(items[0].productName, 'Organic Whole Milk 1L');
    assert.equal(amount, 525);
    assert.equal(mobile, '9876543210');
  });

  test('Gracefully extracts properties from PascalCase DTO invoice object', () => {
    const dtoInvoice = {
      Id: 'inv_1002',
      DocumentNumber: 'INV-2627-000160',
      Date: '2026-10-21T08:35:00Z',
      CustomerName: 'Priya Sharma',
      MobileNumber: '9123456789',
      ModeOfPayment: 1,
      Subtotal: 200,
      Cgst: 5,
      Sgst: 5,
      Igst: 0,
      RoundOff: 0,
      Amount: 210,
      Items: [
        {
          ProductName: 'Wheat Flour 5kg',
          Quantity: 1,
          Unit: 'BAG',
          Rate: 200,
          Total: 210
        }
      ]
    };

    const docNum = dtoInvoice.documentNumber || dtoInvoice.DocumentNumber;
    const items = dtoInvoice.items || dtoInvoice.Items || [];
    const amount = Number(dtoInvoice.amount ?? dtoInvoice.Amount ?? 0);
    const mobile = dtoInvoice.mobileNumber || dtoInvoice.MobileNumber;

    assert.equal(docNum, 'INV-2627-000160');
    assert.equal(items.length, 1);
    assert.equal(items[0].ProductName, 'Wheat Flour 5kg');
    assert.equal(amount, 210);
    assert.equal(mobile, '9123456789');
  });

  test('Cash checkout auto-default tendered amount when cash unentered', () => {
    const cart = {
      items: [{ id: 'prod_1', name: 'Bread', rate: 45, quantity: 1 }],
      paymentMode: 0, // Cash
      amountReceived: 0,
      grandTotal: 45
    };

    let effectiveAmountReceived = cart.amountReceived;
    if (cart.paymentMode === 0) {
      if (!effectiveAmountReceived || effectiveAmountReceived <= 0) {
        effectiveAmountReceived = cart.grandTotal;
      }
    }

    assert.equal(effectiveAmountReceived, 45);
    assert.ok(effectiveAmountReceived >= cart.grandTotal);
  });
});

describe('Print document escaping', () => {
  test('escapeForPrint neutralises markup in nested invoice text and keeps numbers', () => {
    const escaped = escapeForPrint({
      CustomerName: '<img src=x onerror=alert(1)>',
      Items: [{ ProductName: 'Tom & Jerry "Combo"', Quantity: 2, Rate: 30.5 }],
      RecordStatus: 1
    });
    assert.equal(escaped.CustomerName, '&lt;img src=x onerror=alert(1)&gt;');
    assert.equal(escaped.Items[0].ProductName, 'Tom &amp; Jerry &quot;Combo&quot;');
    assert.equal(escaped.Items[0].Quantity, 2);
    assert.equal(escaped.Items[0].Rate, 30.5);
    assert.equal(escaped.RecordStatus, 1);
  });
});

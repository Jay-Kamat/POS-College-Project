import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import {
  formatLabelCode,
  parseLabelCode,
  isValidLabelCode,
  parseLabelDimensions,
  LABEL_SIZES,
  DEFAULT_LABEL_SIZE
} from '../src/utils/labelHelper.js';

describe('Label Helper & Parser Tests', () => {
  test('formatLabelCode creates canonical code with 3-digit serial padding', () => {
    const code1 = formatLabelCode('200100008401', 'B0007', 1);
    assert.equal(code1, '200100008401-B0007-001');

    const code2 = formatLabelCode('200100008401', 'b0007', 45);
    assert.equal(code2, '200100008401-B0007-045');

    const code3 = formatLabelCode('prd_milk_01', 'b0002', 123);
    assert.equal(code3, 'PRD_MILK_01-B0002-123');

    const code4 = formatLabelCode('200100008401', 'B0001', 1050);
    assert.equal(code4, '200100008401-B0001-1050');
  });

  test('parseLabelCode accurately parses canonical label codes', () => {
    const res = parseLabelCode('200100008401-B0007-001');
    assert.equal(res.isValid, true);
    assert.equal(res.isLabelCode, true);
    assert.equal(res.productNumber, '200100008401');
    assert.equal(res.batchNo, 'B0007');
    assert.equal(res.serial, '001');
    assert.equal(res.cleanCode, '200100008401-B0007-001');
    assert.equal(res.barcode, '200100008401');
  });

  test('parseLabelCode normalizes whitespace and lowercase characters', () => {
    const res = parseLabelCode('  200100008401-b0007-005 \n');
    assert.equal(res.isValid, true);
    assert.equal(res.isLabelCode, true);
    assert.equal(res.cleanCode, '200100008401-B0007-005');
    assert.equal(res.batchNo, 'B0007');
    assert.equal(res.serial, '005');
  });

  test('parseLabelCode extracts serial from legacy JSON QR payloads', () => {
    const legacyPayload = JSON.stringify({
      barcode: '200100008401',
      serial: '200100008401-B0007-003',
      name: 'Amul Taaza Milk 500ml',
      mrp: 35
    });

    const res = parseLabelCode(legacyPayload);
    assert.equal(res.isValid, true);
    assert.equal(res.isLabelCode, true);
    assert.equal(res.cleanCode, '200100008401-B0007-003');
    assert.equal(res.productNumber, '200100008401');
    assert.equal(res.batchNo, 'B0007');
    assert.equal(res.serial, '003');
  });

  test('parseLabelCode handles plain barcodes as non-serialized barcodes', () => {
    const res = parseLabelCode('8901030865412');
    assert.equal(res.isValid, true);
    assert.equal(res.isLabelCode, false);
    assert.equal(res.cleanCode, '8901030865412');
    assert.equal(res.barcode, '8901030865412');
  });

  test('parseLabelCode handles empty, null, and whitespace inputs safely', () => {
    assert.equal(parseLabelCode(null).isValid, false);
    assert.equal(parseLabelCode(undefined).isValid, false);
    assert.equal(parseLabelCode('   ').isValid, false);
  });

  test('isValidLabelCode accurately distinguishes serialized codes from plain barcodes', () => {
    assert.equal(isValidLabelCode('200100008401-B0007-001'), true);
    assert.equal(isValidLabelCode('prd_01-b1-1'), true);
    assert.equal(isValidLabelCode('1002-BAT-20261020-001'), true);
    assert.equal(isValidLabelCode('200100101001-BCH-INIT-200100101001-001'), true);
    assert.equal(isValidLabelCode('8901030865412'), false);
    assert.equal(isValidLabelCode('plain-text-without-serial'), false);
    assert.equal(isValidLabelCode('INVALID--001'), false);
    assert.equal(isValidLabelCode(''), false);
  });

  test('parseLabelDimensions parses predefined sizes and custom dimensions', () => {
    const s50x30 = parseLabelDimensions('50x30');
    assert.equal(s50x30.width, 50);
    assert.equal(s50x30.height, 30);

    const s50x25 = parseLabelDimensions('50x25');
    assert.equal(s50x25.width, 50);
    assert.equal(s50x25.height, 25);

    const s58x40 = parseLabelDimensions('58x40');
    assert.equal(s58x40.width, 58);
    assert.equal(s58x40.height, 40);

    const s80x50 = parseLabelDimensions('80x50');
    assert.equal(s80x50.width, 80);
    assert.equal(s80x50.height, 50);

    // Custom dimension
    const custom = parseLabelDimensions('60x35');
    assert.equal(custom.width, 60);
    assert.equal(custom.height, 35);

    // Invalid fallback
    const fallback = parseLabelDimensions('invalid');
    assert.equal(fallback.width, 50);
    assert.equal(fallback.height, 30);
  });
});

describe('QR Code Generation Tests', () => {
  test('Generates crisp QR Data URL with plain canonical label payload', async () => {
    const labelCode = '200100008401-B0007-001';
    const dataUrl = await QRCode.toDataURL(labelCode, {
      errorCorrectionLevel: 'M',
      margin: 0,
      width: 360
    });

    assert.ok(dataUrl.startsWith('data:image/png;base64,'));
    assert.ok(dataUrl.length > 500);
  });

  test('Generates QR for 20 sample serialized label units without error', async () => {
    const codes = [];
    for (let i = 1; i <= 20; i++) {
      codes.push(formatLabelCode('200100008401', 'B0007', i));
    }

    const results = await Promise.all(
      codes.map(c => QRCode.toDataURL(c, { errorCorrectionLevel: 'M', margin: 0, width: 360 }))
    );

    assert.equal(results.length, 20);
    results.forEach(url => {
      assert.ok(url.startsWith('data:image/png;base64,'));
    });
  });
});

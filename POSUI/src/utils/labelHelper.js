/**
 * Shared Serialized Label Helper
 *
 * DailyMart QR Label Specification:
 *  - Pattern: <ProductNumber>-<BatchNo>-<Serial:D3> (e.g. 200100008401-B0007-001)
 *  - Max length: ~40 characters
 *  - Payload: ONLY this plain code string (NEVER encoded as JSON)
 */

export const LABEL_SIZES = {
  '50x25': { id: '50x25', name: '50mm × 25mm (Small Sticker)', width: 50, height: 25, qrSize: 17, fontSize: 7.5 },
  '50x30': { id: '50x30', name: '50mm × 30mm (Standard Retail)', width: 50, height: 30, qrSize: 22, fontSize: 8.5 },
  '58x40': { id: '58x40', name: '58mm × 40mm (Medium Barcode)', width: 58, height: 40, qrSize: 28, fontSize: 9.5 },
  '80x50': { id: '80x50', name: '80mm × 50mm (Large / Shelf)', width: 80, height: 50, qrSize: 36, fontSize: 11.0 }
};

export const DEFAULT_LABEL_SIZE = '50x30';

/**
 * Parses dimensions from a size key like '50x30' or an object { width, height }
 */
export function parseLabelDimensions(sizeInput) {
  if (typeof sizeInput === 'object' && sizeInput !== null) {
    const width = parseFloat(sizeInput.width) || 50;
    const height = parseFloat(sizeInput.height) || 30;
    return { width, height, id: `${width}x${height}`, name: `${width}mm × ${height}mm` };
  }

  const key = String(sizeInput || DEFAULT_LABEL_SIZE).toLowerCase().trim();
  if (LABEL_SIZES[key]) {
    return LABEL_SIZES[key];
  }

  // Parse custom format like '45x25'
  const match = key.match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/);
  if (match) {
    const width = parseFloat(match[1]);
    const height = parseFloat(match[2]);
    return {
      id: `${width}x${height}`,
      name: `${width}mm × ${height}mm`,
      width,
      height,
      qrSize: Math.max(16, Math.min(width * 0.45, height * 0.75)),
      fontSize: Math.max(7, Math.min(width * 0.16, 12))
    };
  }

  return LABEL_SIZES[DEFAULT_LABEL_SIZE];
}

/**
 * Formats product number, batch number, and serial number into canonical label code
 * @example formatLabelCode('200100008401', 'B0007', 1) => '200100008401-B0007-001'
 */
export function formatLabelCode(productNumber, batchNo, serial) {
  const pNum = String(productNumber || '').trim().toUpperCase();
  const bNo = String(batchNo || 'B0001').trim().toUpperCase();
  const sNum = parseInt(serial, 10);
  const padLen = isNaN(sNum) || sNum < 1000 ? 3 : String(sNum).length;
  const sStr = isNaN(sNum) ? String(serial || '001') : String(sNum).padStart(padLen, '0');

  return `${pNum}-${bNo}-${sStr}`;
}

/**
 * Strictly parses any scanned input code (from hardware scanner wedge, camera QR, or keyboard).
 * Recognizes canonical format: <ProductNumber>-<BatchNo>-<Serial>
 * Also handles legacy JSON payloads, plain barcodes, and whitespace/case variations.
 */
export function parseLabelCode(rawInput) {
  if (rawInput === undefined || rawInput === null) {
    return {
      isValid: false,
      isLabelCode: false,
      rawCode: '',
      cleanCode: '',
      barcode: ''
    };
  }

  let codeStr = String(rawInput).trim();
  if (!codeStr) {
    return {
      isValid: false,
      isLabelCode: false,
      rawCode: '',
      cleanCode: '',
      barcode: ''
    };
  }

  // Handle legacy QR JSON payload: {"serial":"...", "barcode":"..."}
  if (codeStr.startsWith('{') && codeStr.endsWith('}')) {
    try {
      const parsed = JSON.parse(codeStr);
      if (parsed.serial) {
        codeStr = String(parsed.serial).trim();
      } else if (parsed.barcode) {
        codeStr = String(parsed.barcode).trim();
      }
    } catch {
      // Ignore JSON parse errors, proceed with raw string
    }
  }

  // Canonical label regex: <ProductNumber>-<BatchNo>-<Serial>
  // Product numbers can be numeric (200100008401) or alphanumeric (PRD001, prd_milk_01)
  // Batch numbers typically B0001, B0007, BCH-INIT-200100101001, BAT-20261020-0101-1
  // Serial is the trailing numeric segment after the final '-'
  const labelRegex = /^([A-Za-z0-9_]+)-([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)-(\d+)$/;
  const match = codeStr.match(labelRegex);

  if (match) {
    return {
      isValid: true,
      isLabelCode: true,
      productNumber: match[1].toUpperCase(),
      batchNo: match[2].toUpperCase(),
      serial: match[3],
      rawCode: rawInput,
      cleanCode: `${match[1].toUpperCase()}-${match[2].toUpperCase()}-${match[3]}`,
      barcode: match[1].toUpperCase()
    };
  }

  // Fallback: Plain barcode or SKU code
  return {
    isValid: true,
    isLabelCode: false,
    rawCode: rawInput,
    cleanCode: codeStr,
    barcode: codeStr
  };
}

/**
 * Checks if code matches canonical serialized label pattern
 */
export function isValidLabelCode(code) {
  const parsed = parseLabelCode(code);
  return parsed.isValid && parsed.isLabelCode;
}

/**
 * Original zero-friction judge demo assets:
 * 1. Original offline-synthesized 16kHz PCM WAV voice expense clip (/demo/sample-voice-expense.wav)
 * 2. Synthetic Indian GST thermal receipt PNG rendered dynamically for the active IST month
 *
 * Both assets are submitted through the real Sarvam pipelines (Saaras v4 / Document AI) — never mocked.
 */

import { ApiClientError } from "./api.ts";

export const SAMPLE_VOICE_URL = "/demo/sample-voice-expense.wav";
export const SAMPLE_VOICE_FILENAME = "sample-voice-expense.wav";

export async function fetchSampleVoiceClip(): Promise<{ blob: Blob; filename: string }> {
  let res: Response;
  try {
    res = await fetch(SAMPLE_VOICE_URL, { cache: "no-cache" });
  } catch {
    throw new ApiClientError({
      code: "DEMO_ASSET_UNAVAILABLE",
      message: "Sample voice file could not be loaded.",
      status: 404,
      retryable: false,
    });
  }

  if (!res.ok) {
    throw new ApiClientError({
      code: "DEMO_ASSET_UNAVAILABLE",
      message: "Sample voice asset is missing.",
      status: res.status,
      retryable: false,
    });
  }

  const buf = await res.arrayBuffer();
  const header = new Uint8Array(buf.slice(0, 12));
  const isRiffWave =
    buf.byteLength >= 64 &&
    header[0] === 0x52 && // R
    header[1] === 0x49 && // I
    header[2] === 0x46 && // F
    header[3] === 0x46 && // F
    header[8] === 0x57 && // W
    header[9] === 0x41 && // A
    header[10] === 0x56 && // V
    header[11] === 0x45; // E

  if (!isRiffWave) {
    throw new ApiClientError({
      code: "DEMO_ASSET_UNAVAILABLE",
      message: "Sample voice asset is not a valid WAV recording.",
      status: 422,
      retryable: false,
    });
  }

  return {
    blob: new Blob([buf], { type: "audio/wav" }),
    filename: SAMPLE_VOICE_FILENAME,
  };
}

export interface SyntheticReceiptItem {
  name: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

export const SYNTHETIC_RECEIPT_DATA = {
  merchant: "DAKSHIN SPICE KITCHEN",
  address: "12th Main Road, Indiranagar, Bengaluru 560038",
  gstin: "29DEMO0000A1Z5",
  billNo: "DSK-2026-0418",
  items: [
    { name: "Masala Dosa", qty: 2, unitPrice: 110, lineTotal: 220 },
    { name: "Filter Coffee", qty: 2, unitPrice: 60, lineTotal: 120 },
    { name: "Rava Idli Plate", qty: 1, unitPrice: 95, lineTotal: 95 },
    { name: "Ghee Pongal", qty: 1, unitPrice: 125, lineTotal: 125 },
  ] as SyntheticReceiptItem[],
  subtotal: 560,
  cgst: 14,
  sgst: 14,
  grandTotal: 588,
};

export interface SyntheticReceiptPreviewBreakdown {
  merchant: string;
  visibleItems: SyntheticReceiptItem[];
  remainingCount: number;
  remainingSum: number;
  taxTotal: number;
  subtotal: number;
  grandTotal: number;
}

/**
 * Derives the compact paper-receipt miniature lines strictly from SYNTHETIC_RECEIPT_DATA
 * so every displayed item, remaining-items subtotal, tax line, and grand total reconcile exactly.
 */
export function getSyntheticReceiptPreviewBreakdown(
  visibleLimit = 2
): SyntheticReceiptPreviewBreakdown {
  const visibleItems = SYNTHETIC_RECEIPT_DATA.items.slice(0, visibleLimit);
  const rest = SYNTHETIC_RECEIPT_DATA.items.slice(visibleLimit);
  const remainingSum = rest.reduce((acc, row) => acc + row.lineTotal, 0);
  const taxTotal = SYNTHETIC_RECEIPT_DATA.cgst + SYNTHETIC_RECEIPT_DATA.sgst;
  return {
    merchant: SYNTHETIC_RECEIPT_DATA.merchant,
    visibleItems,
    remainingCount: rest.length,
    remainingSum,
    taxTotal,
    subtotal: SYNTHETIC_RECEIPT_DATA.subtotal,
    grandTotal: SYNTHETIC_RECEIPT_DATA.grandTotal,
  };
}

/**
 * Generates a crisp, high-contrast synthetic Indian GST restaurant receipt PNG
 * stamped with the active calendar month's IST date so Document AI OCR extracts
 * real line items and updates the current month's dashboard cleanly.
 */
export async function generateSyntheticReceiptFile(isoDate: string): Promise<File> {
  const width = 900;
  const height = 1240;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new ApiClientError({
      code: "DEMO_ASSET_UNAVAILABLE",
      message: "Could not render sample receipt image.",
      status: 500,
      retryable: false,
    });
  }

  // Crisp warm thermal receipt paper background
  ctx.fillStyle = "#FAF8F3";
  ctx.fillRect(0, 0, width, height);

  // Outer receipt margin frame
  ctx.strokeStyle = "#D6D1C7";
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, width - 56, height - 56);

  const left = 72;
  const right = width - 72;
  const centerX = width / 2;
  let y = 104;

  const drawDashedRule = (atY: number) => {
    ctx.save();
    ctx.strokeStyle = "#55524C";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(left, atY);
    ctx.lineTo(right, atY);
    ctx.stroke();
    ctx.restore();
  };

  // Top Header — Fictional Merchant
  ctx.fillStyle = "#111111";
  ctx.textAlign = "center";
  ctx.font = "700 38px 'Segoe UI', Arial, sans-serif";
  ctx.fillText(SYNTHETIC_RECEIPT_DATA.merchant, centerX, y);

  y += 40;
  ctx.font = "400 22px 'Segoe UI', Arial, sans-serif";
  ctx.fillStyle = "#2E2C29";
  ctx.fillText(SYNTHETIC_RECEIPT_DATA.address, centerX, y);

  y += 34;
  ctx.font = "500 21px 'Courier New', Consolas, monospace";
  ctx.fillText(`GSTIN: ${SYNTHETIC_RECEIPT_DATA.gstin}`, centerX, y);

  y += 38;
  ctx.fillStyle = "#111111";
  ctx.font = "700 24px 'Segoe UI', Arial, sans-serif";
  ctx.fillText("TAX INVOICE", centerX, y);

  y += 32;
  drawDashedRule(y);
  y += 44;

  // Bill Metadata (Date anchored to active IST demo month)
  ctx.font = "500 23px 'Courier New', Consolas, monospace";
  ctx.textAlign = "left";
  ctx.fillStyle = "#111111";
  ctx.fillText(`Bill No : ${SYNTHETIC_RECEIPT_DATA.billNo}`, left, y);
  ctx.textAlign = "right";
  ctx.fillText(`Date : ${isoDate}`, right, y);

  y += 36;
  ctx.textAlign = "left";
  ctx.fillText("Table   : Dine-In #04", left, y);
  ctx.textAlign = "right";
  ctx.fillText("Payment : UPI PAID", right, y);

  y += 32;
  drawDashedRule(y);
  y += 44;

  // Table Header
  ctx.font = "700 23px 'Courier New', Consolas, monospace";
  ctx.textAlign = "left";
  ctx.fillText("ITEM", left, y);
  ctx.textAlign = "right";
  ctx.fillText("QTY", 520, y);
  ctx.fillText("RATE", 665, y);
  ctx.fillText("AMOUNT", right, y);

  y += 22;
  drawDashedRule(y);
  y += 48;

  // Line Items
  ctx.font = "500 25px 'Courier New', Consolas, monospace";
  for (const item of SYNTHETIC_RECEIPT_DATA.items) {
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    ctx.fillText(item.name, left, y);

    ctx.textAlign = "right";
    ctx.fillText(String(item.qty), 520, y);
    ctx.fillText(item.unitPrice.toFixed(2), 665, y);
    ctx.fillText(item.lineTotal.toFixed(2), right, y);
    y += 52;
  }

  y += 8;
  drawDashedRule(y);
  y += 50;

  // Subtotal & GST Taxes
  ctx.font = "500 25px 'Courier New', Consolas, monospace";
  const drawSummaryRow = (label: string, value: string, bold = false) => {
    ctx.font = bold
      ? "700 32px 'Courier New', Consolas, monospace"
      : "500 25px 'Courier New', Consolas, monospace";
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    ctx.fillText(label, left, y);
    ctx.textAlign = "right";
    ctx.fillText(value, right, y);
    y += bold ? 52 : 44;
  };

  drawSummaryRow("Subtotal", `Rs. ${SYNTHETIC_RECEIPT_DATA.subtotal.toFixed(2)}`);
  drawSummaryRow("CGST (2.5%)", `Rs. ${SYNTHETIC_RECEIPT_DATA.cgst.toFixed(2)}`);
  drawSummaryRow("SGST (2.5%)", `Rs. ${SYNTHETIC_RECEIPT_DATA.sgst.toFixed(2)}`);

  y += 4;
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(right, y);
  ctx.stroke();
  y += 54;

  drawSummaryRow("GRAND TOTAL", `Rs. ${SYNTHETIC_RECEIPT_DATA.grandTotal.toFixed(2)}`, true);

  y += 8;
  drawDashedRule(y);
  y += 52;

  // Footer with unambiguous non-disruptive demonstration label
  ctx.textAlign = "center";
  ctx.fillStyle = "#3A3733";
  ctx.font = "500 21px 'Segoe UI', Arial, sans-serif";
  ctx.fillText("Thank you for dining with us!", centerX, y);

  y += 40;
  ctx.fillStyle = "#6B655D";
  ctx.font = "400 18px 'Courier New', Consolas, monospace";
  ctx.fillText("DEMONSTRATION SAMPLE RECEIPT · SYNTHETIC DATA", centerX, y);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  if (!blob || blob.size < 100) {
    throw new ApiClientError({
      code: "DEMO_ASSET_UNAVAILABLE",
      message: "Could not encode sample receipt PNG.",
      status: 500,
      retryable: false,
    });
  }

  return new File([blob], "dakshin-spice-demo-receipt.png", { type: "image/png" });
}

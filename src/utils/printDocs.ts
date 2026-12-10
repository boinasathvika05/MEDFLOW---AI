/**
 * Print / Save-as-PDF views for prescriptions and invoices.
 * Pure HTML builders (every dynamic value is escaped) + a hidden-iframe printer
 * so it works without pop-ups. The browser's print dialog offers "Save as PDF".
 */
export interface PrintSeller {
  legalName: string;
  displayName: string;
  address: string;
  phone: string;
  email: string;
  gstin: string | null;
  footer: string | null;
  registrationNumber?: string | null;
}

export function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const inr = (cents: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(cents / 100);
const dt = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

const STYLE = `
  *{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:0;padding:32px;font-size:13px}
  h1{font-size:20px;margin:0} h2{font-size:15px;margin:18px 0 6px}
  .head{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #0f172a;padding-bottom:12px}
  .muted{color:#475569} table{width:100%;border-collapse:collapse;margin-top:8px}
  th,td{text-align:left;padding:7px 6px;border-bottom:1px solid #e2e8f0} th{font-size:11px;text-transform:uppercase;color:#475569}
  td.r,th.r{text-align:right} .tot td{border-bottom:0} .grand td{font-weight:700;font-size:15px;border-top:2px solid #0f172a}
  .box{border:1px solid #cbd5e1;border-radius:6px;padding:10px;margin-top:12px} .badge{display:inline-block;border:1px solid;border-radius:4px;padding:2px 8px;font-size:11px;font-weight:700}
  .foot{margin-top:28px;font-size:11px;color:#475569;border-top:1px solid #e2e8f0;padding-top:10px}
  @media print{body{padding:0}}
`;

function header(s: PrintSeller | null, title: string, meta: string): string {
  const name = s?.displayName || 'Hospital';
  return `<div class="head">
    <div><h1>${escapeHtml(name)}</h1>
      ${s?.legalName && s.legalName !== s.displayName ? `<div class="muted">${escapeHtml(s.legalName)}</div>` : ''}
      ${s?.address ? `<div class="muted">${escapeHtml(s.address)}</div>` : ''}
      <div class="muted">${[s?.phone, s?.email].filter(Boolean).map(escapeHtml).join(' · ')}</div>
      ${s?.gstin ? `<div><b>GSTIN:</b> ${escapeHtml(s.gstin)}</div>` : ''}
    </div>
    <div style="text-align:right"><h1>${escapeHtml(title)}</h1><div class="muted">${meta}</div></div></div>`;
}

export interface PrintInvoice {
  invoice_number: string;
  status: string;
  currency: string;
  subtotal_cents: number;
  tax_cents: number;
  discount_cents: number;
  total_cents: number;
  payment_method: string | null;
  paid_at: string | null;
  created_at: string;
  items?: Array<{ description: string; quantity: number; unit_price_cents: number; line_total_cents: number }>;
  seller_snapshot?: PrintSeller | null;
}

export function buildInvoiceHtml(inv: PrintInvoice, patientName: string, fallbackSeller: PrintSeller | null): string {
  const seller = inv.seller_snapshot ?? fallbackSeller;
  const c = inv.currency || 'INR';
  const rows = (inv.items ?? [])
    .map(
      (i, n) =>
        `<tr><td>${n + 1}</td><td>${escapeHtml(i.description)}</td><td class="r">${escapeHtml(i.quantity)}</td><td class="r">${escapeHtml(inr(i.unit_price_cents, c))}</td><td class="r">${escapeHtml(inr(i.line_total_cents, c))}</td></tr>`
    )
    .join('');
  const color = inv.status === 'PAID' ? '#15803d' : inv.status === 'VOID' ? '#64748b' : '#b45309';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(inv.invoice_number)}</title><style>${STYLE}</style></head><body>
    ${header(seller, 'INVOICE', `<b>${escapeHtml(inv.invoice_number)}</b><br>${escapeHtml(dt(inv.created_at))}`)}
    <div class="box"><b>Billed to:</b> ${escapeHtml(patientName)}
      <span class="badge" style="float:right;color:${color};border-color:${color}">${escapeHtml(inv.status)}</span></div>
    <table><thead><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <table style="width:55%;margin-left:auto" class="tot"><tbody>
      <tr><td>Subtotal</td><td class="r">${escapeHtml(inr(inv.subtotal_cents, c))}</td></tr>
      ${inv.tax_cents > 0 ? `<tr><td>Tax</td><td class="r">${escapeHtml(inr(inv.tax_cents, c))}</td></tr>` : ''}
      ${inv.discount_cents > 0 ? `<tr><td>Discount</td><td class="r">-${escapeHtml(inr(inv.discount_cents, c))}</td></tr>` : ''}
      <tr class="grand"><td>Total</td><td class="r">${escapeHtml(inr(inv.total_cents, c))}</td></tr></tbody></table>
    ${inv.paid_at ? `<p class="muted">Paid ${escapeHtml(dt(inv.paid_at))} by ${escapeHtml(inv.payment_method)}</p>` : ''}
    <div class="foot">${seller?.footer ? `${escapeHtml(seller.footer)}<br>` : ''}This is a computer-generated invoice.</div>
  </body></html>`;
}

export interface PrintRx {
  rx_code: string;
  status: string;
  diagnosis: string | null;
  advice: string | null;
  signer_name: string;
  signer_license: string;
  signed_at: string;
  signature_hash?: string;
  items?: Array<{ medicine_name: string; dosage: string; frequency: string; duration_days: number; instructions: string | null }>;
  seller?: PrintSeller | null;
}

export function buildPrescriptionHtml(rx: PrintRx, patientName: string, fallbackSeller: PrintSeller | null): string {
  const seller = rx.seller ?? fallbackSeller;
  const rows = (rx.items ?? [])
    .map(
      (i, n) =>
        `<tr><td>${n + 1}</td><td><b>${escapeHtml(i.medicine_name)}</b>${i.instructions ? `<div class="muted">${escapeHtml(i.instructions)}</div>` : ''}</td><td>${escapeHtml(i.dosage)}</td><td>${escapeHtml(i.frequency)}</td><td>${escapeHtml(i.duration_days)} days</td></tr>`
    )
    .join('');
  const fp = rx.signature_hash ? rx.signature_hash.slice(0, 16).toUpperCase() : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(rx.rx_code)}</title><style>${STYLE}</style></head><body>
    ${header(seller, 'PRESCRIPTION', `<b>${escapeHtml(rx.rx_code)}</b><br>${escapeHtml(dt(rx.signed_at))}`)}
    <div class="box"><b>Patient:</b> ${escapeHtml(patientName)}
      ${rx.status === 'VOID' ? '<span class="badge" style="float:right;color:#b91c1c;border-color:#b91c1c">VOID - DO NOT DISPENSE</span>' : ''}</div>
    ${rx.diagnosis ? `<h2>Diagnosis</h2><div>${escapeHtml(rx.diagnosis)}</div>` : ''}
    <h2>Rx</h2>
    <table><thead><tr><th>#</th><th>Medicine</th><th>Dosage</th><th>Frequency</th><th>Duration</th></tr></thead><tbody>${rows}</tbody></table>
    ${rx.advice ? `<h2>Advice</h2><div>${escapeHtml(rx.advice)}</div>` : ''}
    <div class="box" style="margin-top:28px"><b>Digitally signed</b> by Dr. ${escapeHtml(rx.signer_name)}<br>
      Licence no. ${escapeHtml(rx.signer_license)} · ${escapeHtml(dt(rx.signed_at))}
      ${fp ? `<br><span class="muted">Signature fingerprint: ${escapeHtml(fp)}</span>` : ''}</div>
    <div class="foot">Verify this prescription with the issuing hospital using code ${escapeHtml(rx.rx_code)}. ${seller?.footer ? escapeHtml(seller.footer) : ''}</div>
  </body></html>`;
}

export interface PrintReport {
  report_code: string; test_name: string; category: string; status: string; issued_at: string; issued_by_name: string;
  conclusion?: string | null; hospital_name?: string | null;
  results: Array<{ parameter: string; value: string | number; unit?: string | null; refLow?: number | null; refHigh?: number | null; flag?: string | null }>;
}

export function buildReportHtml(r: PrintReport, patientName: string, fallbackSeller: PrintSeller | null): string {
  const rows = r.results.map((o) => {
    const range = o.refLow != null || o.refHigh != null ? `${o.refLow ?? ''} - ${o.refHigh ?? ''}` : '';
    const bad = o.flag === 'LOW' || o.flag === 'HIGH';
    return `<tr><td>${escapeHtml(o.parameter)}</td><td${bad ? ' style="font-weight:700;color:#b91c1c"' : ''}>${escapeHtml(String(o.value))} ${escapeHtml(o.unit ?? '')} ${bad ? escapeHtml(o.flag ?? '') : ''}</td><td>${escapeHtml(range)}</td></tr>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(r.report_code)}</title><style>${STYLE}</style></head><body>
    ${header(fallbackSeller, 'DIAGNOSTIC REPORT', `<b>${escapeHtml(r.report_code)}</b><br>${escapeHtml(dt(r.issued_at))}`)}
    <div class="box"><b>Patient:</b> ${escapeHtml(patientName)}${r.hospital_name ? ` · ${escapeHtml(r.hospital_name)}` : ''}
      ${r.status === 'RETRACTED' ? '<span class="badge" style="float:right;color:#b91c1c;border-color:#b91c1c">RETRACTED</span>' : ''}</div>
    <h2>${escapeHtml(r.test_name)} <span class="muted">(${escapeHtml(r.category)})</span></h2>
    ${rows ? `<table><thead><tr><th>Parameter</th><th>Result</th><th>Reference range</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
    ${r.conclusion ? `<h2>Conclusion</h2><div>${escapeHtml(r.conclusion)}</div>` : ''}
    <div class="box" style="margin-top:28px">Reported by ${escapeHtml(r.issued_by_name)} · ${escapeHtml(dt(r.issued_at))}</div>
  </body></html>`;
}

/** Prints an HTML document via a hidden iframe (no pop-up needed). */
export function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = html;
  frame.onload = () => {
    const w = frame.contentWindow;
    if (w) {
      w.focus();
      w.print();
    }
    window.setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}

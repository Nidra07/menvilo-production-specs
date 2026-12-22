function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function money(paise) {
  return `₹${(Number(paise || 0) / 100).toFixed(2)}`;
}

export function receiptHtml(snapshot) {
  const r = snapshot.restaurant || {};
  const rows = [];
  for (const order of snapshot.orders || []) {
    for (const item of order.items || []) {
      rows.push(`<tr><td>${esc(item.name)}${item.notes ? `<br><small>${esc(item.notes)}</small>` : ''}</td><td style="text-align:center">${esc(item.qty)}</td><td style="text-align:right">${esc(money(item.line_total_paise))}</td></tr>`);
    }
  }
  const taxRows = snapshot.tax && snapshot.tax.tax_enabled
    ? `<tr><td colspan="2">${snapshot.tax.tax_mode === 'included' ? 'Tax (included)' : 'Tax'}</td><td style="text-align:right">${esc(money(snapshot.totals.tax_paise))}</td></tr>
       <tr><td colspan="2"><small>CGST ${(snapshot.tax.cgst_bps / 100).toFixed(2)}% · SGST ${(snapshot.tax.sgst_bps / 100).toFixed(2)}%${snapshot.tax.igst_bps ? ` · IGST ${(snapshot.tax.igst_bps / 100).toFixed(2)}%` : ''}</small></td><td></td></tr>`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Receipt ${esc(snapshot.bill_number)} — ${esc(r.name)}</title>
<style>
  body{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin:0;background:#f6f6f4;color:#111}
  .receipt{max-width:380px;margin:16px auto;background:#fff;padding:20px;border:1px solid #ddd;border-radius:8px}
  h1{font-size:18px;margin:0 0 4px;text-align:center} .muted{color:#555;font-size:12px;text-align:center;margin:0}
  table{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px} td{padding:3px 2px;vertical-align:top}
  .totals td{font-weight:bold;border-top:1px solid #111;padding-top:6px}
  .row{display:flex;justify-content:space-between;font-size:13px;margin:2px 0}
  .foot{margin-top:14px;font-size:12px;text-align:center;color:#444;white-space:pre-line}
  @media print{body{background:#fff}.receipt{border:0;margin:0;max-width:none;border-radius:0;padding:0}}
</style></head><body>
<div class="receipt">
  <h1>${esc(r.name)}</h1>
  ${r.address ? `<p class="muted">${esc(r.address)}</p>` : ''}
  ${r.phone ? `<p class="muted">${esc(r.phone)}</p>` : ''}
  ${r.gstin ? `<p class="muted">GSTIN: ${esc(r.gstin)}${r.fssai ? ` · FSSAI: ${esc(r.fssai)}` : ''}</p>` : (r.fssai ? `<p class="muted">FSSAI: ${esc(r.fssai)}</p>` : '')}
  ${snapshot.receipt_header ? `<p class="muted">${esc(snapshot.receipt_header)}</p>` : ''}
  <hr>
  <div class="row"><span>Bill ${esc(snapshot.bill_number)}</span><span>${esc(new Date(snapshot.issued_at).toLocaleString('en-IN', { timeZone: r.timezone || 'Asia/Kolkata' }))}</span></div>
  <div class="row"><span>${snapshot.visit?.type === 'takeaway' ? 'Takeaway' : `Dine-in${snapshot.visit?.table_label ? ` · ${esc(snapshot.visit.table_label)}` : ''}`}</span><span>${snapshot.orders?.length || 0} order(s)</span></div>
  ${snapshot.customer_name ? `<div class="row"><span>Customer</span><span>${esc(snapshot.customer_name)}</span></div>` : ''}
  <table><thead><tr><th style="text-align:left">Item</th><th>Qty</th><th style="text-align:right">Amount</th></tr></thead><tbody>${rows.join('')}</tbody></table>
  <table>
    <tr><td>Subtotal</td><td style="text-align:right">${esc(money(snapshot.totals.subtotal_paise))}</td></tr>
    ${snapshot.totals.discount_paise ? `<tr><td>Discount${snapshot.discount_reason ? ` (${esc(snapshot.discount_reason)})` : ''}</td><td style="text-align:right">-${esc(money(snapshot.totals.discount_paise))}</td></tr>` : ''}
    ${taxRows}
    <tr class="totals"><td>Total</td><td style="text-align:right">${esc(money(snapshot.totals.total_paise))}</td></tr>
  </table>
  <div class="row" style="margin-top:8px"><span>Paid via ${esc(snapshot.payment?.method)}</span><span>${esc(money(snapshot.payment?.amount_paise ?? snapshot.totals.total_paise))}</span></div>
  ${snapshot.payment?.tendered_paise ? `<div class="row"><span>Cash tendered</span><span>${esc(money(snapshot.payment.tendered_paise))}</span></div><div class="row"><span>Change</span><span>${esc(money(snapshot.payment.change_paise))}</span></div>` : ''}
  ${snapshot.payment?.reference ? `<div class="row"><span>Reference</span><span>${esc(snapshot.payment.reference)}</span></div>` : ''}
  ${snapshot.loyalty?.points_redeemed ? `<div class="row"><span>Points redeemed (${esc(snapshot.loyalty.points_redeemed)})</span><span>-${esc(money(snapshot.loyalty.points_value_paise))}</span></div>` : ''}
  ${snapshot.loyalty?.points_earned ? `<div class="row"><span>Points earned</span><span>${esc(snapshot.loyalty.points_earned)}</span></div>` : ''}
  ${snapshot.receipt_footer ? `<div class="foot">${esc(snapshot.receipt_footer)}</div>` : ''}
  <div class="foot">${snapshot.reprint ? `Reprint #${esc(snapshot.reprint_count)} · ` : ''}Snapshot issued ${esc(snapshot.issued_at)}</div>
</div>
</body></html>`;
}

export function escapeHtml(v) {
  return esc(v);
}

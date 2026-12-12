import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { receivedOn } from '../payment.mjs';
import { renderQr } from '../providers.mjs';

const rupees = value => 'Rs. ' + (value / 100).toLocaleString('en-IN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const issued = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

export async function receiptPdf(bill, shop) {
  const number = String(bill.number).padStart(4, '0');
  const pdf = new PDFDocument({ size: [420, 595], margin: 32, info: { Title: 'Pankti | Bill #' + number } });
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    pdf.on('data', part => chunks.push(part));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const ink = '#263958', muted = '#515961';
  const width = 356;
  function paintPaper() {
    pdf.save().rect(0, 0, pdf.page.width, pdf.page.height).fill('#fffcf6').restore();
  }
  paintPaper();
  pdf.on('pageAdded', paintPaper);
  let y = 35;
  function space(height) {
    if (y + height > 550) { pdf.addPage(); y = 35; }
  }
  function rule() {
    pdf.moveTo(32, y).lineTo(388, y).lineWidth(0.5).strokeColor('#c9c3b5').stroke();
    y += 9;
  }
  async function label(text, size = 11, bold = false, color = ink) {
    if (!text) return;
    pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
    // Pango shapes local-script names and cooking notes using the host font fallback.
    if (/[^\u0020-\u00ff\n]/u.test(text)) {
      const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const { data, info } = await sharp({ text: { text: '<span foreground="' + color + '">' + escaped + '</span>',
        font: 'sans' + (bold ? ' bold ' : ' ') + size * 2, width: width * 2, rgba: true, wrap: 'word-char' } }).png().toBuffer({ resolveWithObject: true });
      space(info.height / 2 + 6);
      pdf.image(data, 32, y, { width: info.width / 2 });
      y += info.height / 2 + 6;
    } else {
      space(pdf.heightOfString(text, { width }) + 6);
      pdf.text(text, 32, y, { width });
      y = pdf.y + 5;
    }
  }
  function amount(title, value, bold = false) {
    space(21);
    pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 15 : 10).fillColor(ink);
    pdf.text(title, 32, y, { lineBreak: false });
    pdf.text(rupees(value), 220, y, { width: 168, align: 'right' });
    y += bold ? 25 : 18;
  }
  await label(shop.name || 'Sales receipt', 22, true);
  await label([shop.city, issued.format(new Date(bill.created))].filter(Boolean).join('  /  '), 10, false, muted);
  await label('Bill #' + number, 14, true);
  rule();
  for (const line of bill.lines) {
    space(50);
    await label([line.name, line.variant].filter(Boolean).join(' / '), 12, true);
    amount(line.quantity + ' x ' + rupees(line.price), Math.round(line.quantity * line.price));
    await label(line.note, 10, false, muted);
  }
  if (bill.orderNote) await label('Kitchen note: ' + bill.orderNote);
  space(90); rule();
  if (bill.gstBps) {
    amount('Subtotal', bill.subtotal);
    amount('GST (' + bill.gstBps / 100 + '%)', bill.gstAmount);
  }
  amount('Total', bill.total, true);
  await label(bill.paid ? 'Paid by ' + bill.method.toUpperCase() : 'Amount due: ' + rupees(bill.total - receivedOn(bill)), 11);
  if (!bill.paid && shop.qr) {
    space(145);
    pdf.image(await renderQr(shop.qr), 32, y, { width: 104 });
    y += 107;
    await label('Scan to pay by UPI' + (shop.payee ? '  /  ' + shop.payee : ''), 10);
  }
  pdf.end();
  return result;
}

import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { stockDisplayMeasure } from '../../shared/stock-display-measure.mjs';

export async function restockPdf(report, role) {
  const order = role === 'vendor';
  const title = order ? 'Purchase order' : 'Nightly stock review';
  const pdf = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Pankti | ' + title } });
  const parts = [];
  const result = new Promise((resolve, reject) => {
    pdf.on('data', (part) => parts.push(part));
    pdf.on('end', () => resolve(Buffer.concat(parts)));
    pdf.on('error', reject);
  });
  let y,
    page = 0;
  const ink = '#273b60',
    muted = '#525d69';
  function header() {
    page++;
    pdf.rect(0, 0, 596, 842).fill('#fcf8ee');
    pdf.rect(0, 0, 596, 95).fill(ink);
    pdf.fillColor('#faf3df').font('Times-Italic').fontSize(18).text('Pankti', 40, 20);
    pdf.font('Times-Roman').fontSize(30).text(title, 39, 47);
    pdf
      .font('Helvetica')
      .fontSize(10)
      .text(report.day + '   /   IST', 365, 57, { width: 190, align: 'right' });
    pdf
      .fillColor(muted)
      .fontSize(9)
      .text('Ref ' + report.token.slice(0, 8).toUpperCase() + '   /   ' + page, 40, 808);
    y = 115;
  }
  function space(h) {
    if (y + h > 784) {
      pdf.addPage();
      header();
    }
  }
  async function textLine(value, size = 12, bold = false) {
    pdf
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(size)
      .fillColor(ink);
    if (/[^\x20-\x7e]/u.test(value)) {
      const safe = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const { data, info } = await sharp({
        text: {
          text: '<span foreground="' + ink + '">' + safe + '</span>',
          font: 'sans ' + (bold ? 'bold ' : '') + size * 2,
          width: 1028,
          wrap: 'word-char',
          rgba: true,
        },
      })
        .png()
        .toBuffer({ resolveWithObject: true });
      space(info.height / 2 + 7);
      pdf.image(data, 40, y, { width: info.width / 2 });
      y += info.height / 2 + 7;
    } else {
      const height = pdf.heightOfString(value, { width: 514 });
      space(height + 7);
      pdf
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(size)
        .fillColor(ink)
        .text(value, 40, y, { width: 514 });
      y += height + 7;
    }
  }
  header();
  await textLine(report.shop, 18, true);
  await textLine((order ? 'Order for ' : 'Proposed supplier: ') + report.vendor.name);
  if (!order) await textLine('Supplier WhatsApp: ' + report.vendor.phone);
  y += 7;
  await textLine(
    order ? 'Please supply these quantities.' : 'Out of stock at the evening check',
    14,
    true,
  );
  for (const line of report.lines) {
    const measure = stockDisplayMeasure(line.qty || 0, line.unit);
    space(57);
    pdf.moveTo(40, y).lineTo(554, y).lineWidth(0.6).strokeColor('#c8c1b2').stroke();
    y += 8;
    await textLine(
      line.name +
        '  /  ' +
        (line.qty
          ? Number(measure.quantity.toFixed(6)).toLocaleString('en-IN', { maximumFractionDigits: 6 }) +
            ' ' +
            measure.unit
          : 'Set refill target'),
      12,
      true,
    );
    if (!order) await textLine(line.basis, 10);
  }
  if (!order) {
    if (!report.lines.length) await textLine('No recorded ingredient is at zero.');
    for (const [label, names] of [
      ['Dishes affected by empty ingredients', report.affected],
      ['Marked sold out today', report.soldOut],
    ]) {
      if (!names.length) continue;
      y += 8;
      await textLine(label, 13, true);
      for (const name of names) await textLine(name, 11);
    }
    y += 8;
    await textLine(
      report.orderable
        ? 'Approve in WhatsApp to send this list to the supplier.'
        : 'No purchase order can be placed from this review. Check refill targets in Inventory.',
      10,
    );
  }
  pdf.end();
  return result;
}

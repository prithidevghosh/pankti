import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { stockDisplayMeasure } from '../../shared/stock-display-measure.mjs';

const ink = '#203752',
  muted = '#526171',
  rule = '#c9cfd3',
  wash = '#eef2f4';
const left = 40,
  right = 555,
  width = right - left,
  bottom = 777;
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});
const quantityFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function restockReference(report, role) {
  const suffix = report.day.replaceAll('-', '') + '-' + report.token.slice(0, 8).toUpperCase();
  return (role === 'vendor' ? 'PO-' : 'SR-') + suffix;
}

export async function restockPdf(report, role) {
  const order = role === 'vendor';
  const title = order ? 'Purchase order' : 'Stock requisition';
  const ref = restockReference(report, role);
  const reportDate = new Date(report.day + 'T12:00:00+05:30');
  const date = dateFormat.format(order && report.decidedAt ? new Date(report.decidedAt) : reportDate);
  const pdf = new PDFDocument({
    size: 'A4',
    margin: 0,
    info: { Title: title + ' | ' + ref, Author: 'Pankti' },
  });
  const parts = [];
  const result = new Promise((resolve, reject) => {
    pdf.on('data', (part) => parts.push(part));
    pdf.once('end', () => resolve(Buffer.concat(parts)));
    pdf.once('error', reject);
  });
  let y,
    page = 0;
  function type(
    value,
    x,
    top,
    span,
    { size = 10, font = 'Helvetica', color = ink, align = 'left' } = {},
  ) {
    pdf
      .font(font)
      .fontSize(size)
      .fillColor(color)
      .text(String(value), x, top, { width: span, align, lineGap: 2 });
  }
  function line(x1, x2, top, color = rule, weight = 0.65) {
    pdf.moveTo(x1, top).lineTo(x2, top).strokeColor(color).lineWidth(weight).stroke();
  }
  // Measure each cell before laying out its row. Pango shapes Indian scripts using the system fonts.
  async function cell(value, span, { bold = false, size = 10, color = ink, align = 'left' } = {}) {
    const text = String(value ?? '');
    const font = bold ? 'Helvetica-Bold' : 'Helvetica';
    if (/[^\u0020-\u00ff]/u.test(text)) {
      const scale = 3;
      const { data, info } = await sharp({
        text: {
          text: '<span foreground="' + color + '">' + escape(text) + '</span>',
          font: 'sans ' + (bold ? 'bold ' : '') + size * scale,
          width: Math.floor(span * scale),
          rgba: true,
          wrap: 'word-char',
        },
      })
        .png()
        .toBuffer({ resolveWithObject: true });
      const w = info.width / scale;
      return {
        height: info.height / scale,
        draw: (x, top) => pdf.image(data, x + (align === 'right' ? span - w : 0), top, { width: w }),
      };
    }
    const height = pdf.font(font).fontSize(size).heightOfString(text, { width: span, lineGap: 2 });
    return { height, draw: (x, top) => type(text, x, top, span, { size, font, color, align }) };
  }
  function frame() {
    if (page) pdf.addPage();
    page++;
    type('Pankti', left, 31, 120, { font: 'Times-Italic', size: 21 });
    type(report.sample ? 'SAMPLE DOCUMENT' : order ? 'SUPPLIER COPY' : 'OWNER COPY', 290, 39, 265, {
      size: 8,
      font: 'Helvetica-Bold',
      align: 'right',
      color: muted,
    });
    line(left, right, 62, ink, 1.25);
    line(left, right, 794);
    type(ref, left, 804, 250, { size: 8, color: muted });
    type('Page ' + page, 395, 804, 160, { size: 8, color: muted, align: 'right' });
    y = 80;
    if (page > 1) {
      type(title, left, y, 290, { font: 'Times-Bold', size: 18 });
      type(date, 330, y + 5, 225, { align: 'right', color: muted, size: 9 });
      y += 36;
    }
  }
  function room(height) {
    if (y + height <= bottom) return false;
    frame();
    return true;
  }
  async function note(value, { size = 10, bold = false, color = ink } = {}) {
    const row = await cell(value, width, { size, bold, color });
    room(row.height + 5);
    row.draw(left, y);
    y += row.height + 5;
  }
  frame();
  type(title, left, y, 300, { size: 30, font: 'Times-Bold' });
  type(ref, 332, y + 2, 223, { font: 'Helvetica-Bold', size: 11, align: 'right' });
  type((order && report.decidedAt ? 'Order date  ' : 'Review date  ') + date, 330, y + 19, 225, {
    size: 9,
    color: muted,
    align: 'right',
  });
  y += 52;
  const columns = [
    { x: left, label: 'BUYER', value: report.shop },
    { x: 306, label: order ? 'SUPPLIER' : 'PROPOSED SUPPLIER', value: report.vendor.name },
  ];
  const names = await Promise.all(columns.map((col) => cell(col.value, 238, { size: 13, bold: true })));
  for (const [i, col] of columns.entries()) {
    type(col.label, col.x, y, 238, { size: 8, color: muted, font: 'Helvetica-Bold' });
    names[i].draw(col.x, y + 15);
  }
  y += Math.max(...names.map((n) => n.height)) + 22;
  if (report.vendor.phone) {
    const contact = await cell(report.vendor.phone, 238, { size: 10, color: muted });
    contact.draw(columns[1].x, y);
    y += contact.height + 2;
  }
  y += 18;
  type(order ? 'Items to supply' : 'Ingredients to replenish', left, y, 335, {
    size: 15,
    font: 'Times-Bold',
  });
  type(report.lines.length + ' line item' + (report.lines.length === 1 ? '' : 's'), 400, y + 4, 155, {
    size: 9,
    color: muted,
    align: 'right',
  });
  y += 25;
  const fields = order
    ? [
        ['Line', 32],
        ['Item description', 250],
        ['Order qty', 84, 'right'],
        ['Unit', 62],
        ['Packed', 87, 'center'],
      ]
    : [
        ['Line', 32],
        ['Ingredient', 145],
        ['On hand', 53, 'right'],
        ['Refill', 52, 'right'],
        ['Unit', 42],
        ['Quantity basis', 191],
      ];
  function tableHead() {
    pdf.rect(left, y, width, 23).fill(ink);
    let x = left;
    for (const [label, w, align] of fields) {
      type(label, x + 6, y + 7, w - 12, { font: 'Helvetica-Bold', size: 8.5, color: 'white', align });
      x += w;
    }
    y += 23;
  }
  tableHead();
  for (const [i, item] of report.lines.entries()) {
    const measure = stockDisplayMeasure(item.qty || 0, item.unit);
    const qty = item.qty > 0 ? quantityFormat.format(measure.quantity) : 'TBD';
    const values = order
      ? [i + 1, item.name, qty, measure.unit, '']
      : [i + 1, item.name, '0', qty, measure.unit, item.basis];
    const cells = await Promise.all(
      values.map((v, j) =>
        cell(v, fields[j][1] - 12, {
          bold: j === 1 || j === (order ? 2 : 3),
          size: j === 0 || (!order && j === 5) ? 9 : 10,
          align: fields[j][2],
          color: j === 0 || (!order && j === 5) ? muted : ink,
        }),
      ),
    );
    const height = Math.max(29, Math.max(...cells.map((c) => c.height)) + 14);
    if (room(height)) tableHead();
    if (i % 2 === 1) pdf.rect(left, y, width, height).fill('#f5f7f7');
    let x = left;
    for (const [j, c] of cells.entries()) {
      if (order && j === 4)
        pdf
          .rect(x + fields[j][1] / 2 - 4.5, y + height / 2 - 4.5, 9, 9)
          .lineWidth(0.8)
          .strokeColor(muted)
          .stroke();
      else c.draw(x + 6, y + (height - c.height) / 2);
      x += fields[j][1];
    }
    y += height;
    line(left, right, y);
  }
  if (!report.lines.length) {
    y += 10;
    await note('No ingredients are proposed for purchase.');
  }
  y += 19;
  if (order) {
    room(146);
    type('Delivery instructions', left, y, 350, { font: 'Times-Bold', size: 15 });
    y += 23;
    await note('Supply the quantities above. Quote ' + ref + ' on the delivery note or invoice.');
    y += 18;
    line(left, right, y);
    y += 13;
    type('Receiving record', left, y, 280, { font: 'Helvetica-Bold', size: 10 });
    y += 28;
    for (const [x, w, label] of [
      [left, 190, 'Received by'],
      [250, 105, 'Date received'],
      [375, 180, 'Delivery note no.'],
    ]) {
      line(x, x + w, y, muted);
      type(label, x, y + 5, w, { size: 8, color: muted });
    }
  } else {
    for (const [label, items] of [
      ['Excluded from order: insufficient quantity evidence', report.unestimated || []],
      ['Dishes affected by shortages', report.affected],
      ['Marked sold out', report.soldOut],
    ]) {
      if (!items.length) continue;
      room(49);
      type(label, left, y, width, { font: 'Times-Bold', size: 14 });
      y += 21;
      for (const item of items) await note(item);
      y += 7;
    }
    const message = report.orderable
      ? 'Approve the requisition in WhatsApp to issue the supplier purchase order.'
      : 'No purchase order can be issued from this review.';
    const decision = await cell(message, width - 24, { size: 10 });
    const height = 36 + decision.height;
    room(height);
    pdf.rect(left, y, width, height).fill(wash);
    type('Owner action', left + 12, y + 9, width - 24, { font: 'Helvetica-Bold', size: 9 });
    decision.draw(left + 12, y + 25);
  }
  pdf.end();
  return result;
}

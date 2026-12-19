import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateTimeLome, formatXOF } from './format';

/**
 * Neutralize CSV/Excel formula injection (OWASP recommendation).
 */
function safeExcelCell(value: unknown): string {
  const raw = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replaceAll('"', '""')}"`;
}

export function exportToExcelCSV(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): void {
  const bom = '\uFEFF';
  const lines = [
    headers.map(safeExcelCell).join(';'),
    ...rows.map((r) => r.map(safeExcelCell).join(';')),
  ];
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportExpensesPDF(
  title: string,
  subtitle: string,
  rows: Array<{
    reference: string;
    expenseDate: string;
    label: string;
    categoryName: string;
    beneficiary: string | null;
    paymentMethod: string;
    amountXof: string | number;
    authorName: string;
  }>,
  totalAmountXof: number,
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFillColor(11, 11, 15);
  doc.rect(0, 0, 297, 26, 'F');
  doc.setTextColor(201, 162, 75);
  doc.setFontSize(16);
  doc.text('RESTAURANT ROUGE', 14, 12);
  doc.setTextColor(245, 245, 247);
  doc.setFontSize(10);
  doc.text(`${title} — ${subtitle}`, 14, 19);

  autoTable(doc, {
    startY: 32,
    head: [['Référence', 'Date', 'Dépense', 'Catégorie', 'Bénéficiaire', 'Paiement', 'Montant', 'Auteur']],
    body: rows.map((r) => [
      r.reference,
      r.expenseDate,
      r.label,
      r.categoryName,
      r.beneficiary ?? '—',
      r.paymentMethod,
      formatXOF(Number(r.amountXof)),
      r.authorName,
    ]),
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [200, 30, 43], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 248, 250] },
    foot: [['', '', '', '', '', 'TOTAL', formatXOF(totalAmountXof), '']],
    footStyles: { fillColor: [18, 18, 22], textColor: [226, 194, 117], fontStyle: 'bold' },
  });

  doc.save(`restaurant-rouge-depenses-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportOrderReceiptPDF(order: {
  orderNumber: string;
  orderType: string;
  tableLabel: string | null;
  customerName: string | null;
  paymentMethod: string | null;
  subtotalXof: string | number;
  discountXof: string | number;
  totalXof: string | number;
  paidXof: number;
  authorName: string;
  openedAt: string;
  items: Array<{
    itemName: string | null;
    quantity: string | number;
    extraPortions: string | number;
    unitPriceXof: string | number;
    subtotalXof: string | number;
  }>;
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [80, 180] });
  doc.setFontSize(13);
  doc.text('RESTAURANT ROUGE', 40, 10, { align: 'center' });
  doc.setFontSize(7.5);
  doc.text("Agoenyive, face station YATT & CO", 40, 15, { align: 'center' });
  doc.text('Tél : 91962061', 40, 19, { align: 'center' });
  doc.line(5, 22, 75, 22);

  doc.setFontSize(8);
  doc.text(`Ticket : ${order.orderNumber}`, 5, 27);
  doc.text(`Date : ${formatDateTimeLome(order.openedAt)}`, 5, 31.5);
  doc.text(`Type : ${order.orderType}${order.tableLabel ? ` · Table ${order.tableLabel}` : ''}`, 5, 36);
  if (order.customerName) {
    doc.text(`Client : ${order.customerName}`, 5, 40.5);
  }
  doc.text(`Caissier : ${order.authorName}`, 5, 45);
  doc.line(5, 48, 75, 48);

  let y = 53;
  doc.setFontSize(7.5);
  for (const item of order.items) {
    const qty = Number(item.quantity) + Number(item.extraPortions ?? 0);
    doc.text(`${qty}x ${item.itemName ?? 'Article'}`, 5, y);
    doc.text(formatXOF(Number(item.subtotalXof)), 75, y, { align: 'right' });
    y += 4.5;
  }

  doc.line(5, y + 1, 75, y + 1);
  y += 6;
  doc.text('Sous-total :', 5, y);
  doc.text(formatXOF(Number(order.subtotalXof)), 75, y, { align: 'right' });
  if (Number(order.discountXof) > 0) {
    y += 4.5;
    doc.text('Réduction :', 5, y);
    doc.text(`-${formatXOF(Number(order.discountXof))}`, 75, y, { align: 'right' });
  }
  y += 5.5;
  doc.setFontSize(9.5);
  doc.text('TOTAL :', 5, y);
  doc.text(formatXOF(Number(order.totalXof)), 75, y, { align: 'right' });
  y += 5;
  doc.setFontSize(7.5);
  doc.text(`Payé (${order.paymentMethod ?? '—'}) :`, 5, y);
  doc.text(formatXOF(order.paidXof), 75, y, { align: 'right' });
  y += 8;
  doc.text('Merci de votre visite !', 40, y, { align: 'center' });

  doc.save(`ticket-${order.orderNumber}.pdf`);
}

export function exportPurchaseInvoicePDF(purchase: {
  reference: string;
  supplierName: string;
  status: string;
  paymentStatus: string;
  totalAmountXof: string | number;
  amountPaidXof: string | number;
  debtXof: number;
  purchasedAt: string;
  items: Array<{
    productName: string;
    quantity: string | number;
    receivedQuantity: string | number;
    unit: string;
    unitCostXof: string | number;
    subtotalXof: string | number;
  }>;
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(11, 11, 15);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(201, 162, 75);
  doc.setFontSize(17);
  doc.text('RESTAURANT ROUGE', 14, 13);
  doc.setTextColor(245, 245, 247);
  doc.setFontSize(10);
  doc.text(`Bon d’achat / Facture fournisseur : ${purchase.reference}`, 14, 21);

  doc.setTextColor(30, 30, 35);
  doc.setFontSize(10);
  doc.text(`Fournisseur : ${purchase.supplierName}`, 14, 38);
  doc.text(`Date : ${formatDateTimeLome(purchase.purchasedAt)}`, 14, 44);
  doc.text(`Statut réception : ${purchase.status} · Paiement : ${purchase.paymentStatus}`, 14, 50);

  autoTable(doc, {
    startY: 58,
    head: [['Produit', 'Commandé', 'Reçu', 'Unité', 'Prix unitaire', 'Sous-total']],
    body: purchase.items.map((it) => [
      it.productName,
      String(Number(it.quantity)),
      String(Number(it.receivedQuantity)),
      it.unit,
      formatXOF(Number(it.unitCostXof)),
      formatXOF(Number(it.subtotalXof)),
    ]),
    headStyles: { fillColor: [200, 30, 43], textColor: 255 },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100) + 10;
  doc.setFontSize(10);
  doc.text(`Total commande : ${formatXOF(Number(purchase.totalAmountXof))}`, 196, finalY, { align: 'right' });
  doc.text(`Montant réglé : ${formatXOF(Number(purchase.amountPaidXof))}`, 196, finalY + 6, { align: 'right' });
  doc.setFontSize(11);
  doc.text(`Reste à payer (Dette) : ${formatXOF(purchase.debtXof)}`, 196, finalY + 13, { align: 'right' });

  doc.save(`facture-${purchase.reference}.pdf`);
}

export function exportCashClosingPDF(session: {
  sessionRef: string | null;
  openedByName: string;
  openedAt: string;
  closedAt: string | null;
  openingFloatXof: string | number;
  cashSalesXof: string | number;
  electronicSalesXof: string | number;
  manualEntriesXof: string | number;
  manualExitsXof: string | number;
  theoreticalPhysicalCashXof: number;
  actualClosingXof: string | number | null;
  discrepancyXof: string | number | null;
  discrepancyJustification: string | null;
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(11, 11, 15);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(201, 162, 75);
  doc.setFontSize(16);
  doc.text('RESTAURANT ROUGE — RAPPORT DE CLÔTURE CAISSE', 14, 15);
  doc.setTextColor(245, 245, 247);
  doc.setFontSize(9);
  doc.text(`Session : ${session.sessionRef ?? '—'} · Responsable : ${session.openedByName}`, 14, 22);

  autoTable(doc, {
    startY: 38,
    head: [['Poste', 'Montant (FCFA)']],
    body: [
      ['Ouverture', formatDateTimeLome(session.openedAt)],
      ['Clôture', formatDateTimeLome(session.closedAt)],
      ['Solde initial (espèces)', formatXOF(Number(session.openingFloatXof))],
      ['Ventes espèces', formatXOF(Number(session.cashSalesXof))],
      ['Entrées manuelles', formatXOF(Number(session.manualEntriesXof))],
      ['Sorties manuelles', formatXOF(Number(session.manualExitsXof))],
      ['Solde théorique physique', formatXOF(session.theoreticalPhysicalCashXof)],
      ['Solde réel compté (espèces)', session.actualClosingXof !== null ? formatXOF(Number(session.actualClosingXof)) : '—'],
      ['Écart de caisse', session.discrepancyXof !== null ? formatXOF(Number(session.discrepancyXof)) : '—'],
      ['Paiements électroniques (séparés)', formatXOF(Number(session.electronicSalesXof))],
      ['Justification d’écart', session.discrepancyJustification ?? 'Aucune'],
    ],
    headStyles: { fillColor: [200, 30, 43], textColor: 255 },
  });

  doc.save(`cloture-caisse-${session.sessionRef ?? 'session'}.pdf`);
}

export function fileToSafeBase64(file: File): Promise<{ dataUrl: string; filename: string }> {
  return new Promise((resolve, reject) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      reject(new Error('Format non accepté. Utilisez JPEG, PNG, WebP ou PDF.'));
      return;
    }
    if (file.size > 1_000_000) {
      reject(new Error('Fichier trop lourd (maximum 1 Mo).'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        dataUrl: String(reader.result ?? ''),
        filename: file.name.slice(0, 120),
      });
    };
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });
}

export function exportReportPDF(report: {
  title: string;
  from: string;
  to: string;
  generatedBy: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  summary: Array<{ label: string; value: string | number; isMoney?: boolean }>;
}): void {
  const orientation = report.columns.length > 6 ? 'landscape' : 'portrait';
  const width = orientation === 'landscape' ? 297 : 210;
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });

  doc.setFillColor(11, 11, 15);
  doc.rect(0, 0, width, 28, 'F');
  doc.setTextColor(201, 162, 75);
  doc.setFontSize(16);
  doc.text('RESTAURANT ROUGE', 14, 12);
  doc.setTextColor(245, 245, 247);
  doc.setFontSize(10);
  doc.text(`${report.title} (${report.from} → ${report.to})`, 14, 19);
  doc.setFontSize(8);
  doc.text(`Généré par : ${report.generatedBy} · ${formatDateTimeLome(new Date().toISOString())}`, 14, 24.5);

  let startY = 35;
  if (report.summary.length > 0) {
    doc.setFontSize(8.5);
    doc.setTextColor(35, 35, 42);
    const summaryText = report.summary
      .map((s) => `${s.label} : ${s.isMoney ? formatXOF(Number(s.value)) : String(s.value)}`)
      .join('   |   ');
    const wrapped = doc.splitTextToSize(summaryText, width - 28);
    doc.text(wrapped, 14, startY);
    startY += wrapped.length * 4.5 + 4;
  }

  autoTable(doc, {
    startY,
    head: [report.columns],
    body: report.rows.map((r) => r.map((cell) => String(cell ?? '—'))),
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [200, 30, 43], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 248, 250] },
  });

  const slug = report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  doc.save(`restaurant-rouge-${slug}-${report.to}.pdf`);
}

export function exportJSONFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.json') ? filename : `${filename}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}


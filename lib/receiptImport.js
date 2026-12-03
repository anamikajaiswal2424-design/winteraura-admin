// Receipt importer for WinterAura payments.
//
// The site itself never decides a payment is paid: /api/verify-payment only
// trusts a row in paytm_db.transactions with status=SUCCESS, the exact
// 5-digit payment comment and the exact amount (see lib/paymentVerification.js).
// The original ZIP did not include the program that writes those rows — it
// lived outside the project (a Paytm listener on the merchant's Windows PC).
//
// This module is the missing half, in the safest form possible: it reads a
// downloaded bank / Paytm statement CSV (no login, no credentials, no screen
// scraping) and turns each *received* (credit) row that carries a 5-digit
// payment comment into exactly the transaction document the verifier expects.
//
// Safety rules (fail closed, like the rest of the checkout):
//  - Only credits are imported. Debits and rows whose direction is unknown
//    are skipped, never guessed.
//  - A row without a standalone 5-digit comment is skipped: without the
//    comment the verifier can never match it to an order, so importing it
//    would only pollute the collection.
//  - A row whose UTR — or whose comment + exact amount — is already in the
//    collection is skipped. The verifier refuses to pay an order when TWO
//    receipts match (candidates.length !== 1), so duplicates are dangerous,
//    not just untidy.
//  - Importing never overwrites an existing document ($setOnInsert only), so
//    a receipt already claimed by an order (verifiedOrderId set) is untouched.
//  - Dry-run is the default. Nothing is written unless --apply is passed.

import { paymentVerificationQuery } from './paymentVerification.js';

const FIVE_DIGIT = /(?<![0-9])[0-9]{5}(?![0-9])/;

export function extractPaymentComment(text) {
  if (text === undefined || text === null) return '';
  const match = String(text).match(FIVE_DIGIT);
  return match ? match[0] : '';
}

// Parse a money string to integer paise. Accepts "299", "299.00",
// "₹1,299.00", "1,299.00 Cr", "299.00 DR". Returns null when unparseable.
export function parseAmountPaise(value) {
  if (value === undefined || value === null) return null;
  let text = String(value).trim();
  if (!text) return null;
  const direction = /\bdr\b/i.test(text) ? 'Dr' : /\bcr\b/i.test(text) ? 'Cr' : '';
  text = text.replace(/[₹$,\s]/g, '').replace(/[^0-9.\-]/g, '');
  if (!text || text === '-' || text === '.') return null;
  const rupees = Number(text);
  if (!Number.isFinite(rupees)) return null;
  const paise = Math.round(rupees * 100);
  if (!Number.isSafeInteger(paise) || Math.abs(rupees * 100 - paise) > 0.00001) return null;
  return { paise, direction };
}

// Minimal CSV parser: quoted fields, embedded commas, "" escapes, CRLF/BOM.
export function parseStatementCsv(text) {
  const input = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(cell => cell.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some(cell => cell.trim() !== '')) rows.push(row);
  }
  return rows;
}

const HEADER_ALIASES = {
  date: ['date', 'txndate', 'transactiondate', 'valuedate', 'time', 'datetime', 'posteddate', 'paymentdate'],
  narration: ['narration', 'remark', 'remarks', 'comment', 'description', 'details', 'particulars', 'note', 'upiremark', 'transactionremark', 'payeenarration'],
  credit: ['credit', 'creditamount', 'deposit', 'amountcredited', 'cramount', 'received', 'moneyin', 'depositamount', 'creditrs', 'creditinr'],
  debit: ['debit', 'debitamount', 'withdrawal', 'amountdebited', 'dramount', 'moneyout', 'withdrawalamount', 'debitrs', 'debitinr'],
  amount: ['amount', 'txnamount', 'transactionamount', 'value', 'txnvalue'],
  utr: ['utr', 'utrno', 'utrnumber', 'reference', 'refno', 'referenceno', 'txnid', 'transactionid', 'bankref', 'bankreference', 'rrn', 'ref', 'transactionref'],
  type: ['type', 'txntype', 'transactiontype', 'mode', 'drcr', 'crdr', 'direction', 'creditdebit'],
};

function normaliseHeader(header) {
  return String(header ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function detectColumns(headers) {
  const columns = {};
  headers.forEach((header, index) => {
    const key = normaliseHeader(header);
    if (!key) return;
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (columns[field] !== undefined) continue;
      if (aliases.some(alias => key === alias || key.endsWith(alias) || key.startsWith(alias))) {
        columns[field] = index;
      }
    }
  });
  return columns;
}

function parseStatementDate(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const text = String(value).trim();
  const parsed = new Date(text);
  if (Number.isFinite(parsed.getTime())) return parsed;
  // DD/MM/YYYY or DD-MM-YYYY, optionally with a time.
  const match = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day, Number(match[4] || 0), Number(match[5] || 0), Number(match[6] || 0));
  return Number.isFinite(date.getTime()) ? date : null;
}

function cell(row, index) {
  if (index === undefined || index === null) return '';
  return String(row[index] ?? '').trim();
}

// Turn one CSV row into the transaction document the verifier expects,
// or return { skip: '<reason>' } explaining why the row must not be imported.
export function rowToTransaction(row, columns, sourceFile = '') {
  const narration = cell(row, columns.narration);
  const utr = cell(row, columns.utr).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const typeText = cell(row, columns.type).toLowerCase();
  const date = parseStatementDate(cell(row, columns.date));

  let paise = null;
  const credit = parseAmountPaise(cell(row, columns.credit));
  const debit = parseAmountPaise(cell(row, columns.debit));
  if (credit && credit.paise > 0 && (!debit || debit.paise <= 0)) {
    paise = credit.paise;
  } else if (debit && debit.paise > 0) {
    return { skip: 'debit — paise bahar gaye, andar nahi aaye' };
  } else if (columns.amount !== undefined) {
    const parsed = parseAmountPaise(cell(row, columns.amount));
    if (!parsed || parsed.paise <= 0) return { skip: 'amount zero ya samajh nahi aaya' };
    const saysCredit = /credit|received|cr|deposit|inward/.test(typeText) || parsed.direction === 'Cr';
    const saysDebit = /debit|paid|dr|withdraw|outward/.test(typeText) || parsed.direction === 'Dr';
    if (saysDebit) return { skip: 'debit — paise bahar gaye, andar nahi aaye' };
    if (!saysCredit) return { skip: 'direction pata nahi — credit hai ya debit' };
    paise = parsed.paise;
  } else {
    return { skip: 'credit amount nahi mila' };
  }

  const comment = extractPaymentComment(narration);
  if (!comment) return { skip: 'narration/remark me 5-digit payment comment nahi mila' };

  const amount = paise / 100;
  // Reuse the verifier's own validation: comment must be the order id and
  // the amount must be exact to the paise. If this throws, the row is unusable.
  try {
    paymentVerificationQuery({ orderId: comment, expectedAmount: amount });
  } catch (error) {
    return { skip: 'verifier ne row reject ki: ' + error.message };
  }

  const idBase = utr || `stmt-${date ? date.toISOString().slice(0, 10) : 'nodate'}-${comment}-${paise}`;
  const doc = {
    _id: utr ? `utr:${utr}` : idBase,
    status: 'SUCCESS',
    comment,
    remark: narration,
    amount,
    amountPaise: paise,
    utr: utr || undefined,
    utrNo: utr || undefined,
    paymentTime: date || undefined,
    createdAt: date || new Date(),
    importedAt: new Date(),
    importedVia: 'receipt-import-script',
    sourceFile: sourceFile || undefined,
  };
  return { doc };
}

// Import mapped rows into a MongoDB transactions collection.
// `collection` needs find(filter).limit(n).toArray() and
// updateOne(filter, update, { upsert: true }) — the same shape the real
// driver provides, so tests can pass a fake. Never overwrites a row.
export async function importTransactions(mappedRows, collection, { dryRun = true } = {}) {
  const summary = { total: mappedRows.length, imported: 0, skipped: 0, duplicates: 0, reasons: {} };
  const seenInFile = new Set();
  const countSkip = (reason) => {
    summary.skipped++;
    summary.reasons[reason] = (summary.reasons[reason] || 0) + 1;
  };

  for (const item of mappedRows) {
    if (item.skip) { countSkip(item.skip); continue; }
    const doc = item.doc;
    if (seenInFile.has(doc._id)) { summary.duplicates++; countSkip('file me duplicate UTR/row'); continue; }
    seenInFile.add(doc._id);

    // Same comment + exact amount already present and unclaimed? Then the
    // verifier would see two candidates and refuse both — do not add another.
    const existing = await collection
      .find({ comment: doc.comment, status: 'SUCCESS' })
      .limit(10)
      .toArray();
    const clash = existing.find((row) => {
      const rowPaise = Math.round(Number(row.amountPaise ?? row.amount * 100));
      return rowPaise === doc.amountPaise && !row.verifiedOrderId;
    });
    if (clash) { summary.duplicates++; countSkip('comment + amount pehle se imported hai'); continue; }

    if (dryRun) { summary.imported++; continue; }
    const result = await collection.updateOne(
      { _id: doc._id },
      { $setOnInsert: doc },
      { upsert: true },
    );
    if (result.upsertedCount === 1 || result.upsertedId) summary.imported++;
    else { summary.duplicates++; countSkip('UTR pehle se imported hai'); }
  }
  return summary;
}

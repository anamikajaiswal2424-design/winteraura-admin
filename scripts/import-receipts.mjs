// Usage (project folder me, ek baar `npm install` ke baad):
//   node scripts/import-receipts.mjs --file statement.csv            (dry-run: kuch nahi likhega)
//   node scripts/import-receipts.mjs --file statement.csv --apply    (asli import)
//
// Statement kahan se: Paytm app -> Passbook / Statement -> download CSV,
// ya bank ki net-banking se statement CSV. File me ye columns hone chahiye:
// date, narration/remark (jisme customer ka 5-digit payment comment ho),
// credit amount, aur UTR/reference (agar ho). MONGODB_URI env me hona
// chahiye — wahi jo Vercel me hai. Bina --apply ke sirf dry-run hota hai.
import { readFileSync } from 'node:fs';
import {
  parseStatementCsv,
  detectColumns,
  rowToTransaction,
  importTransactions,
} from '../lib/receiptImport.js';

function usage() {
  console.log('Usage: node scripts/import-receipts.mjs --file <statement.csv> [--apply] [--limit <n>]');
  console.log('Bina --apply ke dry-run hota hai — kuch bhi MongoDB me nahi likha jata.');
}

function parseArgs(argv) {
  const args = { apply: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--file') args.file = argv[++i];
    else if (argv[i] === '--apply') args.apply = true;
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--help') { usage(); process.exit(0); }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.file) { usage(); process.exit(2); }

const text = readFileSync(args.file, 'utf8');
const rows = parseStatementCsv(text);
if (rows.length < 2) {
  console.log('Statement me data rows nahi mile. Pehli line header honi chahiye.');
  process.exit(2);
}
const [headers, ...dataRows] = rows;
const columns = detectColumns(headers);
const missing = ['narration', 'date'].filter((field) => columns[field] === undefined);
if (columns.credit === undefined && columns.amount === undefined) missing.push('credit/amount');
if (missing.length) {
  console.log('Statement me ye columns nahi mile: ' + missing.join(', '));
  console.log('Mile hue headers: ' + headers.join(' | '));
  process.exit(2);
}

let mapped = dataRows.map((row) => rowToTransaction(row, columns, args.file));
if (args.limit) mapped = mapped.slice(0, args.limit);

let collection = null;
let client = null;
if (args.apply) {
  const uri = process.env.MONGODB_URI;
  if (!uri?.trim()) {
    console.log('MONGODB_URI env me nahi hai. Pehle usko set karein (wahi jo Vercel me hai).');
    process.exit(2);
  }
  const { MongoClient } = await import('mongodb');
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, maxPoolSize: 2 });
  await client.connect();
  collection = client.db('paytm_db').collection('transactions');
} else {
  // Dry-run: bina DB ke bhi parse + mapping check ho jata hai.
  collection = {
    find: () => ({ limit: () => ({ toArray: async () => [] }) }),
    updateOne: async () => ({ upsertedCount: 0 }),
  };
}

const summary = await importTransactions(mapped, collection, { dryRun: !args.apply });
if (client) await client.close();

console.log(args.apply ? 'Import ho gaya (apply mode):' : 'Dry-run — kuch bhi likha NAHI gaya. Asli import ke liye --apply lagayein:');
console.log(`  Total rows: ${summary.total}`);
console.log(`  Import hone wale: ${summary.imported}`);
console.log(`  Skipped: ${summary.skipped} (duplicates: ${summary.duplicates})`);
for (const [reason, count] of Object.entries(summary.reasons)) {
  console.log(`    - ${reason}: ${count}`);
}
if (!args.apply && summary.imported > 0) {
  console.log('Dry-run theek laga to ab ye chalayein:');
  console.log(`  node scripts/import-receipts.mjs --file ${args.file} --apply`);
}

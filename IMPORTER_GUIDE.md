# Receipt Importer Guide — WinterAura Payment ON karne se pehle

## Ye kya hai

Site khud payment confirm nahi karti. `/api/verify-payment` sirf tab order ko
`paid` manti hai jab MongoDB `paytm_db.transactions` me ek row ho:

- `status: 'SUCCESS'`
- `comment`: wahi 5-digit code jo checkout ne customer ko diya tha
- `amount`: bilkul exact (paise tak)

Ye row likhne wala program (importer) original ZIP me **nahi tha** — wo aapke
Windows PC par alag se chalne wala Paytm listener (`paytm-cdp-api.js`) tha.
Ye guide uska **simple, safe replacement** hai:

**`scripts/import-receipts.mjs`** — Paytm ya bank se download ki hui statement
CSV padhta hai aur har *received* (credit) payment ko sahi format me
`transactions` me daal deta hai. Koi login nahi, koi password nahi, koi
screen-scraping nahi — sirf ek file jo aap khud download karte ho.

## Ek sach baat pehle

Ye importer **live/auto nahi hai**. Statement download karke script chalani
padti hai — har baar jab naye payments aayein. Neeche scheduling wala section
dekhein (Windows Task Scheduler). Agar aapka purana Paytm listener abhi bhi
chal raha hai, to ye uska **backup** hai — dono ek saath chal sakte hain,
duplicate row nahi banegi (neeche dekhein).

## 1. Statement download karein

**Paytm app se:** Passbook / Statement → jis UPI ID par paise aate hain uska
statement → **CSV download** karein.

**Bank se (agar UPI paise bank account me aate hain):** Net-banking →
Account Statement → CSV download karein.

CSV me ye columns hone chahiye (naam thode alag bhi ho to chalega — script
pehchan leta hai):

| Chahiye | Example column naam |
|---|---|
| Date | Date / Txn Date |
| Narration / Remark | Narration / Remarks / Description — **isme 5-digit comment hona chahiye** |
| Credit amount | Credit / Deposit |
| UTR / Reference (agar ho) | UTR / Reference No / Transaction ID |

**Sabse important:** customer ne UPI payment karte waqt `note/comment` me
wahi 5-digit code likha hona chahiye jo site ne diya tha. Agar statement ki
narration me wo code nahi dikh raha, to importer us payment ko match nahi
kar payega — pehle ek chhota test payment karke statement me check karein
ki code narration me aata hai ya nahi.

## 2. Pehle dry-run (kuch likha nahi jayega)

Project folder me, ek baar:

```bash
npm install
```

Phir sample file se test karein (is file me fake UTR hain):

```bash
node scripts/import-receipts.mjs --file scripts/sample-statement.csv
```

Aapko dikhega: `Import hone wale: 2`, 1 debit skip, 1 bina-comment skip,
1 duplicate skip. Phir apni asli statement par:

```bash
node scripts/import-receipts.mjs --file statement.csv
```

## 3. Asli import

Dry-run theek lage to:

```bash
node scripts/import-receipts.mjs --file statement.csv --apply
```

`MONGODB_URI` env me hona chahiye — wahi jo Vercel me hai. Windows par:

```cmd
set MONGODB_URI=mongodb+srv://username:password@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
node scripts/import-receipts.mjs --file statement.csv --apply
```

## 4. Safety — script kya-kya nahi karta

- **Debit kabhi import nahi hota.** Paise bahar gaye wali rows skip.
- **Bina 5-digit comment wali credit skip.** Uske bina verifier match hi nahi kar sakta.
- **Duplicate nahi banta.** Wahi UTR dobara aaye, ya wahi comment + exact amount pehle se ho, to skip. Ye zaroori hai: agar ek hi payment ki 2 rows ban jayein to verifier dono ko dekh kar order ko kabhi paid nahi karega.
- **Claim ki hui receipt kabhi overwrite nahi hoti.** Jo receipt ek order ko paid kar chuki hai, usko script chhoo bhi nahi sakta.
- **Default dry-run hai.** `--apply` ke bina MongoDB me kuch nahi likha jata.

## 5. Baar-baar chalana (scheduling)

Roz 2–3 baar ya har ghante chalana ho to Windows Task Scheduler:

1. Task Scheduler → Create Basic Task → Trigger: Daily / Hourly
2. Action: Start a Program → `node` (poora path, jaise `C:\Program Files\nodejs\node.exe`)
3. Arguments: `C:\path\to\project\scripts\import-receipts.mjs --file C:\path\to\statement.csv --apply`
4. **Pehle har baar nayi statement download karni padegi** — script purani file ko dobara padhe to bhi duplicate nahi banega, lekin naye payments usi file me hone chahiye. Isliye statement hamesha latest download karein.

## 6. Payment ON karne se pehle — poora test

1. Deploy karein, Vercel me sirf `MONGODB_URI` add karein, `/admin` me values bharein.
2. **Payment OFF rakhein** — ek chhota real order khud karein, UPI se paise bhejein (5-digit comment ke saath).
3. Statement download karke dry-run → `--apply` karein.
4. Site par order status check karein — Thank You page aana chahiye.
5. Meta Events Manager me Purchase event confirm karein.
6. Sab theek ho to hi `/admin` me **Payment ON** karein.

## Agar kuch na mile / error aaye

- `Statement me ye columns nahi mile` — file ka header check karein; CSV hi honi chahiye, PDF/Excel nahi. Excel se "Save as CSV" karke try karein.
- `narration me 5-digit comment nahi mila` — customer ne UPI note me code nahi likha, ya statement me remark column nahi aata. Paytm statement ka narration column check karein; agar remark hi nahi aata to ye CSV wala importer kaam nahi karega — tab purana Paytm listener hi raasta hai.
- `MONGODB_URI env me nahi hai` — dry-run bina iske chal jata hai, `--apply` ke liye zaroori hai.
- Import hone ke baad bhi order pending — MongoDB me `transactions` collection check karein: `status`, `comment` aur `amount` teeno exact hone chahiye. Amount 299.00 vs 299 — dono theek hain, lekin 298.99 nahi chalega.

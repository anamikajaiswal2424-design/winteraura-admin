# Admin Panel — ab Vercel me env variables nahi daalne

## Kya badla

Pehle har setting (`PAYMENT_ENABLED`, `PAYTM_UPI_ID`, Meta token, Google tag, `CRON_SECRET`…)
Vercel → Settings → Environment Variables me daalni padti thi aur har change par redeploy hota tha.

Ab website par hi ek **Admin Panel** hai:

## 👉 Panel kholein: `https://aapki-domain.com/admin`

Wahan login karke saari settings add / change kar sakte hain. Save karte hi setting
**turant live** ho jati hai — **koi redeploy nahi, koi Vercel dashboard nahi.**

Settings MongoDB me save hoti hain (database `paytm_db`, collection `site_settings`).

## Sirf EK baar wala kaam (sirf pehli baar)

Panel ko database tak pahunchne ke liye ek bootstrap value chahiye, isliye Vercel me
**sirf ek hi** variable ek baar daalna hai:

| Variable | Value |
|---|---|
| `MONGODB_URI` | Aapki MongoDB connection string |

Ye isliye zaruri hai kyunki panel ki settings khud usi database me save hoti hain —
database ka address panel ke andar save karna possible hi nahi (chicken-and-egg).
**Iske alawa kuch nahi.** `ADMIN_PASSWORD` bhi nahi — password pehli baar `/admin`
kholne par wahi ban jayega.

Agar aapke paas pehle se kuch values Vercel env me hain, woh fallback ke roop me
kaam karti rahengi. Panel me save ki gayi value hamesha env wali se upar rahegi,
isliye purani values Vercel se hatana zaruri nahi hai (chaahein to hata sakte hain,
sirf `MONGODB_URI` mat hatana).

## Pehli baar setup (2 minute)

1. Vercel me `MONGODB_URI` add karke ek baar **Redeploy** karein.
2. Browser me `https://aapki-domain.com/admin` kholein.
3. Pehli baar password banane ka form aayega — ek strong password set karein
   (kam se kam 8 character). Ye password sirf panel ke liye hai.
4. Login karke sections me values bharein:
   - **Payment (UPI):** Payment ON/OFF, UPI ID, Paytm/PhonePe merchant naam
   - **Meta / Facebook Ads:** Pixel ID, CAPI Access Token, Graph API Version
   - **Google Ads:** Tag ID, Purchase Conversion (Send To)
   - **Website:** Asli domain (PUBLIC_BASE_URL)
   - **Security / Cron:** CRON_SECRET — **Generate** button dabate hi ban jayega aur save ho jayega
5. Neeche **"Sab Settings Save Karein"** dabayein. Ho gaya — sab live hai.

## Roz ka kaam

- Payment band/chalu karna ho → panel me toggle, Save. Vercel kholne ki zarurat nahi.
- UPI ID badalna ho, Meta token expire ho gaya ho, naya Pixel lagana ho — sab panel se.
- Password badalna ho → panel ke neeche **"Admin Password Badlein"** section se.
  Password badalte hi purane sab login apne aap logout ho jate hain.

## Dhyaan dein

- `/admin` page search engines ke liye band hai (`noindex` + robots disallow) aur
  bina login ke koi setting dikhti ya badalti nahi hai. Login cookie httpOnly aur
  7 din valid rehti hai.
- Secret values (Meta token, Cron Secret) panel me password field me dikhte hain —
  "Dikhayein" button se dekh sakte hain. Ye sirf login ke baad, sirf aapko dikhte hain,
  website ke customers ko kabhi nahi.
- Payment ON karne se pehle wahi purani chetaavni lagu hai: pehle apna payment-receipt
  importer test kar lein (dekhein `PAYMENT_SETUP.md` / README ka payment section),
  warna paise aayenge lekin verification nahi hoga.
- Local (Render / apna server) par bhi panel bilkul aise hi chalta hai — wahan bhi
  sirf `MONGODB_URI` env me chahiye, baaki sab panel se.

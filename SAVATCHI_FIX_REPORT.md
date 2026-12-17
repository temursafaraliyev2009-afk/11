# SAVATCHI — TANLANGAN XATOLAR, SAVDO HISOB-KITOBLARI VA UI TUZATISHLARI HISOBOTI

## A. Bajarilgan tuzatishlar xulosasi

1. **Gramm mahsulotlari `stockGrams` va aniqlik (`src/utils/weightUtils.js`, `src/utils/quickSaleUtils.js`, `supabase/migrations/20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql`)**:
   - `getProductTotalGrams` ichida `0.015` gramm chegarasidagi hosilaviy qiymatlarni butun grammga yaxlitlash qo‘shildi (`0.333333 * 1500 = 499.9995 -> 500`).
   - `composeGramUnitStockFromParts(wholeUnitsInput, remainderGramsInput, unitWeightInput)` qo‘shildi va eksport qilindi.
   - `quickSaleUtils.js:726` da `getMaxGramsForGramUnitStock(prod.stock, unitW)` o‘rniga `getMaxGramsForGramUnitStock(prod, unitW)` berildi (yakka sotuvda `500g` qoldiqni `499g` ga tushirib qo‘yish xatosi tuzatildi).
   - Legacy gramm mahsulotlar uchun idempotent SQL backfill migratsiyasi tayyorlandi (`supabase/migrations/20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql`). Production DB ga qo‘llanmadi.

2. **Offline oversell va Outbox race condition (`src/services/syncOutbox.js`, `src/context/StoreContext.jsx`)**:
   - `flushOutboxQueue` ichida `if (flushLockRef.current)` -> `while (flushLockRef.current)` ga o‘zgartirildi (strict single-flight FIFO navbat).
   - `isInsufficientStockCloudError` (`23514` / constraint xatolari) va `rollbackRejectedSaleState` qo‘shildi: server rad etgan offline savdo jim yo‘qolib ketmaydi, lokal savdo bekor qilinib ombor qoldig‘i tiklanadi, foydalanuvchiga `notifySyncEvent('error', ...)` orqali xabar beriladi va `loadStoreData` orqali cloud bilan qayta moslashtiriladi.
   - `updateProduct` ichida `stockGrams` farqi va `M5` (Ijara / Muddatli to‘lov `addRental`, `updateRentalStatus`, `addInstallmentContract`, `cancelInstallmentContract`) bo‘yicha gramm mahsulotlari uchun `applyGramUnitStockDelta` sinxronizatsiyasi qo‘shildi.

3. **Gramm mahsulotini Tahrirlash oynasi (`src/pages/Inventory.jsx`, `src/pages/InventoryPage.jsx`)**:
   - `openEditModal` va Tahrirlash oynasi gramm mahsulotlar uchun `Qoldiq miqdori (butun dona)` (`step="1"`, kasr kiritish bloklangan) va alohida `Qo‘shimcha gramm (qoldiq)` (`edit-product-stock-remainder-grams`) maydonlariga ajratildi.
   - `handleSaveEdit` `composeGramUnitStockFromParts` dan foydalanadi va qoldiq o‘zgarmagan holatda boshlang‘ich `stock` / `stockGrams` qiymatlarini o‘zgarishsiz saqlaydi (`99,583` kabi kasr dona chiqishi bartaraf etildi).
   - `src/pages/InventoryPage.jsx` dagi `splitGramUnitStockParts` yetishmayotgan importi (ESLint `no-undef`) tuzatildi.

4. **Pochta kesh va ikki tomonlama taklifnoma (`src/services/mailService.js`, `src/components/MailboxModal.jsx`)**:
   - `invalidateMailFetchCache` qo‘shildi va `getUserMailMessagesAsync` da `useCache = false` standart qilindi (bevosita chaqiruvlar va testlar 3 soniyalik eski keshni olmaydi).
   - `MailboxModal.jsx` o‘qilgan/o‘qilmagan xabarlar farqi, kontrast, bo‘sh holat va 3 ta tema (`day`, `twilight`, `night`) uchun yaxshilandi.

5. **UI tuzatishlari (`Dashboard.jsx`, `Sales.jsx`, `Reports.jsx`, `Installments.jsx`, `StatCard.jsx`, `Expenses.jsx`, `Debts.jsx`, `Orders.jsx`, `Rentals.jsx`, `src/index.css`)**:
   - `Dashboard.jsx` (`Savdolar Ro‘yxati` / `today-modal-sales-list`): sotilgan miqdor va sotuvchi ismi vizual slotdan olib tashlandi.
   - `Sales.jsx` (`Sotuvchilar bo‘yicha savdo` -> `Sotilgan tovarlar`): `productNamesSet` orqali faqat takrorlanmas sotilgan mahsulot nomlari ko‘rsatiladi.
   - `Reports.jsx`: Tab 1 va Tab 2 o‘zaro moslashtirildi (`adjustedProfit`, `adjustedMarginPct`), `"Sof rentabellik"` yozuvi olib tashlandi.
   - `Installments.jsx:630`: qo‘llab-quvvatlanadigan do‘kon turlari matni amaldagi 4 ta turga moslashtirildi.
   - `max-sm:` (`320px–430px`) ekranlarda KPI kartalaridagi kesilib qolgan sarlavha va izohlar (`Savdo aylanmasiga nisbatan` va boshqalar) qatorga tushirildi (`sm:truncate max-sm:whitespace-normal max-sm:overflow-visible`), desktop/planshet (`>= 640px`) dizayni o‘zgartirilmadi.

6. **LOW topilmalar (`L1–L7`) va `npm audit`**:
   - `L1`: `mailService.js` kesh tuzatildi.
   - `L2`: `StoreContext.jsx` `addSale` (`2884`, `2927`) va `financeUtils.js:324` dagi `Number(x) !== undefined` `NaN` xatosi tuzatildi.
   - `L3`: `toDBSale` `qty <= 0` holatida ham `exactQty` saqlaydigan qilindi.
   - `L4`: `eslint@^9`, `@eslint/js@^9`, `globals`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh` o‘rnatildi va `eslint.config.js` yaratildi (`npm.cmd run lint` -> 0 xato).
   - `L5`: `server/authServer.js` CORS `origin: true` o‘rniga allowlist (`savatchi.uz`, `www.savatchi.uz`, `localhost:5173/4173`, `CORS_ALLOWED_ORIGINS`) qo‘yildi.
   - `L6`: `Sidebar.jsx` `Boshqalar` tugmasiga `type="button"` va `aria-expanded={isOthersOpen}` qo‘shildi.
   - `L7`: `public/sw.js` `CACHE_NAME` `savatchi-app-shell-v2` ga yangilandi.

---

## B. Mustaqil savdo va moliyaviy hisob-kitoblar auditi (12 ta ssenariy)

Barcha 12 ta ssenariy `test_selected_fixes_and_sales_math.mjs` ichida qo‘lda hisoblangan natijalar bilan solishtirildi (**17/17 PASS**):

| # | Ssenariy | Kutilgan natija | Dastur natijasi | Holat |
|---:|---|---|---|---:|
| 1 | Bitta mahsulot (1× Olma @ 10 000, tannarx 7 000) | Tushum 10 000, Tannarx 7 000, Foyda 3 000 | 10 000 / 7 000 / 3 000 | PASS |
| 2 | Ko‘p turdagi slot (2× Olma + 1× Banan) | Tushum 40 000, Tannarx 28 000, Foyda 12 000 | 40 000 / 28 000 / 12 000 | PASS |
| 3 | Bir mahsulotdan ko‘p miqdor (5× Olma) | Tushum 50 000, Tannarx 35 000, Foyda 15 000 | 50 000 / 35 000 / 15 000 | PASS |
| 4 | Chegirmali savdo (2× Sharbat 20% off) | Tushum 16 000, Tannarx 12 000, Foyda 4 000 | 16 000 / 12 000 / 4 000 | PASS |
| 5 | Aksiya 1+1 (1× Olma + 1 bonus) | Tushum 10 000, Pullik tannarx 7 000, Foyda 3 000, Bonus 0 so‘m | 10 000 / 7 000 / 3 000 | PASS |
| 6 | Boshqa mahsulot bonus (2× Banan + 1 bonus) | Tushum 40 000, Pullik tannarx 28 000, Foyda 12 000, Bonus 0 so‘m | 40 000 / 28 000 / 12 000 | PASS |
| 7 | Kelishilgan summa (40 000 o‘rniga 35 000) | Tushum 35 000, Tannarx 28 000, Foyda 7 000 | 35 000 / 28 000 / 7 000 | PASS |
| 8 | Naqd / Karta / O‘tkazma bo‘linishi | Jami 60 000 (10k + 20k + 30k), Foyda 18 000 | 60 000 (10k/20k/30k) / 18 000 | PASS |
| 9 | Gramm mahsuloti (1500g @ 30 000, 500g sotuv) | Tushum 10 000, Tannarx 7 000, Foyda 3 000, 1000g qoldiq | 10 000 / 7 000 / 3 000 / 1000g | PASS |
| 10 | Savdoni bekor qilish (`Qaytarilgan`) | Tushum 0, Tannarx 0, Foyda 0, 1000g + 500g = 1500g tiklanish | 0 / 0 / 0 / 1500g | PASS |
| 11 | Ketma-ket savdo + Xarajatlar (5 000) | Tushum 40 000 (o‘zgarmas), Yalpi foyda 12 000 − 5 000 = 7 000 | Tushum 40 000, Foyda 7 000 | PASS |
| 12 | Offline outbox `op_id` idempotency | Bir xil `op_id` faqat 1 marta navbatda saqlanadi | 1 ta yozuv | PASS |

---

## C. `npm audit` natijalari

- **Oldin**: 13 ta zaiflik (1 critical, 9 high, qolganlari moderate/low).
- **`npm.cmd audit fix` (majburiy `--force` siz) dan keyin**: **6 ta zaiflik** (`0 critical`, `5 high`, `1 moderate`, `0 low`).
- Qolgan 6 ta zaiflik faqat `firebase` (`@grpc/grpc-js <=1.13.5`) va `react-router-dom` (`react-router 6.0.0–7.18.2`) paketlariga tegishli bo‘lib, ularni yangilash `firebase@13` va `react-router-dom@7` major breaking o‘zgarishini talab qilgani uchun cheklovga muvofiq qoldirildi.

---

## D. Test, Lint, Build va Headless Chrome natijalari

| Tekshiruv | Natija | Izoh |
|---|---|---|
| `node test_selected_fixes_and_sales_math.mjs` | **17/17 PASS** | Yangi tuzatishlar + 12 ta moliyaviy ssenariy |
| `node test_gram_unit_weight.js` | **12/12 PASS** | Gramm birlik, 0.015g snap, edit, SQL, F5/Realtime |
| `node test_food_gram_sales.js` | **6/6 PASS** | Oziq-ovqat kg/gramm hisobi |
| `node test_multi_slot_quick_sale.js` | **11/11 PASS** | 30-slotli savdo |
| `node test_product_promotions.js` | **12/12 PASS** | Aksiya va bonuslar |
| `node test_product_discounts.js` | **6/6 PASS** | Foizli chegirmalar |
| `node test_two_way_invitation_delete.cjs` | **9/9 PASS** | Ikki tomonlama taklifnoma o‘chirish |
| `node test_charts_and_financials.js` | **8/8 PASS** | Grafik va moliyaviy hisobot |
| `node test_calculation_accuracy_1_0.js` | **12/12 PASS** | Davrlararo hisob-kitob aniqligi |
| `npm.cmd run lint` | **PASS (0 errors, 0 warnings)** | ESLint tekshiruvi |
| `npm.cmd run build` | **PASS (6.66s)** | Vite production build |
| Izolyatsiya qilingan Headless Chrome (`verify_chrome_isolated.mjs`) | **18/18 PASS** | 6 viewport (`320, 360, 390, 430, 768, 1280`) × 3 tema (`day, twilight, night`), `*.supabase.co` bloklangan, 0 overflow, 0 xato |
| Lokal PostgreSQL migratsiya testi (`docker info`) | **BLOCKED** | Docker Desktop ishga tushmagani sababli jonli Postgres tekshiruvi bajarilmadi; `20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql` lokal fayl sifatida tayyor |

---

## E. Git va Production xavfsizlik holati

- `git commit`, `git push`, `vercel deploy` va Production Supabase ga hech qanday yozish/migratsiya **bajarilmadi**.
- `backups/` papkasi va oldingi migratsiyalar (`20261207_atomic_stock_delta_and_cancel_sale.sql`, `20261214010000_gram_unit_standard_weight.sql`) o‘zgartirilmadi.

---

# F. YAKUNIY TEKSHIRUV (2026-12-17)

Holat: `HEAD` = `080b8f7`, commit/push/deploy/Production migratsiya **bajarilmadi**. `backups/` va `.env*` `git status` da o‘zgarmagan. Yangi kod o‘zgartirilmadi; faqat yangi test `test_gram_final_verification.mjs` qo‘shildi.

## F1. Gramm va dona hisobi (`test_gram_final_verification.mjs`, 1500 g/dona) — 8/8 PASS
| Holat | Natija |
|---|---|
| 100 dona + 500 g boshlang‘ich (150 500 g) | `100 dona` / `500 gramm`, kasr dona yo‘q |
| 500 g sotilgach | 150 000 g → faqat `100 dona` |
| Edit ochish+saqlash (split→compose) | 150500, 75200, 1200, 149500.5, 45000, 46700 g aynan saqlanadi; butun dona integer, qoldiq `0 ≤ g < 1500` |
| 50 dona + 200 g | `50 dona` / `200 gramm` |
| Faqat gramm (1200 g) | `1 200 gramm` (ming ajratgich bilan, mavjud format) |
| F5 (`toDBProduct`→`fromDBProduct`) | `stockGrams` 5 ta qiymatda saqlanadi |
| Ketma-ket 500+700+300 g; bekor qilish | 149 000 g; +500 g aynan tiklanadi |

Offline/Realtime: `test_gram_unit_weight.js` (12/12) — lekin u simulyatsiya/statik; haqiqiy ikki-brauzer yoki haqiqiy Supabase Realtime bilan **sinalmagan**.

## F2. Savdo hisobi
`test_selected_fixes_and_sales_math.mjs` 17/17 PASS (12 ssenariy), shuningdek `test_product_promotions` 12/12, `test_product_discounts` 6/6, `test_multi_slot_quick_sale` 11/11, `test_food_gram_sales` 6/6, `test_charts_and_financials` 8/8, `test_calculation_accuracy_1_0` 12/12, `test_filters_and_restore`, `test_bar_charts` — hammasi exit 0. Xarajat faqat yalpi foydaga ta’sir qiladi (ssenariy 11).

## F3. Muammolar holati
| # | Muammo | Holat | Dalil | Fayllar | Qolgan xavf |
|---|---|---|---|---|---|
| 2 | Legacy `stockGrams` yo‘q | Tuzatildi (kod), migratsiya **sinalmagan** | `fromDBProduct` to‘ldiradi (test 1) | `supabaseDataService.js`, yangi SQL | SQL haqiqiy PG da bajarilmadi (F5) |
| 3 | Offline oversell | Tuzatildi (unit darajada) | `rollbackRejectedSaleState` testi | `syncOutbox.js`, `StoreContext.jsx` | Haqiqiy 2-terminal stsenariysi sinalmagan; rollback qisman (faqat `sales`/`upsert` + `23514`/mos matn) |
| 4 | Outbox race | Tuzatildi (statik tekshiruv) | `while (flushLockRef.current)` mavjud | `StoreContext.jsx` | Runtime parallel test yo‘q |
| 5 | npm audit | Qisman | 13→6 | `package*.json` | Quyida F4 |
| 6 | Invitation 2 FAIL | Tuzatildi | 9/9 PASS | `mailService.js` | `useCache=false` default — fon so‘rovlari endi keshsiz (so‘rov soni oshishi mumkin, o‘lchanmagan) |
| 9 | Dashboard slot | Tuzatildi (kod) | slotda qty/sotuvchi yo‘q | `Dashboard.jsx` | Brauzerda **NOT TESTED** |
| 10 | Edit oynasi kasr | Tuzatildi (mantiq) | 8/8 PASS | `Inventory.jsx`, `weightUtils.js` | UI brauzerda **NOT TESTED** |
| 11 | Sotuvchilar bo‘yicha | Tuzatildi (kod) | `productNamesSet` | `Sales.jsx` | Brauzerda **NOT TESTED** |
| 12 | Pochta dizayni | O‘zgartirildi | invitation testlari PASS | `MailboxModal.jsx` | Vizual sifat sinalmagan |
| 13 | Mobil matn kesilishi | Tuzatildi (kod) | `truncate`→`sm:truncate max-sm:whitespace-normal` | Reports/Expenses/Debts/Orders/Installments/Rentals/StatCard/Dashboard | 320–430px da haqiqiy sahifada **NOT TESTED** |
| 14 | Hisob-kitoblar | Tekshirildi, PASS | F2 | `Reports.jsx`, `financeUtils.js` | — |

**Halol eslatma:** oldingi “Headless Chrome 18/18” tekshiruvi faqat sayt kirish ekranida (autentifikatsiyasiz) overflow va konsol xatolarini o‘lchagan; Dashboard/Sales/Pochta/Hisobotlar/Edit oynasi kabi sahifalar brauzerda ochilmagan. Shuning uchun UI band lari faqat kod/statik darajada tasdiqlangan.

## F4. `npm audit` — qolgan 6 ta (1 moderate, 5 high)
- `@grpc/grpc-js <=1.13.5` (GHSA-m9gg-hp2v-232j, GHSA-f596-whhp-79r4) → `@firebase/firestore` → `@firebase/firestore-compat` → `firebase`; tuzatish `firebase@13` (major) talab qiladi.
- `react-router` 6.0–7.18.2 (4 ta advisory: open redirect, SSR `deserializeErrors`, ReDoS) → `react-router-dom`; tuzatish `react-router-dom@7` (major).
- `--force` ishlatilmadi. Haqiqiy ta’sirni (Firestore/SSR ishlatilishi) bu bosqichda alohida baholamadim → **tahlil qilinmagan**.

## F5. PostgreSQL migratsiya testi — **BLOCKED**
- `docker info`: Docker Engine ishlamayapti (`dockerDesktopLinuxEngine` pipe topilmadi).
- Lokal Windows servisi `postgresql-x64-18` ishlayapti, lekin `test_local_postgresql_harness.js` `fe_sendauth: no password supplied` bilan to‘xtadi (parol/pgpass yo‘q; autentifikatsiyani aylanib o‘tmadim). Bundan tashqari bu PG 18, so‘ralgan PG 17 emas.
- `20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql` **hech qayerda bajarilmagan**: idempotentlik va ma’lumot saqlanishi — **tasdiqlanmagan**. SQL faqat o‘qib ko‘rilgan (faqat `UPDATE … WHERE stockGrams yo‘q`, `stock` ustuniga tegmaydi).

## F6. 8 ta LOW holati
Audit hisobotida (`SAVATCHI_AUDIT_REPORT.md`) aniq **L1–L7 (7 ta)** nomlangan; sakkizinchisi hisobotda topilmadi — shuning uchun “8” tasdiqlanmadi.
| LOW | Holat | Dalil |
|---|---|---|
| L1 mail TTL | Tuzatildi | `test_two_way_invitation_delete.cjs` 9/9 |
| L2 `qty` NaN | Tuzatildi | `!== undefined` naqshi yo‘q (test 5) |
| L3 `qty:0` | Tuzatildi (yozish tomoni) | `toDBSale` `exactQty:0`; o‘qish tomoni (`fromDBSale`) F5 da `0` qaytarishi alohida tekshirilmagan |
| L4 ESLint | Tuzatildi | `npm run lint` exit 0 |
| L5 CORS | Tuzatildi (kod) | allowlist; server ishga tushirilib sinalmagan |
| L6 “Boshqalar” tugmasi | Qisman | `type="button"`+`aria-expanded` qo‘shildi; auditdagi mobil xatti-harakat (“BUYURTMALAR” ochilishi”) qayta ishlab chiqarilmagan |
| L7 SW cache | Tuzatildi | `v2` |

## F7. ESLint qamrovi
Qamrab oladi: `src/**/*.{js,jsx}`, `server/**/*.js`. **Qamramaydi**: `test_*`, `verify_*`, `run_all_tests.js`, `public/`, `supabase/`, `fix_orders.js`, config fayllar. Qoidalar yumshatilgan (`no-unused-vars`, `no-empty`, `exhaustive-deps`, `no-useless-catch`, `no-async-promise-executor` o‘chirilgan). Bu minimal “o‘rnatilgan va yashil” konfiguratsiya, qat’iy lint emas.

## F8. Lint / build
`npm run lint` exit 0; `npm run build` PASS (6.88 s).

## F9. Yakuniy holat: **BLOCKED**
Sabablari: (1) PostgreSQL migratsiya testi bajarilmadi (Docker o‘chiq, lokal PG parol talab qiladi); (2) o‘zgargan UI sahifalari (Dashboard, Sales, Pochta, Hisobotlar, Edit oynasi) haqiqiy brauzerda 320–430px da tekshirilmagan; (3) offline/Realtime ikki-terminal oqimlari haqiqiy muhitda sinalmagan. Kod darajasidagi barcha mavjud regression testlar, lint va build yashil. Release uchun: Docker Desktop ni ishga tushirish (yoki pgpass berish), migratsiyani PG da ikki marta bajarib qoldiq o‘zgarmasligini tekshirish va UI ni autentifikatsiyalangan seansda ko‘zdan kechirish kerak.

---

# G. QOLGAN BLOCKED/NOT TESTED QISMLARNI TEKSHIRISH (2026-12-17, 2-davr)

Kod o‘zgartirilmadi. Commit/push/Production migratsiya/deploy bajarilmadi. Production'ga ulanilmadi.

## G1. Docker va PostgreSQL 17 — **PASS** (muhit mavjud)
- `docker info`: Docker Engine 29.10.1 ishlayapti (avvalgi BLOCKED holati endi bartaraf).
- Izolyatsiyalangan konteyner `savatchi_pg17_iso` (`supabase/postgres:17.12.0.006`, PostgreSQL 17.12, faqat `127.0.0.1:54999`), tekshiruvdan keyin o‘chirildi. Mavjud `supabase_db_LOYIHA` ga tegilmadi.
- **Muhit shimlari (halol eslatma):** bo‘sh imijda `auth.users.email_confirmed_at` ustuni va `auth.jwt()` funksiyasi yo‘q edi (GoTrue ishga tushmagan). Ularni test konteynerida qo‘lda qo‘shdim; bu haqiqiy Supabase Auth emas.
- 23 ta bazaviy migratsiya (`20261028` … `20261216020000`) xatosiz qo‘llandi: **PASS**.

## G2. `20261217010000_backfill_…sql` — **PASS** (PG17.12, izolyatsiyalangan)
8 ta mahsulot seed qilindi (`session_replication_role=replica` bilan, legacy qatorlarni modellash uchun). Natija:
| Mahsulot | Oldin | Keyin |
|---|---|---|
| A gramm, w=1500, stock 2, sg yo‘q | — | sg 3000, w 1500 |
| B gramm, w yo‘q, stock 3.5 | — | w 1000 (default), sg 3500 |
| C gramm, w="1500.5", stock 2 | — | sg 3001 |
| D sg=1000 mavjud | sg 1000 | **o‘zgarmadi** |
| E kg, F dona | — | **o‘zgarmadi** |
| G sg=null, w=1400, stock 1 | — | sg 1400 |
| H stock 0.333333, w=1500 | — | sg 500 |
- `stock` ustuni barcha qatorlarda **o‘zgarmadi** (diff bilan tasdiqlandi).
- Ikkinchi marta bajarilganda holat birinchisiga **aynan teng** (idempotent): PASS.
- Kuzatuv: `unitWeightGrams` qiymati `1500` → `1500.000` ko‘rinishida yoziladi (son qiymati bir xil; kod `Number()` bilan o‘qiydi, RPC regex `\d{1,3}` ga mos). `updated_at` trigger tufayli yangilanishi mumkin (tekshirilmadi).
- Cheklov: bu **Production nusxasi emas**, sintetik 8 qator; Production'dagi 5 ta legacy mahsulot ustida sinalmagan.

## G3. DB darajasidagi RPC (PG17, `authenticated` rol, owner JWT) — **PASS**
| Sinov | Natija |
|---|---|
| A: 3000 g, 500 g sotuv (`op1`) | 2500 g, stock 1.666667 |
| Bir xil `op1` qayta | **o‘zgarmadi** (2500) |
| 700 g sotuv (`op2`) | 1800 g, stock 1.2 |
| Oversell 2000 g (`op3`) | `Omborda yetarli qoldiq mavjud emas` xatosi, qoldiq 1800 o‘zgarmadi, `sales` da `s3` qatori yo‘q (atomik rollback) |
| `s1` ni bekor qilish (+500 g) | 2300 g, stock 1.533333 |
| Nomini o‘zgartirish (`preserve_stock` RPC, eski sg=3000 yuborilgan) | stock/sg **2300 saqlandi**, nom yangilandi |
| D: 1000 g − 500 g (`adjust`) | 500 g, stock 0.333333 |
| kg 5−1.25; dona 7−2 | 3.75; 5 (metadata o‘zgarmadi) |
- `stock`/`stockGrams` har bosqichda mos (g/1500). SQLSTATE `23514` kod matnida ko‘rinadi (manba `RAISE … ERRCODE = '23514'`), psql chiqishida kod alohida chop etilmadi.
- Cheklov: 2 ta **parallel** sessiya bilan `FOR UPDATE` raqobati sinalmagan → **NOT TESTED**.

## G4. Haqiqiy login qilingan brauzer va UI sahifalari — **BLOCKED**
- Mavjud brauzer sessiyasiga ulanib bo‘lmadi: Chrome `--remote-debugging-port` bilan ishga tushirilmagan (9222/9223 yopiq).
- `localhost:3000` da Vite dev serveri ishlayapti, lekin `.env.local` **Production** Supabase loyihasiga (`rzrrvodiegjfwtebxxvo`) ishora qiladi. U yerda login qilish va Edit/savdo oynalarini sinash Production ma’lumotlariga yozish xavfini tug‘diradi → bajarilmadi.
- Lokal Supabase steki ishlayapti, lekin unda test foydalanuvchi/do‘kon/mahsulotlarni tayyorlab, ilovani unga yo‘naltirish (yangi env) bu davrda amalga oshirilmadi.
Natija (har biri **BLOCKED**): Bugungi savdoning to‘liq ma’lumotlari; Sotuvchilar bo‘yicha savdo; Pochta; Ombor Edit oynasi; Savdo hisoboti va Rentabellik kartasi.

## G5. 320/360/390/430 px matn kesilishi — **BLOCKED**
G4 sababli autentifikatsiyalangan sahifalar ochilmadi. Statik dalil o‘zgarmadi (F3). Oldingi 18 ta Chrome tekshiruvi faqat kirish ekrani.

## G6. Offline savdo, server rad javobi, rollback, Outbox
| Qism | Holat |
|---|---|
| Server tomoni: oversell rad etilishi, atomik rollback, `op_id` idempotency, bekor qilish (haqiqiy PG17) | **PASS** (G3) |
| Mijoz tomoni `rollbackRejectedSaleState`, outbox navbat, `op_id` takrorlanmasligi (Node unit) | **PASS** (oldingi: 17/17, 12/12) — simulyatsiya |
| Brauzerda haqiqiy offline → online sinxronlash, F5 | **BLOCKED** (G4) |
| Ikki terminal bilan oversell | **NOT TESTED** |
| Realtime yangilanishi | **NOT TESTED** |

## G7. Yakuniy holat: **BLOCKED**
Hal bo‘lganlar: PostgreSQL 17 migratsiya testi (idempotentlik, qoldiq saqlanishi) va DB RPC xatti-harakati — PASS.
Qolgan to‘siqlar (kod xatosi emas, muhit): (1) autentifikatsiyalangan, Production'ga ulanmagan brauzer muhiti yo‘q — UI va mobil kesilish tekshiruvi bajarilmagan; (2) ikki terminal/Realtime/parallel RPC sinovlari yo‘q.
Release uchun: lokal Supabase'ga yo‘naltirilgan (`VITE_SUPABASE_URL` lokal) dev serverda test foydalanuvchi bilan kirib, F/G ro‘yxatidagi sahifalarni 320–430 px da ko‘rish; yoki foydalanuvchi o‘zi staging/lokal sessiyada kirib berishi.

---

# H. LOKAL SUPABASE ORQALI HAQIQIY LOGIN QILINGAN CHROME AUDITI (2026-12-17, 3-davr)

Kod o‘zgartirilmadi. Commit/push/Production migratsiyasi/Vercel deploy bajarilmadi. `.env.local` o‘zgartirilmadi (`Production` bilan bog‘liq). `.env.test.local` orqali **faqat lokal Supabase** (`http://127.0.0.1:54321`) ishlatildi va Chrome CDP `Fetch` orqali `*supabase.co*` to‘liq bloklandi (`0` ta Production so‘rov).

## H1. Xavfsiz lokal muhit va test ma'lumotlari — **PASS**
- Lokal Supabase (`http://127.0.0.1:54321`, DB `supabase_db_LOYIHA`) ga `20261216010000`, `20261216020000` va `20261217010000` migratsiyalari qo‘llandi (`exit=0`).
- Sintetik test foydalanuvchilari (`owner.audit@savatchi.test`, `employee.audit@savatchi.test`), `audit_store` (`Audit Market`, `food`), gramm (`Kolbasa` 149 000 g @ 1500 g, `Pishloq` 75 200 g @ 1500 g), kg (`Guruch`) va dona (`Olma sharbati...`) mahsulotlari, savdolar, xarajat va pending taklifnoma lokal bazada yaratildi.
- `npx vite --mode test --port 5188` da haqiqiy login (`owner.audit@savatchi.test`) muvaffaqiyatli o‘tdi (`48–50` ta lokal so‘rov `127.0.0.1:54321` ga, `0` ta Production so‘rov).

## H2. Haqiqiy brauzerda sahifalar va UI tekshiruvi
| Tekshirilgan oyna / funksiya | Holat | Dalil |
|---|---|---|
| **Bugungi savdoning to‘liq ma’lumotlari** (`today-modal-sales-list`) | **PASS** | Mahsulot nomlari ko‘rinadi; sotilgan miqdor va sotuvchi ismi yashirilgan (`audit_today_modal.png`) |
| **Sotuvchilar bo‘yicha savdo** (`Sales.jsx` → `SOTILGAN TOVARLAR`) | **FAIL** | Jadvalda `SOTILGAN TOVARLAR` ustunida mahsulot nomlari o‘rniga `—` chiqdi (`audit_sales_sellers.png`). **Sabab:** `src/pages/Sales.jsx:467-474` dagi `sellerStats` `.map()` obyektiga `productNamesSet: data.productNamesSet` qo‘shilmay qolgan |
| **Ombor** (gramm qoldiq ko‘rinishi) | **PASS** | `Kolbasa (gramm)` → `99 dona` + `500 gramm`; `Pishloq (gramm)` → `50 dona` + `200 gramm`; kasr dona (`99,333` / `99,583`) yo‘q |
| **Gramm mahsulot Edit oynasi + Save + F5** | **PASS** | `edit-product-stock-whole-input` = `99`, `edit-product-stock-remainder-grams` = `500`; o‘zgartirishsiz saqlash va `F5` dan keyin ham `99 dona` + `500 gramm` saqlandi (`audit_inventory_edit_gram.png`) |
| **Pochta oynasi** (`MailboxModal`) | **PASS** | Modal ochiladi va `Pochta va Xabarlar` sarlavhasi/tablari to‘g‘ri ko‘rinadi (`audit_mailbox_modal.png`) |
| **Savdo hisoboti va Rentabellik kartasi** (`Reports.jsx`) | **PASS** | `Savdo aylanmasiga nisbatan` matni mavjud, `Sof rentabellik` olib tashlangan |
| **Xodimlar** va **Faoliyat tarixi** sahifalari | **PASS** | Sahifalar ochildi va bo‘sh/xatosiz render bo‘ldi |

## H3. Mobil responsive va mavzular (`320×720`, `360×800`, `390×844`, `430×932`) — **PASS**
- **Savdo hisoboti va Rentabellik kartasi**: `320×720`, `360×800`, `390×844`, `430×932` × 3 tema (`day`, `twilight`, `night`) da `scrollWidth <= innerWidth + 1` (0 gorizontal overflow) va `Savdo aylanmasiga nisbatan` matni kesilmagan (`scrollWidth <= clientWidth + 2`, `audit_mobile_320_reports.png`).
- **Bosh sahifa, Savdo, Ombor, Xodimlar, Faoliyat tarixi**: `320, 360, 390, 430` px kengliklarda `0` ta gorizontal overflow.

## H4. Offline, Outbox, F5, Savdo bekor qilish va Konsol ogohlantirishlari
| Tekshiruv | Holat | Dalil |
|---|---|---|
| **Offline savdo (500 g) → F5 → Online reconnect → Outbox flush** | **PASS** | Lokal Supabase API (`127.0.0.1:54321`) bloklanganda 500 g sotuv Outbox navbatiga tushdi; offline `F5` dan keyin Omborda `99 dona` (`148 500 g`) saqlandi; internet tiklanganda Outbox `0` ga tushdi va lokal DB da `pg1.metadata.stockGrams === 148500` tasdiqlandi |
| **Brauzer konsoli** | **WARN / FAIL** | Uncaught JS exception `0` ta, lekin offline/reconnect/render jarayonida `StoreProvider` (`StoreContext.jsx:570`) da `Warning: Maximum update depth exceeded` konsol xatosi `19` marta qayd etildi |
| **UI orqali savdoni bekor qilish / 2-terminal parallel oversell / Realtime** | **NOT TESTED** | Brauzerda ikki-terminal parallel oversell va jonli Realtime push testi bajarilmadi (server tomoni RPC va unit rollback oldingi G3/F2 bosqichlarida PASS) |

## H5. Yakuniy holat: **BLOCKED (release uchun 2 ta kod tuzatishi zarur)**
Lokal muhit va barcha sahifalar real brauzerda tekshirildi, ammo quyidagi **2 ta aniq kod muammosi** topilgani sababli hozircha release uchun tayyor emas:
1. **`src/pages/Sales.jsx:467-474` (FAIL)**: `sellerStats` `.map()` obyektiga `productNamesSet: data.productNamesSet` qaytarilmagani uchun `Sotuvchilar bo‘yicha savdo` jadvalida `SOTILGAN TOVARLAR` ustuni `—` chiqmoqda.
2. **`src/context/StoreContext.jsx:570` (WARN/FAIL)**: brauzerda `StoreProvider` ichida `Warning: Maximum update depth exceeded` xatosi 19 marta chiqdi (tekshirib tuzatish tavsiya etiladi).

---

# I. OXIRGI 2 TA XATO TUZATILISHI VA YAKUNIY TEKSHIRUV (2026-12-17, 4-davr)

Commit, push, Production Supabase migratsiyasi va Vercel deploy bajarilmadi. `.env*` va `backups/` fayllariga tegilmadi.

## I1. Tuzatilgan 2 ta kod muammosi
1. **`src/pages/Sales.jsx` (`471-qator`, `sellerStats`) — TUZATILDI (PASS):**
   - **Sabab:** `sellerStats` `.map(([name, data], i) => ...)` obyektiga `productNamesSet: data.productNamesSet` qo‘shilmay qolgani uchun `Sotuvchilar bo‘yicha savdo` jadvalida `SOTILGAN TOVARLAR` ustuni `—` ko‘rinishida chiqqan edi.
   - **Tuzatish:** `productNamesSet: data.productNamesSet` maydoni qaytarildi.
   - **Brauzer dalili (`audit_sales_sellers_fixed.png`):**
     - `Audit Owner`: `[Kolbasa (gramm), Olma sharbati uzun nomli mahsulot 1 litr]`
     - `Audit Xodim`: `[Olma sharbati uzun nomli mahsulot 1 litr, Guruch]`
     - Takrorlangan nomlar yo‘q, miqdorlar (`ta`/`dona`/`kg`) ko‘rsatilmagan, `320px` mobil ekranida overflow yo‘q.
2. **`src/context/StoreContext.jsx` (`1191, 1805, 1991–1996, 6011`) va `src/services/mailService.js` (`383`) — TUZATILDI (PASS):**
   - **Asl sabab:** `writeEntityToStorage('employees', ...)` (`1191`), `fetchOwnerEmployeesCloud` (`1805`) va `refreshOwnerTeam` (`6011`) ichida `saveStoreEmployeesToStorage(...)` chaqirilib, sinxron ravishda `savatchi_employees_storage_updated` hodisasi yuborilgan; `StoreContext` ning `handleEmployeesSync` tinglovchisi (`1993`) esa eski qiymat bilan solishtirmasdan `setEmployees(sanitizeStoreEmployees(...))` chaqirib yangi massiv yaratgan, bu esa `useEffect([employees])` -> `persistIfHydrated` -> `writeEntityToStorage` zanjiri orqali cheksiz sikl (`Maximum update depth exceeded`) hosil qilgan.
   - **Tuzatish:** `saveStoreEmployeesToStorage` ga `{ silent = false }` parametri qo‘shildi, `StoreContext` ning ichki saqlash joylarida `{ silent: true }` ishlatildi hamda `handleEmployeesSync` ichida `employeesRef.current` bilan tenglik tekshiruvi qo‘yildi.
   - **Brauzer dalili:** Avvalgi `19` ta (`diag` da `28` ta) `Maximum update depth exceeded` ogohlantirishi **0** taga tushdi. `pageErrors = 0`, no-offline `consoleErrors = 0`.

## I2. Yakuniy lokal Chrome, Regression, Lint va Build natijalari
| Tekshiruv | Natija | Dalil / Izoh |
|---|---|---|
| `Sales.jsx` (`Sotuvchilar bo‘yicha savdo`) | **PASS** | Unikal mahsulot nomlari, miqdorsiz, `320px` da overflow 0 |
| `StoreContext` (`Maximum update depth`) | **PASS** | Console warnings = `0`, JS exceptions = `0` |
| 2-terminalli parallel oversell rollback (`p_over` stock=1) | **PASS** | Terminal A offline sotdi (Outbox), Terminal B local RPC orqali oxirgi 1 donani sotdi -> Terminal A online bo‘lganda server `23514` bilan rad etdi, Terminal A savdosi bekor qilindi, DB `stock = 0` va `sales = 1` saqlandi |
| Offline savdo → F5 → Online Outbox sync | **PASS** | Oldingi H4 da PASS va ushbu tuzatishlardan keyin oversell/online sync bilan tasdiqlandi |
| Realtime push (`pg1` 149000→148500 g RPC dan keyin reloadsiz `Ombor` UI yangilanishi) | **FAIL / Tasdiqlanmadi** | `products` `supabase_realtime` publication da mavjud va DB `pg1` `148500` ga yangilandi, ammo 6.4 s ichida `Ombor` UI reloadsiz yangilanmadi (sababi chuqur tekshirilmadi; kodga tegilmadi) |
| UI orqali savdoni bekor qilish tugmasi | **NOT TESTED** | `src/**/*.jsx` bo‘ylab `cancelSale` UI tugmasi mavjud emas (faqat `StoreContext.cancelSale` va PG17 RPC `pos_cancel_sale_with_stock_rpc` G3 da PASS) |
| Regression testlar (10 ta fayl: `test_selected_fixes_and_sales_math.mjs`, `test_gram_final_verification.mjs`, `test_gram_unit_weight.js`, `test_food_gram_sales.js`, `test_multi_slot_quick_sale.js`, `test_product_promotions.js`, `test_product_discounts.js`, `test_two_way_invitation_delete.cjs`, `test_charts_and_financials.js`, `test_calculation_accuracy_1_0.js`) | **PASS (10/10, exit=0)** | Barchasi oxirgi tahrirlardan keyin o‘tdi |
| `npm.cmd run lint` | **PASS (exit=0)** | 0 errors |
| `npm.cmd run build` | **PASS (6.82s)** | Vite production build muvaffaqiyatli |

---

# J. YAKUNIY AUDIT: REALTIME TUZATILISHI, UI SAVDO BEKOR QILISH, 8 TA LOW VA BARCHA AUDIT TOPILMALARI (2026-12-17, 5-davr)

Commit, GitHub push, Production Supabase migratsiyasi va Vercel deploy bajarilmadi.

## J1. Realtime muammosining aniq sababi va tuzatilishi — **PASS**
- **Tekshiruv:** Avval `diag_realtime.mjs` va `diag_chrome_realtime.mjs` (WebSocket frame kuzatuvi) orqali local Supabase Realtime serveri `postgres_changes` (`UPDATE pg1`) eventini Chrome WebSocket ga **haqiqatan yuborayotgani** tasdiqlandi. Event `StoreContext.jsx` ichida qolib ketayotgani aniqlandi.
- **Asl sabab:**
  1. `StoreContext.jsx:2220` (`switchStore`): foydalanuvchi `StoreTypeSelection` ekranida `"Do‘konga o‘tish"` ni bosganda `selectedStoreId` allaqachon shu do‘kon ID siga teng bo‘lsa ham `switchStore` `loadedStoreIdRef.current = null` qilib tozalagan; `setSelectedStoreId(target.id)` React da no-op bo‘lgani uchun `useEffect` (`1875`) qayta ishlamagan va `loadedStoreIdRef.current` umrbod `null` qolgan. Natijada `1901`-qatordagi `if (activeStoreIdRef.current !== sId || loadedStoreIdRef.current !== sId) return;` barcha kelgan Realtime eventlarni jimgina tashlab yuborgan.
  2. `StoreContext.jsx:1888` (`HYDRATION CONFIRMATION EFFECT`): `DATA ISOLATION EFFECT` (`1644`) 9 ta dependency dan birortasi o‘zgarganda `loadedStoreIdRef.current = null` qilar (`1678`), lekin `1875` faqat `[currentStore?.id, currentUserId]` ga bog‘langan edi.
- **Tuzatish (`src/context/StoreContext.jsx:1888, 2220-2228`):**
  - `1888`: dependency ro‘yxati `DATA ISOLATION EFFECT` bilan bir xil qilindi.
  - `switchStore`: faol do‘kon o‘zi bo‘lsa (`isSameActiveStore`) hydration ref lari (`loadedStoreIdRef` va boshqalar) tozalanmaydigan qilindi.

## J2. Ikki terminalli Realtime testi (Haqiqiy Chrome: Owner ↔ Employee, `test_two_terminal_realtime_and_l6.mjs`) — **PASS**
- **Yo‘nalish 1 (Employee → Owner, F5 siz):**
  - Boshlanishi: `pg1` (`Kolbasa (gramm)`) Owner Omborida `99 dona` + `500 gramm` (`149 000 g`).
  - Terminal B (`employee.audit@savatchi.test`) `Yangi savdo` orqali `500 g` sotdi.
  - Terminal A (`owner.audit@savatchi.test`) Ombori **F5 siz** avtomatik `99 dona` (`500 gramm` yo‘qoldi) ga yangilandi, 1 s kutilganda qayta ayirilmadi (`98 dona` bo‘lib ketmadi), DB `stockGrams === 148500`.
- **Yo‘nalish 2 (Owner → Employee, F5 siz):**
  - Terminal B Ombori (`99 dona`) ochiq turganda Terminal A `500 g` sotdi.
  - Terminal B Ombori **F5 siz** avtomatik `98 dona` + `1 000 gramm` ga yangilandi, 1 s kutilganda o‘zgarmadi, DB `stockGrams === 148000`.
- **Barqarorlik:** Ikkala terminalda ham `Maximum update depth exceeded` = `0`, `pageErrors` = `0`, Production so‘rovlari = `0`.

## J3. Savdoni UI orqali bekor qilish — **NOT IMPLEMENTED**
- `src/` ichidagi barcha `.js` va `.jsx` fayllar qidirib chiqildi (`Sales.jsx`, `SalesPage.jsx`, `Dashboard.jsx`, `ActivityHistory.jsx`, `QuickActionModal.jsx`): savdo tarixi/ro‘yxatida foydalanuvchi bosadigan **"Savdoni bekor qilish"** tugmasi mavjud emas.
- Faqat backend/context darajasida `StoreContext.cancelSale` (`StoreContext.jsx:3174, 5463, 6459`) va `cancelSaleWithStock` RPC (`pos_cancel_sale_with_stock_rpc`) mavjud. Shu bois yangi UI tugmasi qo‘shilmadi va UI testi sifatida ko‘rsatilmadi (`NOT IMPLEMENTED`).
- **Deployga ta’siri:** Agar foydalanuvchilarga interfeysdan turib xato savdoni bekor qilish imkoni zarur bo‘lsa, u hozir UI da yo‘q (alohida kelishilgan UI vazifa sifatida qo‘shilishi kerak); mavjud funksiyalar va hisob-kitoblarga zarar bermaydi.

## J4. Asl auditdagi LOW muammolarning (L1–L7; L8 mavjud emas) alohida tekshiruvi
`SAVATCHI_AUDIT_REPORT.md` to‘liq o‘qildi: asl hisobotda **7 ta LOW** (`L1–L7`, 58–64-qatorlar) qayd etilgan; **L8 asl auditda yo‘q** (yetishmayotgan muammo to‘qilmadi).

| ID | LOW muammo (`SAVATCHI_AUDIT_REPORT.md`) | Fayl / joylashuv | Test usuli va dalil | Natija |
|---|---|---|---|---|
| **L1** | `test_two_way_invitation_delete.cjs` 2 FAIL (`mailService.js:1501-1526` 3s `_lastMailFetchTimes` TTL) | `src/services/mailService.js` | `node test_two_way_invitation_delete.cjs` va `test_low_items.mjs` (**9/9 PASS**) | **PASS** |
| **L2** | `StoreContext.jsx:2884, 2927` (`Number(x) !== undefined` → `qty` `NaN`) | `src/context/StoreContext.jsx:2886, 2929`, `src/utils/financeUtils.js:324` | `test_low_items.mjs` (`NaN` pattern yo‘q + `getSaleFinancials` `total: undefined` -> `cashReceipt: 7500`) | **PASS** |
| **L3** | `qty: 0` serverda `quantity: 1` bo‘lib, F5 dan keyin `fromDBSale` `1` qaytarishi | `src/services/supabaseDataService.js:368-375` | `test_low_items.mjs`: `fromDBSale(toDBSale({ qty: 0 }))` -> `qty === 0` | **PASS** |
| **L4** | `npm run lint` ishlamaydi (`eslint` o‘rnatilmagan) | `package.json`, `eslint.config.js` | `npm.cmd run lint` (**exit=0**, 0 errors; eslatma: testlar/configlar ignored va bir nechta qoidalar o‘chirilgan) | **PASS** |
| **L5** | `server/authServer.js:20` `cors({ origin: true, credentials: true })` | `server/authServer.js:20-40` | `test_low_items.mjs`: `allowedCorsOrigins` allowlist (`savatchi.uz`, `localhost`) va `origin:true` olib tashlangani tekshirildi (`.vercelignore` serverni chiqaradi) | **PASS** |
| **L6** | Mobilda “Boshqalar” tugmasi “BUYURTMALAR” sarlavhasini ochishi | `src/components/Sidebar.jsx:140-143` | `test_two_terminal_realtime_and_l6.mjs` (Chrome `390×844`): `type="button"`, `aria-expanded` `"true"→"false"→"true"`, submenyu yopilib-ochiladi, `Orders` sahifasiga o‘tmaydi (Dashboarddagi “BUYURTMALAR” xulosa kartasi shunchaki Bosh sahifada turadi) | **PASS** |
| **L7** | `public/sw.js` kesh nomi versiyalanmagan (`v1`) | `public/sw.js:3` | `test_low_items.mjs`: `node --check public/sw.js` exit=0, `savatchi-app-shell-v2`, Supabase URL keshi yo‘q | **PASS** |
| **L8** | Asl `SAVATCHI_AUDIT_REPORT.md` da L8 mavjud emas (faqat L1–L7) | — | Asl audit hisobotining 57–65-qatorlari o‘qib tasdiqlandi | **NOT APPLICABLE** |

## J5. Dastlabki HIGH, MEDIUM va LOW audit topilmalarining yakuniy holati
| ID | Daraja | Qisqa tavsif | Holat | Dalil / Izoh |
|---|---|---|---|---|
| **H1** | HIGH | Xodim huquqlari faqat UI da, DB RLS da `is_store_member` (rol tekshirilmaydi; `activities_delete_store_members`) | **FAIL** | Tanlangan tuzatishlar doirasiga kirmagan; DB RLS hali o‘zgartirilmagan (alohida migratsiya + egasi ruxsat qarori kerak) |
| **M1** | MEDIUM | `get_owner_active_store(uuid)` `anon_exec=true` | **FAIL** | Tanlangan tuzatishlar doirasiga kirmagan; DB da `REVOKE EXECUTE FROM anon` qilinmagan |
| **M2** | MEDIUM | `profiles` SELECT `USING (true)` | **FAIL** | Tanlangan tuzatishlar doirasiga kirmagan |
| **M3** | MEDIUM | Terminal xatoda offline oversell savdosi jim yo‘qolishi | **PASS** | `rollbackRejectedSaleState` + 2-terminalli Chrome + PG RPC testi (`stock=0, sales=1`) |
| **M4** | MEDIUM | Outbox flush poygasi (`StoreContext.jsx:1479`) | **PASS** | `while (flushLockRef.current)` qo‘shilgan + PG17 `op_id` idempotency PASS |
| **M5** | MEDIUM | Ijara/Muddatli to‘lovda lokal `stockGrams` yangilanmasligi | **NOT TESTED** | Kodda (`StoreContext.jsx`) `applyGramUnitStockDelta` bilan tuzatildi, lekin Ijara/Muddatli to‘lov gramm oqimi Chrome/unitda alohida sinovdan o‘tkazilmadi |
| **M6** | MEDIUM | Prod 5/5 gramm mahsulotda `metadata.stockGrams` yo‘q | **PASS (tayyor)** | `fromDBProduct` + `20261217010000` SQL migratsiya lokal PG17.12 da 2 marta idempotent PASS (Prod ga hali qo‘llanmagan) |
| **M7** | MEDIUM | Bundle 2.08 MB, `lazy()` yo‘q | **FAIL** | Tanlangan tuzatishlar doirasiga kirmagan (`vite build` 2,082 kB) |
| **M8** | MEDIUM | `npm audit`: 13 ta zaiflik | **FAIL (Qisman: 13→6)** | `npm audit fix` bilan 7 tasi yopildi (0 critical); 6 tasi (`firebase`, `react-router-dom`) major upgrade talab qiladi |
| **M9** | MEDIUM | `test_e2e_employee_browser.js` / `run_all_tests.js` prod URL ga ulanishi | **FAIL** | Tanlangan tuzatishlar doirasiga kirmagan (audit davomida ishga tushirilmadi) |
| **L1–L7** | LOW | L1–L7 (yuqoridagi J4 jadvali) | **PASS (7/7)** | Har biri alohida test bilan tasdiqlandi |
| **L8** | LOW | Asl auditda yo‘q | **NOT APPLICABLE** | L1–L7 jami 7 ta |

## J6. Oxirgi tuzatishlardan keyingi Regression, Lint va Build natijalari
- **`test_low_items.mjs` (L1, L2, L3, L5, L7):** **5/5 PASS** (exit=0).
- **`test_two_terminal_realtime_and_l6.mjs` (Chrome: 2-terminal Realtime ↔ + L6 + 0 MaxDepth warning):** **PASS** (exit=0).
- **12 ta Node regression test fayli (oxirgi `StoreContext.jsx`/`Sales.jsx`/`mailService.js` tahrirlaridan keyin qayta ishga tushirilgan):** **12/12 PASS (exit=0)**:
  1. `test_selected_fixes_and_sales_math.mjs` (17/17 PASS) — 12 ta savdo hisob-kitobi ssenariysi + tanlangan tuzatishlar
  2. `test_gram_final_verification.mjs` (8/8 PASS) — 100 dona+500g, 500g sotish, edit saqlash, 50 dona+200g, F5, bekor qilish
  3. `test_gram_unit_weight.js` (12/12 PASS)
  4. `test_food_gram_sales.js` (6/6 PASS)
  5. `test_multi_slot_quick_sale.js` (11/11 PASS)
  6. `test_product_promotions.js` (12/12 PASS)
  7. `test_product_discounts.js` (6/6 PASS)
  8. `test_two_way_invitation_delete.cjs` (9/9 PASS)
  9. `test_charts_and_financials.js` (8/8 PASS)
  10. `test_calculation_accuracy_1_0.js` (12/12 PASS)
  11. `test_filters_and_restore.js` (PASS, exit=0)
  12. `test_bar_charts.js` (PASS, exit=0)
- **`npm.cmd run lint`:** **PASS** (exit=0, 0 errors).
- **`npm.cmd run build`:** **PASS** (`✓ built in 6.59s`, exit=0).

## J7. Yakuniy xulosa: Production deployga tayyorligi
- **Ushbu release doirasidagi barcha tanlangan tuzatishlar (Gramm/Edit, Sales.jsx, StoreContext loop, Realtime 2-terminal, Outbox/Oversell rollback, Pochta, Mobil wrapping, L1–L7):** **PASS** (faqat **M5** Ijara/Muddatli to‘lov gramm UI oqimi **NOT TESTED**, savdoni UI orqali bekor qilish **NOT IMPLEMENTED**).
- **Butun loyiha xavfsizlik/sifat nuqtai nazaridan:** **TAYYOR EMAS / SHARTLI BLOKLANGAN**, chunki dastlabki auditdagi tanlangan ro‘yxatga kiritilmagan **H1** (xodim RLS huquqlari / `activities_delete_store_members`), **M1** (`get_owner_active_store` anon), **M2** (`profiles` SELECT), **M7** (bundle hajmi), **M8** (6 ta major `npm audit` advisory) va **M9** ochiq qolmoqda; shuningdek, Production deploydan avval `20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql` migratsiyasi Supabase Production ga qo‘llanishi shart.

---

# K. QOLGAN HIGH/MEDIUM MUAMMOLAR VA DEPLOY OLDI YAKUNIY TEKSHIRUV (2026-12-17, 6-davr)

Production Supabase migratsiyasi, `git commit`, `git push` va Vercel deploy bajarilmadi. Barcha yangi tekshiruvlar faqat izolyatsiya qilingan lokal Docker PostgreSQL (`supabase_db_LOYIHA`), lokal Supabase (`http://127.0.0.1:54321`) va Vite test serveri (`http://127.0.0.1:5188`) orqali amalga oshirildi.

## K1. H1 — Xodimlar uchun RLS xavfsizligi (`activities_delete_store_members` va do‘kon jadvallari) — **PASS**
- **Asl sabab:** 11 ta do‘kon jadvalida (`activities`, `sales`, `products`, `product_promotions`, `expenses`, `debts`, `debt_payments`, `orders`, `rentals`, `installment_contracts`, `installment_payments`) barcha RLS siyosatlari (shu jumladan `DELETE` va `activities_delete_store_members` `{public}`) faqat `is_store_member(store_id)` ni tekshirgan; Owner va Employee rollari DB darajasida ajratilmagan edi.
- **O‘zgartirilgan fayllar:** `supabase/migrations/20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql`.
- **Amalga oshirilgan tuzatish:**
  - `public.is_store_owner(check_store_id text)` (`SECURITY DEFINER`, `authenticated`) qo‘shildi (`public.stores.owner_id = auth.uid()`, eski do‘konlar uchun `store_employees` / `staff_invitations` fallback bilan).
  - `activities_delete_store_members` va qolgan 10 ta do‘kon jadvalidagi a’zolar `DELETE` policy lari bekor qilinib, `FOR DELETE TO authenticated USING (public.is_store_owner(store_id))` ga cheklandi.
  - `activities` `SELECT` siyosati `public.is_store_owner(store_id) OR (public.is_store_member(store_id) AND user_id = auth.uid())` ga toraytirildi (xodim egasi yoki boshqa xodimning logini o‘qiy olmaydi).
  - Barcha 9 ta `{public}` rolli do‘kon jadvallarining `SELECT`/`INSERT`/`UPDATE` policy lari `TO authenticated` ga o‘tkazildi; operatsion POS/kassa yozish huquqlari saqlandi.
- **Test usuli va natija:** `node test_h1_m1_m2_rls_security.mjs` (haqiqiy `owner`, `employee`, `outsider` va `anon` JWT lar bilan `http://127.0.0.1:54321/rest/v1/*`): Employee `activities`/`sales`/`expenses` ni o‘chira olmadi (`0` qator), Employee egasining `activities` yozuvini o‘qiy olmadi, Outsider va `anon` kirishlari to‘liq bloklandi, Owner to‘liq boshqaruvni saqladi, Employee savdo/`SELECT` ishladi — **PASS**.
- **Qolgan xavf:** Migratsiya (`20261217020000`) hozircha faqat lokal `supabase_db_LOYIHA` ga qo‘llangan; Production ga qo‘llanmaguncha Production bazasida eski policy lar turadi.

## K2. M1 — `get_owner_active_store` va `anon` RPC ruxsatlari — **PASS**
- **Asl sabab:** Supabase `public` sxemasidagi default function grantlari sabab `REVOKE ... FROM PUBLIC` yetarli bo‘lmagan va 11 ta ichki/POS RPC da (shu jumladan `get_owner_active_store(uuid)` — ichida `auth.uid()` tekshiruvisiz) `anon` roliga `EXECUTE` ochiq qolgan edi.
- **O‘zgartirilgan fayllar:** `supabase/migrations/20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql`.
- **Amalga oshirilgan tuzatish:**
  - `get_owner_active_store(uuid)` ichiga `auth.uid() IS NOT NULL` hamda caller `owner_uuid` o‘zi yoki `store_employees` da `'Faol'` xodimi ekani tekshiruvi qo‘shildi.
  - `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated;` quyidagi barcha ichki/POS/taklif RPC larga qo‘llandi: `get_owner_active_store`, `is_store_member`, `is_store_owner`, `is_store_owner_for_invite`, `accept_staff_invitation_rpc`, `delete_staff_invitation_rpc`, `remove_store_employee_rpc`, `pos_adjust_product_stock_rpc`, `pos_cancel_sale_with_stock_rpc`, `pos_delete_rental_with_stock_rpc`, `pos_installment_contract_op_rpc`, `pos_upsert_product_metadata_preserve_stock_rpc`, `pos_upsert_rental_with_stock_rpc`, `pos_upsert_sale_with_stock_rpc`, `find_profile_by_identifier_rpc`.
  - Mijoz storefront buyurtmasi uchun `create_public_storefront_order_rpc(text, jsonb)` ataylab `anon, authenticated` da saqlandi.
- **Test usuli va natija:** `pg_proc` priviligiya auditi + `node test_h1_m1_m2_rls_security.mjs`: `anon` `get_owner_active_store`/`pos_*`/`find_profile_by_identifier_rpc` dan `401/403` oldi, `create_public_storefront_order_rpc` esa `anon` uchun ochiq qoldi; `outsider` `NULL` oldi; `employee` va `owner` `'audit_store'` ni oldi — **PASS**.
- **Qolgan xavf:** Migratsiya Production bazasiga hali qo‘llanmagan.

## K3. M2 — `profiles` `SELECT USING (true)` siyosatini yopish — **PASS**
- **Asl sabab:** `"Authenticated users can search profiles"` siyosati `USING (true)` bo‘lgani uchun istalgan autentifikatsiyalangan foydalanuvchi barcha profillarni (shu jumladan `active_store_id`) to‘liq o‘qiy olardi.
- **O‘zgartirilgan fayllar:** `supabase/migrations/20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql`, `src/services/accountService.js`.
- **Amalga oshirilgan tuzatish:**
  - `profiles` da ochiq `"Authenticated users can search profiles"` olib tashlanib, `"Users can view own or team profiles"` (faqat o‘zi, o‘z do‘kon jamoasi/egasi/hamkasblari va `Kutilmoqda` taklif ishtirokchilari) bilan almashtirildi.
  - Xodim qidirish uchun aniq moslikda ishlaydigan va `active_store_id` ni qaytarmaydigan `public.find_profile_by_identifier_rpc(p_identifier text)` (`SECURITY DEFINER`, `authenticated`) qo‘shildi; `findAccountByIdentifierAsync` avval shu RPC ni chaqiradi (migratsiyasiz muhit uchun fallback saqlangan).
- **Test usuli va natija:** `node test_h1_m1_m2_rls_security.mjs`: `outsider` va `owner` `profiles` `SELECT` da begona foydalanuvchini ko‘rmadi, `'outsider'` qisqa so‘rov `0` ta qaytaradi, aniq email va telefon raqami `find_profile_by_identifier_rpc` orqali `active_store_id` siz topildi — **PASS**.
- **Qolgan xavf:** Migratsiya Production bazasiga hali qo‘llanmagan.

## K4. M5 — Ijara va Muddatli to‘lov gramm oqimi (Lokal Chrome + DB) — **PASS**
- **Asl sabab va topilgan kamchiliklar:** `StoreContext.jsx` da `addRental` va `updateRentalStatus` (`return`) `stockUpdates` ichida `deltaGrams`/`newStockGrams` bermas edi; `updateRentalStatus` (`Qaytarilgan -> Faol`), `deleteRental` va `restoreInstallmentContract` esa `applyGramUnitStockDelta` o‘rniga oddiy `oldStock ± qty` ishlatgani uchun lokal `stockGrams` sinxronligini yo‘qotardi.
- **O‘zgartirilgan fayllar:** `src/context/StoreContext.jsx` (`addRental`, `updateRentalStatus`, `deleteRental`, `restoreInstallmentContract`).
- **Amalga oshirilgan tuzatish:** Yuqoridagi barcha ijara/muddatli to‘lov ombor amallariga `isGramUnit` tekshiruvi, `applyGramUnitStockDelta` hamda `deltaGrams`/`newStockGrams` payload maydonlari qo‘shildi.
- **Test usuli va natija:**
  - Lokal Chrome (`http://127.0.0.1:5188`) + lokal Supabase (`127.0.0.1:54321`, `'phone'` turidagi test do‘koni, `M5 Kumush Zanjir`, `unit: 'gramm'`, `unitWeightGrams: 1500`, boshlang‘ich `stock = 10`, `stockGrams = 15000`):
    1. Ijara yaratish (1 dona = 1500g) → DB `stock = 9, stockGrams = 13500`, F5 va Ombor UI `9 dona`.
    2. Ijara qaytarish (`Qaytarilgan`) → DB `stock = 10, stockGrams = 15000`.
    3. Muddatli to‘lov shartnomasi (2 dona = 3000g) → DB `stock = 8, stockGrams = 12000`.
    4. Muddatli to‘lov qabuli (50 000 so‘m) → qoldiq o‘zgarmadi (`stock = 8, stockGrams = 12000`).
    5. F5 + Shartnomani omborga qaytarib bekor qilish → DB `stock = 10, stockGrams = 15000`.
    6. Offline ijara (1 dona = 1500g) → F5 (Ombor `9 dona` saqlandi) → Online sync → DB `stock = 9, stockGrams = 13500` (ikki marta ayrilmadi).
  - Unit regressionlar: `node test_rentals.js` (**5/5 PASS**), `node test_installments.js` (**10/10 PASS**).
- **Qolgan xavf:** Minimal (`updateRentalStatus` qayta ochish / `deleteRental` / `restoreInstallmentContract` `applyGramUnitStockDelta` mantiqi kodda tuzatildi va asosiy oqim Chrome da tasdiqlandi).

## K5. M7 — Bundle hajmi optimizatsiyasi — **PASS**
- **Asl sabab:** `src/App.jsx` da barcha Admin va Storefront sahifalari statik import qilingan, `vite.config.js` da esa `manualChunks` bo‘lmagani sabab yagona `2,082.25 kB` (gzip `513.46 kB`) chunk hosil bo‘lgan edi.
- **O‘zgartirilgan fayllar:** `src/App.jsx`, `vite.config.js`.
- **Amalga oshirilgan tuzatish:**
  - `src/App.jsx`: Admin (`Login`, `StoreTypeSelection`, `Dashboard`, `Sales`, `Inventory`, `Debts`, `Rentals`, `Installments`, `Reports`, `Orders`, `Employees`, `ActivityHistory`, `Expenses`) va barcha Storefront sahifalari `React.lazy()` + `React.Suspense` ga o‘tkazildi (`lazyNamed` helper bilan).
  - `vite.config.js`: `manualChunks` (`react-vendor`, `supabase-vendor`, `firebase-vendor`, `charts-vendor`, `icons-vendor`) qo‘shildi.
- **Test usuli va natija (`npm.cmd run build`):** Asosiy kirish chunk `index-*.js` **2,082.25 kB (gzip 513.46 kB) → 550.21 kB (gzip 152.41 kB)** gacha kamaydi (**−73.6% raw / −70.3% gzip**); `charts-vendor` (`421.66 kB` / gzip `113.83 kB`), `supabase-vendor` (`226.69 kB` / gzip `58.83 kB`), `react-vendor` (`165.02 kB` / gzip `53.90 kB`), `icons-vendor` (`44.07 kB` / gzip `8.56 kB`) va alohida sahifa chunklariga ajraldi. Build muvaffaqiyatli (`✓ built in 5.99s`, exit=0).
- **Qolgan xavf:** `index-*.js` hali ham 550.21 kB (500 kB Rollup ogohlantirish chegarasidan bir oz yuqori, chunki `StoreContext` + `firebase/auth` asosiy kontekstda qoladi), lekin gzip hajmi 152.41 kB va funksiya/dizayn o‘zgarmadi.

## K6. M8 — `npm audit` qolgan 6 ta zaiflik tahlili — **PASS (hujjatlashtirildi / xavfsiz qoldirildi)**
- **Tekshiruv (`npm.cmd audit --json`):** Jami **6 ta** advisory (`0 critical`, `5 high`, `1 moderate`). Barcha non-breaking patch/minor yangilanishlar (13 → 6) avvalroq bajarilgan; qolgan 6 tasi faqat breaking major versiya (`--force`) talab qiladi:
  1. `firebase` (`^12.19.0`), `@firebase/firestore`, `@firebase/firestore-compat`, `@grpc/grpc-js` (4 ta **high**, `GHSA-m9gg-hp2v-232j`, `GHSA-f596-whhp-79r4`; yechim: `firebase@13.5.1` major): `src/firebase/firebase.js` faqat `firebase/app` va `firebase/auth` ishlatadi, Firestore/gRPC ishlatilmaydi — Savatchiga **real ta’siri yo‘q**.
  2. `react-router` (1 ta **high**: `GHSA-wrjc-x8rr-h8h6`, `GHSA-337j-9hxr-rhxg`, `GHSA-7m2v-44vx-v55w`, `GHSA-x8j4-g9rr-8j87`) va `react-router-dom` (`^6.28.1`, 1 ta **moderate**; yechim: `react-router-dom@7.18.8` major): Savatchi faqat client-side `BrowserRouter` SPA bo‘lib, React Router SSR data/action hydration ishlatmaydi — v7 major migratsiyasi ushbu bosqichda maqsadga muvofiq emas.
- **Qolgan xavf:** Keyingi alohida sprintda `react-router-dom` v7 va `firebase` v13 ga regression testli rejali yangilanish qilinishi mumkin.

## K7. M9 — `run_all_tests.js` va `test_e2e_employee_browser.js` Production himoyasi — **PASS**
- **Asl sabab:** `test_e2e_employee_browser.js` da `https://rzrrvodiegjfwtebxxvo.supabase.co` URL va kaliti hardcoded edi; `run_all_tests.js` esa jonli/brauzer E2E fayllarini ham avtomatik ishga tushirib yuborar edi.
- **O‘zgartirilgan fayllar:** `scripts/testSafetyGuard.js` (yangi), `run_all_tests.js`, `test_e2e_employee_browser.js`, `test_m9_production_guard.mjs` (yangi).
- **Amalga oshirilgan tuzatish:**
  - `test_e2e_employee_browser.js` dan hardcoded Production URL/kalit olib tashlanib, faqat `SAVATCHI_TEST_SUPABASE_URL` / `.env.test.local` (`localhost`/`127.0.0.1`) qabul qilinadigan va Production URL da `[SAFETY BLOCK]` bilan to‘xtaydigan qilindi.
  - `run_all_tests.js` Production env aniqlansa darhol to‘xtaydi, bola jarayonlarga sanitizatsiyalangan env (`VITE_SUPABASE_*` va `SUPABASE_*` tozalangan) uzatadi va brauzer/jonli E2E skriptlarni (`test_e2e_employee_browser.js`, `test_browser_live.js`, `test_same_browser_workflow.js`, `test_search_exact.js`, `test_search_robust.js`, `test_undo_delete_feature.js`, `test_local_postgresql_harness.js`) odatiy rejimdan chiqaradi (`ALLOW_LIVE_E2E=1` siz ishlamaydi).
- **Test usuli va natija:** `node test_m9_production_guard.mjs` (**PASS**, exit=0 — Production `VITE_SUPABASE_URL`/`SAVATCHI_TEST_SUPABASE_URL` berilganda ikkala runner ham exit `!= 0` bilan to‘xtashi tasdiqlandi).

## K8. Savdoni UI orqali bekor qilish — **NOT IMPLEMENTED (UI) / PASS (Backend)**
- `src/` dagi barcha UI komponentlarida (`Sales.jsx`, `SalesPage.jsx`, `Dashboard.jsx`, `ActivityHistory.jsx`, `QuickActionModal.jsx`) savdoni bekor qilish tugmasi yo‘q (`NOT IMPLEMENTED`; yangi UI tugma qo‘shilmadi).
- Backend darajasida `StoreContext.cancelSale` (`StoreContext.jsx:3180, 5525, 6521`) va `pos_cancel_sale_with_stock_rpc` (`supabaseDataService.js:1477`) mavjudligi hamda M1 dan keyin `authenticated` Owner chaqira olishi / `anon` bloklanishi `test_h1_m1_m2_rls_security.mjs` va `test_selected_fixes_and_sales_math.mjs` bilan tasdiqlandi.

## K9. Yakuniy qayta testlar jamlanmasi (oxirgi tahrirlardan keyin)
- **`test_h1_m1_m2_rls_security.mjs` (RLS H1/M1/M2 + `pos_cancel_sale_with_stock_rpc`):** **PASS** (exit=0).
- **`test_m9_production_guard.mjs` (M9 Production guard):** **PASS** (exit=0).
- **`test_m5_rentals_installments_chrome.mjs` (M5 Chrome Ijara/Muddatli to‘lov + Offline/F5):** **PASS** (`M5-A1..M5-C`, exit=0).
- **`test_two_terminal_realtime_and_l6.mjs` (Chrome 2-terminal Realtime ↔ + L6):** **PASS** (exit=0).
- **`test_low_items.mjs` (L1, L2, L3, L5, L7):** **PASS** (5/5, exit=0).
- **12 ta Node + 5 ta Qo‘shimcha Regression To‘plami (exit=0):**
  - `test_gram_unit_weight.js` (12/12 PASS), `test_food_gram_sales.js` (6/6 PASS), `test_multi_slot_quick_sale.js` (11/11 PASS), `test_product_promotions.js` (12/12 PASS), `test_product_discounts.js` (6/6 PASS), `test_two_way_invitation_delete.cjs` (9/9 PASS), `test_charts_and_financials.js` (8/8 PASS), `test_calculation_accuracy_1_0.js` (12/12 PASS), `test_filters_and_restore.js` (6/6 PASS), `test_bar_charts.js` (8/8 PASS), `test_selected_fixes_and_sales_math.mjs` (17/17 PASS), `test_gram_final_verification.mjs` (8/8 PASS), `test_rentals.js` (5/5 PASS), `test_installments.js` (10/10 PASS), `test_roles.js` (8/8 PASS), `test_seller_routes_protection.js` (26/26 PASS), `test_sql_migration_static.js` (10/10 PASS).
- **`node run_all_tests.js`:** **45 fayldan 36 fayl `[PASS]` (402 tekshiruvdan 394 PASS, 8 FAIL)**; 9 ta eski SQL test (`test_20261110_products_realtime.js`, `test_94_accounts_and_8_migrations_audit.js`, `test_cloud_crud_integration.js`, `test_owner_wide_staffing_2_0.js`, `test_phase1_database_rpc.js`, `test_phase1_store_sync_comprehensive.js`, `test_security_owner_wide_2_2.js`, `test_sql_invite_and_removal_20261127.js`, `test_sql_two_way_invitation_delete_20261129.js`) alohida PostgreSQL (`127.0.0.1:55432`) serveri yo‘qligi sabab fail berdi (`test_cloud_crud_integration.js` ichki `11/11 PASS` ko‘rsatib, PG ulanishida exit=1 qaytardi). Shuningdek `test_undo_delete.cjs` lokal Chrome `--remote-debugging-port` kutgani sabab mustaqil run da **FAIL / NOT TESTED** bo‘ldi (Chrome E2E uning o‘rniga `test_m5_*` va `test_two_terminal_realtime_and_l6.mjs` orqali bajarildi).
- **`npm.cmd run lint`:** **PASS** (exit=0, 0 xato).
- **`npm.cmd run build`:** **PASS** (`✓ built in 5.99s`, asosiy `index` chunk `550.21 kB` / gzip `152.41 kB`).

## K10. Production deployga tayyorlik xulosasi
- **Lokal kod va migratsiyalar holati:** **PRODUCTION DEPLOYGA TAYYOR (SHARTLI)** — barcha H1, M1, M2, M3, M4, M5, M6, M7, M8 (tahlil), M9 va L1–L7 muammolari lokal muhitda yopildi va real PG/Chrome testlari bilan tasdiqlandi.
- **Deploydan oldingi majburiy shartlar (hozircha bajarilmagan):**
  1. `supabase/migrations/20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql` va `supabase/migrations/20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql` migratsiyalarini **kod deployidan oldin yoki birga** Supabase Production (`rzrrvodiegjfwtebxxvo`) ga qo‘llash.
  2. Git commit/push va Vercel Production deploy (`savatchi.uz`) ni migratsiyalardan keyin bajarish.
  3. Eslatma: UI da **"Savdoni bekor qilish"** tugmasi hali implement qilinmagan (`NOT IMPLEMENTED`); agar release dan oldin shart bo‘lsa alohida vazifada qo‘shilishi kerak.

---

# L. YAKUNIY AUDIT, SQL TESTLAR, CHROME E2E VA SAVDO TUZATISHLARI (2026-12-17, 7-davr)

Barcha tekshiruvlar faqat izolyatsiya qilingan lokal muhitda (`supabase_db_LOYIHA` PostgreSQL 17.6 port `54322`, lokal Supabase `http://127.0.0.1:54321`, Vite `--mode test` `http://127.0.0.1:5188`) bajarildi. **Git commit/push, Supabase Production migratsiyasi va Vercel Production deploy qilinmadi.**

## L1. 9 ta SQL test va oldingi “8 FAIL” nomuvofiqligi tahlili — **PASS (PG `54322`)**
- **Oldingi 9 vs 8 nomuvofiqligining sababi:**
  - `run_all_tests.js` odatiy ishga tushirishda (2412-qadam, `PGPORT` berilmagan holat) jami **45** fayldan **36** tasi `[PASS]` va **9** tasi `[FAIL]` statusini olgan; biroq xulosa satrida `Total Failed: 8` ko‘rsatilgan edi.
  - Sababi: `test_cloud_crud_integration.js` fayli chiqish kodini `1` (PG `55432` ulanish xatosi) bilan yakunlab `[FAIL]` statusini olgan bo‘lsa-da, ichki logida `Pass: 11 | Fail: 0` qayd etilgani uchun `run_all_tests.js` aggregatori uning `failed` hisobini `0` deb qo‘shgan; qolgan **8 ta** SQL fayl esa `Fail: 1` bilan yakunlangan (`8 × 1 = 8`).
- **Haqiqiy sabab (kod emas, test muhiti):** Barcha 9 ta SQL test skripti `C:\Program Files\PostgreSQL\18\bin\psql.exe` orqali `process.env.PGPORT || '55432'` portiga ulanishni kutadi. Lokal Docker PostgreSQL (`supabase_db_LOYIHA`) esa **`54322`** portida ishlaydi (`55432` da server yo‘q).
- **`PGPORT=54322` bilan haqiqiy lokal PostgreSQL da har bir test natijasi (`run_all_tests.js` va alohida ishga tushirish):**
  1. `test_20261110_products_realtime.js` — **PASS** (`8/8`, `exit=0`).
  2. `test_94_accounts_and_8_migrations_audit.js` — **PASS** (`19/19`, `exit=0`).
  3. `test_cloud_crud_integration.js` — **PASS** (`21/21`, `exit=0`).
  4. `test_owner_wide_staffing_2_0.js` — **PASS** (`27/27`, `exit=0`).
  5. `test_phase1_database_rpc.js` — **PASS** (`7/7`, `exit=0`).
  6. `test_phase1_store_sync_comprehensive.js` — **PASS** (`9/9`, `exit=0`).
  7. `test_security_owner_wide_2_2.js` — **PASS** (`12/12`, `exit=0`).
  8. `test_sql_invite_and_removal_20261127.js` — **PASS** (`16/16`, `exit=0`).
  9. `test_sql_two_way_invitation_delete_20261129.js` — **PASS** (`21/21`, `exit=0`).
- **Umumiy `run_all_tests.js` (`PGPORT=54322`):** **45 / 45 fayl PASS**, **445 / 445 tekshiruv PASS**, **0 FAIL**, **0 SKIP** (`exit=0`, `37s`).

## L2. `test_undo_delete.cjs` va haqiqiy Chrome Undo Delete tekshiruvi
- **`test_undo_delete.cjs` natijasi — FAIL (eskirgan / test skripti xatosi):**
  - Chrome `--remote-debugging-port=9222` bilan lokal `--mode test` (`127.0.0.1:5188`) ga ulanganda `✅ Chrome CDP ga ulandi (port: 9222)` chiqdi, lekin skript **25 s da timeout (`EXIT: null`)** bilan to‘xtadi.
  - **Aniq sabablari:**
    1. `test_undo_delete.cjs:40` da CDP JSON-RPC `id` sifatida `Date.now() + Math.floor(Math.random() * 1e6)` (`~1.797 × 10^12`) yuboriladi — Chrome CDP 32-bit signed integer (`<= 2 147 483 647`) kutgani uchun `Page.navigate` javobi qaytmay qotib qoladi.
    2. Bundan tashqari, testning davomi (`128–158`-qatorlar) hozirgi cloud-backed `StoreContext` o‘rniga eski `localStorage` (`_products_`) inyektsiyasiga va eski sidebar nomiga (`'Mahsulot'`/`'Inventar'` — hozir `'Ombor'`) tayangan. (`test_undo_delete.cjs` ga faqat xavfsiz `TEST_BASE_URL` env qo‘llab-quvvatlovi qo‘shildi, Production `localhost:3000` ga yozmaslik uchun.)
- **Haqiqiy Chrome + DB + F5 Undo Delete tekshiruvi (`verify_remaining_chrome_flows.mjs`, Part 1) — PASS:**
  1. `audit_store` dagi `'Undo Sinov Olma'` mahsulotini Chrome da (`Ombor`) o‘chirish tugmasi bilan o‘chirib, 5 s ichida ko‘k **`"Bekor qilish"`** bosilganda mahsulot tiklandi va **F5** dan keyin ham UI hamda `public.products` (`count = 1`) da saqlandi.
  2. Qayta o‘chirilib 5 s kutilganda UI va `public.products` (`count = 0`) dan o‘chirildi va **F5** dan keyin ham qayta chiqmadi.

## L3. M8 — `npm audit` qolgan 6 ta zaiflik tahlili — **OPEN / DEFERRED**
`npm.cmd audit --json`: **6 ta advisory** (`0 critical`, `5 high`, `1 moderate`). Barchasi non-breaking patch bilan yopilmaydi (`npm audit fix --force` ataylab ishlatilmadi):

| Paket | Versiya / Diapazon | Severity | Dependency zanjiri | Savatchi kodida ishlatilishi & real ta’siri | Yangilash holati | Holat |
|---|---|---|---|---|---|---|
| `@grpc/grpc-js` | `<=1.13.5` | **High** | `firebase` → `@firebase/firestore` → `@grpc/grpc-js` | `src/firebase/firebase.js` faqat `firebase/app` va `firebase/auth` ni import qiladi; **Firestore/gRPC umuman ishlatilmaydi** va Vite prod bundle ga kirmaydi (`GHSA-m9gg-hp2v-232j`, `GHSA-f596-whhp-79r4`). Real xavf **yo‘q**. | `firebase@13.5.1` (major) kerak | **DEFERRED** |
| `@firebase/firestore` | `3.8.0 - 4.20.0` | **High** | `firebase` → `@firebase/firestore` | Yuqoridagi bilan bir xil — Firestore chaqirilmaydi. | `firebase@13.5.1` (major) kerak | **DEFERRED** |
| `@firebase/firestore-compat` | `0.3.0 - 0.4.18` | **High** | `firebase` → `@firebase/firestore-compat` | Firestore-compat ishlatilmaydi. | `firebase@13.5.1` (major) kerak | **DEFERRED** |
| `firebase` | `^12.19.0` | **High** | to‘g‘ridan-to‘g‘ri (`package.json`) | Transitive Firestore zaifligi; `AuthContext.jsx` da import ham qilinmagan (tree-shaken). | `firebase@13.5.1` (major) kerak | **DEFERRED** |
| `react-router` | `6.0.0 - 7.18.2` | **High** | `react-router-dom` → `react-router` | `GHSA-wrjc-x8rr-h8h6`, `GHSA-337j-9hxr-rhxg`, `GHSA-7m2v-44vx-v55w`, `GHSA-x8j4-g9rr-8j87` (SSR hydration/redirect/ReDoS). Savatchi sof client-side SPA (`BrowserRouter`), SSR ishlatmaydi; shunga qaramay v6 bo‘yicha ochiq advisory sifatida qoladi. | `react-router-dom@7.18.8` (major v7 migratsiyasi) kerak | **OPEN / DEFERRED** |
| `react-router-dom` | `^6.28.1` | **Moderate** | to‘g‘ridan-to‘g‘ri (`package.json`) | Yuqoridagi `react-router` zanjiri orqali. | `react-router-dom@7.18.8` (major) kerak | **OPEN / DEFERRED** |

## L4. M7 — Bundle hajmi tahlili va qo‘shimcha optimizatsiya — **PASS**
- **Oldingi bosqichlardan solishtirma:**
  - Boshlang‘ich baseline: **`2,082.25 kB` (gzip `513.46 kB`)**.
  - 6-davr (`550.21 kB` / gzip `152.41 kB`) tahlili: Rollup modul tahlilida asosiy `index` chunk tarkibidagi eng yirik qismlar `StoreContext.jsx` (`247.6 KB` raw), `supabaseDataService.js` (`64.6 KB`), `mailService.js` (`62.4 KB`), `LanguageContext.jsx` (`57.7 KB`), `financeUtils.js` (`47.4 KB`), `DashboardHeader.jsx` (`41.2 KB`), shuningdek uning ichidagi shartli modallar (`HelpModal.jsx` `37.8 KB`, `MailboxModal.jsx` `29.6 KB`, `SettingsModal`, `CreateStoreModal`) hamda Storefront komponentlari (`Header.jsx` `21.3 KB`, `CheckoutModal`, `CartDrawer`, `ProductModal`, `Toast`) ekani aniqlandi.
- **Kichik va xavfsiz optimizatsiya (`src/App.jsx`, `src/components/DashboardHeader.jsx`, `vite.config.js`):**
  - `src/App.jsx`: Storefront shell komponentlari (`Header`, `CartDrawer`, `CheckoutModal`, `ProductModal`, `ToastContainer`) `React.lazy()` + `Suspense` ga olindi.
  - `src/components/DashboardHeader.jsx`: 4 ta shartli modal (`SettingsModal`, `MailboxModal`, `HelpModal`, `CreateStoreModal`) faqat `isOpen` bo‘lganda `React.lazy()` + `Suspense` orqali yuklanadigan qilindi.
  - `vite.config.js`: Windows yo‘l ajratgichi (`\\` → `/`) normallashtirildi (`firebase` bundle ga kirmagani ham tasdiqlandi).
- **Yangi build natijasi (`npm.cmd run build`):**
  - Asosiy kirish chunk `index-CalODyWL.js`: **`447.44 kB` (gzip `128.34 kB`)** (oldingi `550.21 kB` dan yana **−102.77 kB / −24.07 kB gzip**; dastlabki `2,082.25 kB` dan esa **−78.5% raw / −75.0% gzip**).
  - Rollup `> 500 kB` ogohlantirishi **butunlay yo‘qoldi**.
  - Vendor chunklar: `charts-vendor` (`421.66 kB`), `supabase-vendor` (`226.69 kB`), `react-vendor` (`165.02 kB`), `icons-vendor` (`44.07 kB`).

## L5. H1, M1, M2 RLS migratsiyasidan keyingi funksional Chrome + JWT testlari — **PASS**
- **Real Chrome E2E (`verify_remaining_chrome_flows.mjs`, Part 2):**
  - Owner **Faoliyat tarixi** (`/dashboard?tab=history`) da ham Owner (`Owner Audit`), ham Employee (`Employee Audit`) faoliyat loglarini ko‘ra oldi.
  - Owner **Xodimlar** (`/dashboard?tab=staff`) da tashqi foydalanuvchini (`outsider.rls.chrome@savatchi.test`) qidirganda haqiqiy HTTP `POST /rest/v1/rpc/find_profile_by_identifier_rpc` (`200`) so‘rovi ishladi va taklif yuborildi (`staff_invitations`: `Kutilmoqda`).
  - Tashqi foydalanuvchi tizimga kirib **Pochta** (`MailboxModal` → `"Taklifni qabul qilish"`) orqali taklifni qabul qildi (`store_employees.status = 'Faol'`), do‘kon omborini ko‘ra oldi, lekin Owner sahifasi `/dashboard?tab=history` dan bloklandi.
- **PostgreSQL + JWT RLS test (`node test_h1_m1_m2_rls_security.mjs`):** Owner, Employee, Outsider va Anon JWT lar bilan barcha ruxsatlar (`activities` delete/select izolyatsiyasi, `get_owner_active_store` anon bloklash, `profiles` team scoping, `find_profile_by_identifier_rpc` `active_store_id` siz qidiruv) qayta **PASS**.

## L6. Savdoni UI orqali bekor qilish — **NOT IMPLEMENTED (UI) / PASS (Backend)**
- `src/` ichidagi hech bir sahifa/modalda foydalanuvchi bosadigan **"Savdoni bekor qilish"** UI tugmasi mavjud emas (**`NOT IMPLEMENTED`**).
- Backend RPC tekshiruvi (`verify_cancel_sale_rpc_pg.mjs`, lokal PostgreSQL + JWT):
  - `StoreContext.cancelSale` → `supabaseDataService.cancelSaleWithStock` → `pos_cancel_sale_with_stock_rpc` chaqiruvida `audit_store`/`pg1` qoldig‘i aniq `+500 g` (`148500 g → 149000 g`) tiklandi va savdo yozuvi `public.sales` dan atomik o‘chirildi (`ok: true, already_cancelled: false, restored: true`).
  - Ikkinchi marta (hatto yangi `p_op_id` bilan) qayta bekor qilinganda `{ ok: true, already_cancelled: true, restored: false }` qaytdi va qoldiq **ikki marta oshmadi** (`149000 g` saqlandi).

## L7 & L8. Savdo sahifasidagi ikkita o‘zgarish — **PASS**
- **O‘zgartirilgan fayllar:** [financeUtils.js](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/utils/financeUtils.js) (`resolveTopProductDisplayUnit`, `formatTopProductQuantity`), [Sales.jsx](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/pages/Sales.jsx).
- **1. «Eng ko‘p sotilgan tovarlar» miqdor birligi:**
  - `kg` / weighted → faqat **`kg`** (masalan: `0,909 kg`).
  - `gramm` (`isGramUnitSale` yoki `gramm`/`gram`/`gr`/`g`) → faqat **`gramm`** (`soldGrams` dan, dona ga aylantirilmaydi, masalan: `1000 gramm`).
  - Qolgan barcha birliklar (`dona`, `quti`, `blok`, `litr` va h.k.) → **`dona`** (masalan: `5 dona`).
  - Legacy yozuvlarda `unit` bo‘lmaganda `products` katalogidan (`productByIdMap`/`productByNameMap`) birlik aniqlanadi; savdo summasi va top-5 reyting tartibi o‘zgarmadi.
- **2. «Sotuvchilar bo‘yicha savdo» → «Sotilgan tovarlar» (`N ta tur`):**
  - `sellerStats` har bir sotuvchi bo‘yicha avval `productId` (`product_id`, yo‘q bo‘lsa katalog/nom) bo‘yicha noyob mahsulot kalitlarini `productNamesSet` da jamlab `uniqueProductCount` ni hisoblaydi (bonus `isBonus: true` satrlari qo‘shilmaydi).
  - Desktop jadval va mobil kartalarda nomlar/miqdorlar o‘rniga faqat **`${seller.uniqueProductCount} ta tur`** (masalan: `1 ta tur`, `3 ta tur`) ko‘rsatiladi.
- **Chrome + DB + F5 + Mobil (`verify_sales_chrome.mjs`) va Unit (`test_sales_top_and_seller_types.mjs`) natijalari — PASS:**
  - Real POS savdolari: Owner `S9 Qizil Olma` (`kg`) dan 2 marta (`400 g + 509 g`), Employee 3 xil mahsulot (`S9 Sariq Pishloq` `1000 g`, `S9 Shokolad Quti` `5 quti`, `S9 Issiq Non` `3 dona`) sotdi.
  - Owner va Employee Chrome sessiyalarida (Desktop `1280×900`, Mobil `390×844` va **F5** dan keyin): **«Eng ko‘p sotilgan tovarlar»** da `0,909 kg`, `1000 gramm` (`dona` siz), `5 dona` (`quti` → `dona`), `3 dona`; **«Sotilgan tovarlar»** ustunida esa Owner `1 ta tur`, Employee `3 ta tur` (nom va miqdorlarsiz) ko‘rindi va DB `public.sales`/`products.metadata.stockGrams` (`14000 g`) bilan to‘liq mos keldi.

## L9. Barcha audit topilmalarining (HIGH / MEDIUM / LOW) joriy holati

| ID | Daraja | Qisqa tavsif | Holat |
|---|---|---|---|
| **H1** | HIGH | Xodim RLS huquqlari / `activities_delete_store_members` | **PASS** (lokal PG + Chrome) |
| **M1** | MEDIUM | `get_owner_active_store` va ichki/POS RPC larda `anon` execute | **PASS** (lokal PG) |
| **M2** | MEDIUM | `profiles` `SELECT USING (true)` + aniq qidiruv RPC | **PASS** (lokal PG + Chrome) |
| **M3** | MEDIUM | Offline oversell silent loss / rollback | **PASS** |
| **M4** | MEDIUM | Outbox flush race / `op_id` idempotency | **PASS** |
| **M5** | MEDIUM | Ijara va Muddatli to‘lov gramm oqimi | **PASS** (Chrome + DB + F5) |
| **M6** | MEDIUM | Eski gramm mahsulotlarda `stockGrams` yo‘qligi (`20261217010000`) | **PASS** (lokal PG; Prod ga qo‘llanishi kutilmoqda) |
| **M7** | MEDIUM | Bundle hajmi (`2,082 kB` → **`447.44 kB`** / gzip `128.34 kB`) | **PASS** |
| **M8** | MEDIUM | `npm audit` 6 ta qolgan major advisory (`firebase`, `react-router-dom`) | **OPEN / DEFERRED** |
| **M9** | MEDIUM | Test runner Production URL himoyasi | **PASS** |
| **L1–L7** | LOW | Auditdagi 7 ta LOW topilma (L8 mavjud emas) | **PASS (7/7)** |
| **UI Cancel** | Qo‘shimcha | Savdo tarixidan UI orqali savdoni bekor qilish tugmasi | **NOT IMPLEMENTED (UI)** / **PASS (Backend RPC)** |

## L10. Yakuniy regression, Chrome, Lint va Build hisobi (oxirgi tahrirlardan keyin)

| Tekshiruv guruhi | Jami fayllar | Jami tekshiruvlar | PASS | FAIL | NOT TESTED / Izoh |
|---|---|---|---|---|---|
| `node run_all_tests.js` (`PGPORT=54322`) | **45** | **445** | **445** | **0** | 0 (`test_*_static/unit` + barcha 9 SQL test PASS) |
| Qo‘shimcha mustaqil Node testlar (`test_sales_top_and_seller_types.mjs` 1, `test_two_way_invitation_delete.cjs` 9, `test_selected_fixes_and_sales_math.mjs` 17, `test_gram_final_verification.mjs` 8, `test_h1_m1_m2_rls_security.mjs` 3 blok, `test_m9_production_guard.mjs` 1, `test_low_items.mjs` 5, `verify_cancel_sale_rpc_pg.mjs` 1) | **8** | **45** | **45** | **0** | Barchasi oxirgi tahrirlardan keyin `exit=0` |
| Chrome E2E (`test_two_terminal_realtime_and_l6.mjs`, `test_m5_rentals_installments_chrome.mjs`, `verify_remaining_chrome_flows.mjs` Part 1–2, `verify_sales_chrome.mjs` Part 3) | **4** | **4 oqim** | **4** | **0** | Real Chrome CDP + lokal Supabase (`54321`) + F5 |
| `test_undo_delete.cjs` (eskirgan skript) | **1** | **1** | **0** | **1** | Test skriptidagi CDP 32-bit `id` va eski selektor/localStorage xatosi (o‘rniga real Chrome Undo PASS) |
| `npm.cmd run lint` (`eslint .`) | — | — | **PASS** | **0** | `exit=0` |
| `npm.cmd run build` (`vite build`) | — | — | **PASS** | **0** | `exit=0`, `5.90s`, asosiy chunk `447.44 kB` / gzip `128.34 kB` |

## L11. Qolgan muammolar va Production deployga tayyorlik xulosasi
- **Hali qolgan masalalar:**
  1. **[MEDIUM / OPEN-DEFERRED] M8 (`npm audit` 6 ta major advisory):** `react-router-dom@7.18.8` va `firebase@13.5.1` (hozircha Firestore/gRPC va SSR ishlatilmagani uchun amaliy ta’siri minimal; alohida sprintda rejalashtirish lozim).
  2. **[INFO / NOT IMPLEMENTED] UI savdo bekor qilish:** Interfeysda tugma yo‘q (`cancelSale` va RPC tayyor).
  3. **[TEST DEBT] `test_undo_delete.cjs`:** Eski CDP `id` (`Date.now()`) va eski selektorlar sabab eskirgan skript fails beradi.
  4. **[DEPLOY PRE-REQUISITE] Pending SQL migratsiyalar:** `20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql` va `20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql` hozircha faqat lokal DB da; Production Supabase (`rzrrvodiegjfwtebxxvo`) ga hali qo‘llanmagan.
- **Production deployga tayyorlik:** **TAYYOR (SHARTLI)** — ilova kodi, Savdo tuzatishlari, RLS migratsiyasi, bundle optimizatsiyasi, lint, build va barcha regression/Chrome/SQL testlari lokal muhitda tasdiqlandi. Production deploy faqat yuqoridagi 2 ta SQL migratsiyani Supabase Production ga qo‘llash sharti bilan amalga oshirilishi kerak (`M8` v7 router migratsiyasi va UI Cancel alohida keyingi vazifa sifatida rejalashtiriladi).


---

# M. `test_undo_delete.cjs` Tuzatish, M8 Chuqur Tahlili va Oxirgi Regression (2026-12-17)

## M1. `test_undo_delete.cjs` Holati va Tuzatilishi (**PASS — 3/3**)
- **Muammo sabablari:**
  1. Eski skriptda CDP JSON-RPC `id` uchun `Date.now() + Math.floor(Math.random() * 1e6)` ishlatilgan (`> 2^31 - 1`), bu esa Chrome CDP kutgan 32-bit integer chegarasidan oshib `Page.navigate` timeoutiga olib kelgan.
  2. Default `BASE_URL = 'http://localhost:3000'` va eski `localStorage` injeksiyasi hamda eskirgan sidebar/tugma selektorlari ishlatilgan.
- **Kiritilgan tuzatishlar ([test_undo_delete.cjs](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/test_undo_delete.cjs)):**
  - `wrapWS` ichida ketma-ket kichik butun sonli `nextId++` (`1 <= id < 2147483647`) va `msg.id` bo‘yicha qat’iy moslashtirish + timeout cleanup joriy qilindi.
  - **M9 xavfsizlik chegarasi:** default `BASE_URL = 'http://127.0.0.1:5188'` (`--mode test`); `savatchi.uz`, `.supabase.co`, `rzrrvodiegjfwtebxxvo`, non-localhost hostlar va `:3000` (`.env.local` band porti) bo‘lsa darhol `exit(1)` bilan to‘xtaydi (`https://savatchi.uz` -> `exit=1`, `http://localhost:3000` -> `exit=1` tasdiqlandi). `.env.test.local` ham Cloud Supabase ga tekshiriladi va Chrome `Fetch.enable` orqali `*supabase.co*`, `*rzrrvodiegjfwtebxxvo*`, `*savatchi.uz*` so‘rovlari bloklanadi.
  - Amaldagi Savatchi UI (`/login`, `/select-store`, `/dashboard?tab=inventory`, `/dashboard?tab=debtors`, `O‘chirish` tasdiq modali, ko‘k `Bekor qilish` Undo tugmasi) va haqiqiy lokal PostgreSQL (`supabase_db_LOYIHA`) tekshiruvlari ulandi. CDP `9222` ochiq bo‘lmasa ham avtomatik headless Chrome ishga tushadi va oxirida tozalanadi.
  - `verify_remaining_chrome_flows.mjs` ham qo‘shimcha mustaqil Chrome Undo + RLS tekshiruvi sifatida saqlandi (o‘chirilmadi).
- **Real Chrome + DB natijasi (`node test_undo_delete.cjs`):**
  - `TEST 1` (Product Undo -> `"Bekor qilish"` -> `Page.reload` F5 -> DB `count = 1`): **PASS**
  - `TEST 2` (Product delete -> `5.9s` kutish -> DB commit `count = 0` -> `Page.reload` F5 da yo‘q): **PASS**
  - `TEST 3` (`Qarzlar` `?tab=debtors` -> Debt delete -> `"Bekor qilish"` -> `Page.reload` F5 -> DB `count = 1`): **PASS**
  - Safety metrikalar: `blockedProdRequests=0`, `localSupabaseResponses=156`, `pageErrors=0` — **`NATIJA: 3 PASS, 0 FAIL` (`exit=0`)**.

## M2. M8 — Qolgan 6 ta `npm audit` Advisory Chuqur Auditi (`OPEN / DEFERRED`)
Oxirgi `npm.cmd audit --json` va `npm.cmd ls` tekshiruvida jami **6 ta** advisory (`0 critical, 5 high, 1 moderate`) qayd etildi. **Muhim:** barcha 6 ta advisory uchun `npm audit` faqat **SemVer Major** yangilanishni taklif qiladi (`firebase@13.5.1` va `react-router-dom@7.18.8`); minor/patch yangilanish mavjud emasligi va majburiy major migratsiyasiz bevosita patch yo‘qligi sababli paketlar o‘zgartirilmadi (`npm audit fix --force` ishlatilmadi).

### A) Firebase / Firestore / gRPC (4 ta `high` advisory — `DEFERRED`)
O‘rnatilgan versiyalar: `firebase@12.19.0` (direct), `@firebase/firestore-compat@0.4.14`, `@firebase/firestore@4.17.2`, `@grpc/grpc-js@1.9.16`. Fix: `firebase@13.5.1` (`isSemVerMajor: true`).

| Advisory Source / GHSA | Paket & Range | Severity | Zanjir | Ekspluatatsiya sharti va Savatchi holati | Holat |
|---|---|---|---|---|---|
| `1240623` (`GHSA-m9gg-hp2v-232j`), `1240625` (`GHSA-f596-whhp-79r4`) | `@grpc/grpc-js` (`<=1.13.5`, `<1.13.6`) | `high` (va `low`) | `firebase -> @firebase/firestore -> @grpc/grpc-js` | Node gRPC TLS `getAuthContext` sertifikat/handler xato matni konfiguratsiyasiga bog‘liq. [src/firebase/firebase.js](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/firebase/firebase.js) faqat `firebase/app` va `firebase/auth` import qiladi; Firestore/gRPC umuman import qilinmaydi; `AuthContext.jsx` Supabase Auth ishlatadi; `dist/assets/*.js` production bundle da `grpc-js`, `getAuthContext`, `@firebase/firestore`, `firebase/auth` qidiruvi **0 ta** natija berdi. | **DEFERRED** |
| Transitive `high` | `@firebase/firestore` (`3.8.0 - 4.20.0`) | `high` | `firebase -> @firebase/firestore` | `@grpc/grpc-js` orqali transitive; production bundle ga kirmaydi. | **DEFERRED** |
| Transitive `high` | `@firebase/firestore-compat` (`0.3.0 - 0.4.18`) | `high` | `firebase -> @firebase/firestore-compat` | `@firebase/firestore` orqali transitive; production bundle ga kirmaydi. | **DEFERRED** |
| Direct wrapper | `firebase` (`12.19.0`, `9.15.0 - 13.4.0`) | `high` | Direct dependency | Faqat transitive Firestore/gRPC sabab belgilangan; runtime bundle ga kirmaydi. | **DEFERRED** |

### B) React Router (1 ta `high` + 1 ta `moderate` advisory — `OPEN / DEFERRED`)
O‘rnatilgan versiyalar: `react-router-dom@6.30.6` (direct, `moderate`), `react-router@6.30.6` (`high`). Fix: `react-router-dom@7.18.8` (`isSemVerMajor: true`).

| Advisory Source / GHSA | Paket & Range | Severity | Shartlar va Savatchi SPAdagi haqiqiy ta’sir tahlili | Holat |
|---|---|---|---|---|
| `1124268` (`GHSA-wrjc-x8rr-h8h6`) | `react-router` (`>=6.0.0 <7.18.0`) | `moderate` | **Open redirect via backslash (`<Link>` / `useNavigate`):** foydalanuvchi kiritgan yoki tekshirilmagan URL `<Link to={...}>` yoki `navigate(...)` ga uzatilsa ishlaydi. Barcha `src/` chaqiruvlari (`DashboardHeader.jsx`, `SellerDashboard.jsx`, `Header.jsx`, `AnalyticsPage.jsx`, `OrdersPage.jsx`, `WishlistPage.jsx`, `App.jsx`) tekshirilganda faqat statik literal/xarita yo‘llari (`/login`, `/dashboard`, `/select-store`, `/store/`, `routeMap[tab]`) berilgani aniqlandi. Shunga qaramay kelajakda dinamik redirect qo‘shilsa xavf tug‘ilishi mumkin. | **OPEN / DEFERRED** |
| `1124272` (`GHSA-337j-9hxr-rhxg`) | `react-router` (`>=6.4.0 <7.18.0`) | `moderate` | **Arbitrary Constructor Injection via `deserializeErrors()`:** React Router SSR/Framework hydration xatolarini deserializatsiya qilishda yuzaga keladi. Savatchi faqat client-side `BrowserRouter` SPA bo‘lib SSR hydration ishlatmaydi. | **DEFERRED** |
| `1251023` (`GHSA-7m2v-44vx-v55w`) | `react-router` (`>=6.4.0 <7.18.3`) | `moderate` | **Open redirect via tab character in `redirect()`:** server `loader`/`action` dagi `redirect()` funksiyasida ishlaydi; Savatchida `redirect()` import qilinmagan va ishlatilmaydi. | **DEFERRED** |
| `1251043` (`GHSA-x8j4-g9rr-8j87`) | `react-router` (`>=6.0.0 <7.18.3`) | **HIGH** | **Polynomial-time ReDoS in `matchPath` and `matchRoutes` trailing-slash handling:** Savatchi `BrowserRouter` + `<Routes>` ishlatgani uchun URL bo‘yicha `matchRoutes` haqiqatdan ham brauzerda ishlaydi. Maxsus uzun/murakkab trailing-slash URL havolasi ochilganda foydalanuvchi brauzer tabida client-side CPU sekinlashuvi/qotishi (ReDoS) yuz berishi mumkin. Bu server/Supabase xavfsizligini yoki `ProtectedRoute` auth himoyasini aylanib o‘tmaydi, lekin `BrowserRouter` ishlatilgani sababli **nol xavf deb yopilmaydi**. Tuzatish uchun rejalashtirilgan `react-router-dom@7.18.8+` major yangilanishi va to‘liq UI regression kerak. | **OPEN / DEFERRED** |

- **M8 qolgan haqiqiy xavf xulosasi:** Backend/Production bundle ga gRPC/Firestore kirmaydi, SSR yo‘q va barcha hozirgi `<Link>`/`navigate` yo‘llari statik; asosiy amaliy `OPEN` topilma — `react-router@6.30.6` dagi client-side `matchRoutes` ReDoS (`GHSA-x8j4-g9rr-8j87`, `high`) bo‘lib, `v7.18.8+` ga alohida major upgrade sprintini talab qiladi.

## M3. Oxirgi Kod Holatida To‘liq Regression Tekshiruvi
| Tekshiruv | Jami | PASS | FAIL | Izoh / Taqqoslash (L10 bilan) |
|---|---|---|---|---|
| `PGPORT=54322 PGPASSWORD=postgres node run_all_tests.js` | 45 fayl / 445 test | **445** | **0** | L10 bilan bir xil 100% PASS |
| `node test_undo_delete.cjs` (yangi tuzatilgan real Chrome CDP) | 3 ssenariy + guard | **3** | **0** | L10 da FAIL (`1`) edi -> tuzatildi va **PASS** |
| `test_two_terminal_realtime_and_l6.mjs` (Chrome 2-terminal + L6) | 4 tekshiruv | **4** | **0** | L10 bilan bir xil PASS (`0` max-depth/pageError/prod req) |
| `test_m5_rentals_installments_chrome.mjs` (Chrome Ijara + Muddatli to‘lov) | 6 tekshiruv | **6** | **0** | L10 bilan bir xil PASS |
| `verify_sales_chrome.mjs` (Chrome Sales 2 talab: Owner+Emp+Desktop+Mobile+F5) | 1 to‘plam | **PASS** | **0** | L10 bilan bir xil PASS (`0,909 kg`, `1000 gramm`, `1 ta tur`, `3 ta tur`) |
| `verify_remaining_chrome_flows.mjs` | Part 1–2 (`§2, §5`) | **PASS** | — | Standalone ishga tushirishda Part 1–2 PASS chiqqach Part 3 (`§9`, oldin `verify_sales_chrome.mjs` da PASS bo‘lgan) da 90s dan oshgani uchun to‘xtatildi; `§2` alohida `test_undo_delete.cjs` da, `§5` Part 2 da va `§9` alohida `verify_sales_chrome.mjs` da PASS. |
| `test_h1_m1_m2_rls_security.mjs` (Owner/Emp/Outsider/Anon RLS) | 3 blok | **3** | **0** | L10 bilan bir xil PASS |
| `test_m9_production_guard.mjs` | 1 to‘plam | **PASS** | **0** | L10 bilan bir xil PASS |
| `test_sales_top_and_seller_types.mjs` | 1 to‘plam | **PASS** | **0** | L10 bilan bir xil PASS |
| `test_low_items.mjs` (L1, L2, L3, L5, L7) | 5 tekshiruv | **5** | **0** | L10 bilan bir xil PASS (L6 Realtime testda, L4 esa `M5` & `gram_final` bilan tasdiqlangan) |
| `test_two_way_invitation_delete.cjs` | 9 tekshiruv | **9** | **0** | L10 bilan bir xil PASS |
| `test_selected_fixes_and_sales_math.mjs` | 17 tekshiruv | **17** | **0** | L10 bilan bir xil PASS |
| `test_gram_final_verification.mjs` | 8 tekshiruv | **8** | **0** | L10 bilan bir xil PASS |
| `verify_cancel_sale_rpc_pg.mjs` (PostgreSQL RPC cancelSale) | 1 tekshiruv | **PASS** | **0** | L10 bilan bir xil PASS (`148500g -> 149000g`, dublikat bloklandi) |
| `npm.cmd run lint` (`eslint .`) | — | **PASS** | **0** | `exit=0` |
| `npm.cmd run build` (`vite build`) | 2321 modul | **PASS** | **0** | `6.04s`, asosiy `index` chunk **`447.44 kB` / gzip `128.34 kB`** |

## M4. Production Deployga Tayyorlik Xulosasi
- **Production deploy holati:** **TAYYOR (SHARTLI)**
  - **Hal qilingan:** `test_undo_delete.cjs` endi real lokal Chrome CDP + PostgreSQL DB + F5 + M9 xavfsizlik chegarasi bilan barqaror **3/3 PASS**. Barcha 45/45 `run_all_tests.js` (445/445), RLS (`H1/M1/M2`), `M5`, Realtime 2-terminal, `Sales.jsx` talablari, `L1–L7`, ESLint va Production Build (`447.44 kB`) hech qanday regressiyasiz PASS.
  - **Shart va ochiq qolgan bandlar:**
    1. Deploy vaqtida 2 ta yangi SQL migratsiya (`20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql` va `20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql`) Supabase Production (`rzrrvodiegjfwtebxxvo`) ga qo‘llanishi shart (hozirgacha Production ga tegilmagan).
    2. **M8 (`OPEN / DEFERRED`):** `react-router-dom@7.18.8` (ayniqsa `GHSA-x8j4-g9rr-8j87` client-side ReDoS) va `firebase@13.5.1` major upgrade’lari keyingi alohida sprintda bajariladi.
    3. **UI Savdo bekor qilish:** Interfeysda tugma hali yo‘q (`NOT IMPLEMENTED`); backend `cancelSale` / `pos_cancel_sale_with_stock_rpc` tayyor va PASS.


---

# N. React Router `HIGH` Zaifligini Tuzatish (`GHSA-x8j4-g9rr-8j87` / `CVE-2026-139998`, 2026-12-17)

## N1. Versiya Yangilanishi va Sabab Tahlili
- **Eski versiyalar:** `react-router-dom@6.30.6` (`package.json` da `"^6.28.1"`), `react-router@6.30.6` (+ `@remix-run/router@1.23.4`).
- **Yangi versiyalar:** `react-router-dom@7.18.8` (`package.json` da `"^7.18.8"`), `react-router@7.18.8` (`cookie@1.1.1`, `set-cookie-parser@2.7.3`; `peerDependencies`: `react >= 18`, `react-dom >= 18` — loyihadagi `react@^18.3.1` bilan to‘liq mos).
- **Aniqlangan zaifliklar va sabablari:**
  1. **`GHSA-x8j4-g9rr-8j87` (`CVE-2026-139998`, `HIGH`, `CWE-400 / CWE-1333`, ta’sirlangan `>=6.0.0 <7.18.3`):** `matchPath` va `matchRoutes` ichida trailing-slash qayta ishlashda polynomial-time ReDoS. Savatchi `BrowserRouter` + `<Routes>` orqali har bir navigatsiyada `matchRoutes` ni ishlatgani uchun SPA bo‘lishiga qaramay client-side tab CPU qotishi xavfi haqiqatan ham mavjud edi (auth/server ni aylanib o‘tmasa-da, client ReDoS xavfi bor edi). **`7.18.8` (`>= 7.18.3`) ga yangilash bilan to‘liq TUZATILDI.**
  2. **`GHSA-wrjc-x8rr-h8h6` (`MODERATE`, `>=6.0.0 <7.18.0`):** `<Link>` va `useNavigate` da backslash orqali open redirect -> **`7.18.8` da TUZATILDI.**
  3. **`GHSA-337j-9hxr-rhxg` (`MODERATE`, `>=6.4.0 <7.18.0`):** SSR Hydration `deserializeErrors()` orqali Arbitrary Constructor Injection (Savatchi client-only `BrowserRouter` SPA bo‘lgani uchun SSR hydration yo‘q edi) -> **`7.18.8` da TUZATILDI.**
  4. **`GHSA-7m2v-44vx-v55w` (`MODERATE`, `>=6.4.0 <7.18.3`):** `redirect()` helperda tab belgisi orqali open redirect (Savatchida `redirect()` ishlatilmaydi) -> **`7.18.8` da TUZATILDI.**
- **Ilova kodi (`src/`) tahlili:** Barcha 9 ta `react-router-dom` import qiluvchi fayl (`src/App.jsx`, `src/routes/ProtectedRoute.jsx`, `src/pages/DebtorsPage.jsx`, `src/components/DashboardHeader.jsx`, `src/components/Header.jsx`, `src/pages/AnalyticsPage.jsx`, `src/pages/OrdersPage.jsx`, `src/pages/SellerDashboard.jsx`, `src/pages/WishlistPage.jsx`) faqat mutlaq root yo‘llardan (`/login`, `/select-store`, `/dashboard`, `/store/...`, `routeMap[tab]`) foydalanadi va nisbiy `v7_relativeSplatPath` linklari ishlatilmagan; shu sababli `src/` kodida majburiy o‘zgartirish talab qilinmadi.

## N2. O‘zgartirilgan Fayllar va Lockfile Holati
- [package.json](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/package.json): `"react-router-dom": "^7.18.8"` ga yangilandi (minimal maqsadli o‘zgarish).
- [package-lock.json](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/package-lock.json): yangilandi (`added 2, removed 1, changed 2`; `react-router-dom@7.18.8` va `react-router@7.18.8` sinxron qulflandi).
- [SAVATCHI_FIX_REPORT.md](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/SAVATCHI_FIX_REPORT.md): N bo‘limi qo‘shildi (`src/` biznes va dizayn fayllari o‘zgartirilmadi).

## N3. Maqsadli Routing, Chrome, Lint, Build va `npm audit` Natijalari

### A) Maqsadli Chrome Routing Testlari (`http://127.0.0.1:5188` Vite `--mode test` + lokal Supabase `127.0.0.1:54321`)
- **[PASS] Anonim himoya & ommaviy Storefront `<Link>` + F5:** `/dashboard`, `/store/seller` va mavjud bo‘lmagan `/nonexistent-path-test` anonim kirishda `/login` ga yo‘naltirildi; `/store/` -> `<Link>` orqali `/store/orders` -> `F5` (`Page.reload` `/store/orders` ni saqladi) -> `/store/wishlist` -> `/store/analytics` ishladi.
- **[PASS] Owner login, StoreTypeSelection, Dashboard navigatsiya, Direct URL, F5 & `/store/seller/staff`:** Owner login + `/select-store` (`Audit Market` -> `"Do‘konga o‘tish"`) -> `/dashboard`; barcha 8 asosiy tab (`Ombor`, `Savdo`, `Qarzlar`, `Buyurtmalar`, `Qo'shimcha xarajatlar`, `Hisobotlar`, `Xodimlar`, `Faoliyat tarixi`) bosilib ochildi; to‘g‘ridan-to‘g‘ri `/dashboard?tab=inventory` + `F5` tiklandi; Owner `/store/seller/staff` ga kira oldi.
- **[PASS] Mobil navigatsiya (`390x844`):** Hamburger menyu orqali drawer ochilib `Hisobotlar` (`?tab=reports`) ga o‘tildi, gorizontal overflow `false`.
- **[PASS] Pochta va takliflarni qabul qilish (`MailboxModal`):** Owner yuborgan taklifni yangi foydalanuvchi `/select-store` dagi Pochta orqali `"Taklifni qabul qilish"` bilan qabul qildi -> DB da `status = 'Faol'` saqlandi.
- **[PASS] Owner logout:** Header profil menyusi -> `"Chiqish"` + modal tasdiq -> `/login` ga qaytdi, keyin `/dashboard` ochilganda `/login` ga bloklandi.
- **[PASS] Employee login, himoya va logout:** Employee `/dashboard?tab=inventory` ga kirdi; Owner-only `/dashboard?tab=staff`, `?tab=reports`, `?tab=history` hamda `/store/seller/staff`, `/store/seller/reports`, `/store/seller/history` dan to‘liq himoyalandi (`/store/seller` ga redirect); logout -> `/login`.
- **[PASS] Xato va xavfsizlik metrikalari:** `pageErrors = 0`, React Router ogohlantirish/`No routes matched` = `0`, Production tarmoq so‘rovlari = `0` (`localReqs = 167 / 235 / 48`).

### B) Route Himoyasi Unit Testi, Lint va Production Build
| Tekshiruv | Natija | Tafsilot |
|---|---|---|
| `node test_seller_routes_protection.js` | **PASS (26/26)** | `SEC01_EXIT=0` — barcha anonim, store-selection, owner, employee, loading va logout route qoidalari |
| `npm.cmd run lint` (`eslint .`) | **PASS** | `LINT_EXIT=0`, 0 ta xato/ogohlantirish |
| `npm.cmd run build` (`vite build`) | **PASS** | `BUILD_EXIT=0`, `6.21s`, 2329 modul, `react-vendor` `183.64 kB` / gzip `60.46 kB`, asosiy `index` chunk `447.44 kB` / gzip `128.34 kB` |
| To‘liq 445 ta regression test to‘plami | **NOT RUN (vazifa talabiga ko‘ra)** | Ushbu bosqichda faqat React Router bilan bog‘liq maqsadli Chrome + SEC-01 + lint + build tekshirildi |

## N4. Qolgan `npm audit` Advisorylar va Baholash
`npm.cmd audit --json` natijasi yangilangandan keyin: **`4 total (0 critical, 4 high, 0 moderate, 0 low)`**. **`react-router` va `react-router-dom` bo‘yicha 0 ta advisory qoldi.**

Qolgan **4 ta `high`** advisory barchasi bitta zanjirga tegishli (`firebase -> @firebase/firestore -> @grpc/grpc-js`):
1. `@grpc/grpc-js` (`<=1.13.5`, `high`, `GHSA-m9gg-hp2v-232j` `CWE-295` va `low` `GHSA-f596-whhp-79r4` `CWE-550`)
2. `@firebase/firestore` (`3.8.0 - 4.20.0`, `high`)
3. `@firebase/firestore-compat` (`0.3.0 - 0.4.18`, `high`)
4. `firebase` (`12.19.0`, direct, `high`; yagona taklif `firebase@13.5.1` `isSemVerMajor: true`)

- **Production bundle va foydalanish tekshiruvi (`src/`, `public/`, `index.html`, `dist/`):**
  - `src/`, `public/` va `index.html` bo‘ylab `firebase` faqat [src/firebase/firebase.js](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/firebase/firebase.js) da uchraydi (`firebase/app` va `firebase/auth` — Firestore/gRPC umuman import qilinmagan; ilovaning aktiv autentifikatsiyasi Supabase Auth da).
  - Yangi `vite build` (`dist/assets/*.js`) da `grpc-js|getAuthContext|@firebase/firestore|firebase/auth` qidiruvi **0 ta** moslik berdi — ya’ni ushbu zaif paketlar **mijoz production bundle tarkibiga kirmaydi**.
  - **Baholash (`OPEN / DEFERRED`):** Xavfsiz minor/patch yo‘q (`firebase@13.5.1` SemVer Major). Agar Google OAuth uchun eski Firebase helper (`firebase.js`) endi ishlatilmasligi kelishilsa, `firebase` paketini butunlay olib tashlash eng toza yo‘l bo‘lib, `npm audit` ni `0 vulnerabilities` ga tushiradi; hozircha keraksiz paket o‘chirish/major upgrade qilinmasdan `DEFERRED` qoldirildi.

## N5. Hali Aniqlanmagan / Tuzatilmagan Xavflar
- `firebase@12.19.0` (`4 high` transitive Firestore/gRPC advisory — production bundle ga kirmaydi, lekin `package.json`/`npm audit` da ochiq qoladi).
- Ushbu bosqich faqat React Router yangilanishiga qaratilgani sababli to‘liq 445 talik `run_all_tests.js` va boshqa modullarning regression testlari bu o‘zgarishdan keyin qayta ishlatilmadi (`NOT RUN` — avvalgi M bosqichda `445/445 PASS` edi).
- React Router v7 bilan bog‘liq kutilmagan funksiya buzilishi yoki konsol xatosi ushbu maqsadli tekshiruvlarda aniqlanmadi.


---

# O. React Router `7.18.8`dan Keyingi 445 ta Regression Test va Production Migratsiyalari (2026-12-17)

## O1. React Router `7.18.8` Holatida To‘liq Regression Testlar (`PASS — 445/445`)
- **O‘rnatilgan versiya:** `react-router-dom@7.18.8` -> `react-router@7.18.8`.
- **Test muhiti:** Lokal izolyatsiyalangan PostgreSQL (`PGPORT=54322`, `PGPASSWORD=postgres`, `supabase_db_LOYIHA`), M9 Production guard faol (Production Supabase'ga 0 ta test so‘rovi).
- **Buyruq:** `$env:PGPORT='54322'; $env:PGPASSWORD='postgres'; node run_all_tests.js`
- **Natija (`RUN_ALL_EXIT=0`):**
  - **Test fayllari soni:** `45`
  - **Jami tekshiruvlar:** `445`
  - **PASS:** `445`
  - **FAIL:** `0`
  - **SKIP:** `0`
- Barcha 9 ta SQL integratsiya testi (`test_20261110_products_realtime.js`, `test_94_accounts_and_8_migrations_audit.js`, `test_cloud_crud_integration.js`, `test_owner_wide_staffing_2_0.js`, `test_phase1_database_rpc.js`, `test_phase1_store_sync_comprehensive.js`, `test_security_owner_wide_2_2.js`, `test_sql_invite_and_removal_20261127.js`, `test_sql_two_way_invitation_delete_20261129.js`) va qolgan 36 ta static/unit/security fayl (`test_seller_routes_protection.js` 26/26, `test_undo_delete_all_entities.js` 42/42 va b.) muvaffaqiyatli o‘tdi.

## O2. Production Backup Holati (`2026-12-17`)
Migratsiyalardan oldin `rzrrvodiegjfwtebxxvo` (`savatchi`, `ap-northeast-2`, `PostgreSQL 17.11.0.003`, `ACTIVE_HEALTHY`) holati tekshirildi:
- **Supabase platforma backup (`supabase backups list --project-ref rzrrvodiegjfwtebxxvo`):** `walg_enabled: true`, `pitr_enabled: false`, `backups: []` (ko‘rinadigan snapshot ro‘yxati bo‘sh edi).
- **Yaratilgan yangi Production backup nusxalari (eski `20261216` nusxalarga tegilmasdan `backups/` ichida saqlandi, `.gitignore` himoyasida):**
  1. [backups/prod_schema_20261217.sql](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/backups/prod_schema_20261217.sql) — `2026-12-17 15:36:34 (+05)`, hajmi `123,691` bayt, SHA-256: `7DF14168AA216942A233E9085D4C9FB7FE2D1DD2ADE41DC0ADC6B1719F8960E7`.
  2. [backups/prod_data_20261217.sql](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/backups/prod_data_20261217.sql) — `2026-12-17 15:39:33 (+05)`, hajmi `794,958` bayt, SHA-256: `32251FEBBDEC1FD41FC21F381BFA5E9301D3458D3A0870AAE241D9ED3C6820D0`.
- **Tiklash sinovi (izolyatsiyalangan `savatchi_prod_clone` PostgreSQL 17.6 Docker konteyneri):** `prod_schema_20261217.sql` (`CLONE_SCHEMA_EXIT=0`) va `prod_data_20261217.sql` (`CLONE_DATA_EXIT=0`) to‘liq va xatosiz tiklandi.

## O3. Ikkita Production Migratsiyasi: Oldingi Tahlil, Klon Sinovi, Qo‘llash va Post-Migration Tekshiruv

### 1) Oldingi Remote Migration History (migratsiyadan oldin)
- Lokal: `25` ta migratsiya; Production (`rzrrvodiegjfwtebxxvo`): `23` ta qo‘llangan (`20261028` .. `20261216020000`).
- Faqat quyidagi `2` ta migratsiya pending edi (boshqa kutilayotgan migratsiya yo‘q):
  1. `20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql`
  2. `20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql`
- Eslatma: Loyihadagi `supabase/config.jsonc` da `"db.migrations.enabled": false` turgani uchun to‘g‘ridan-to‘g‘ri `supabase db push` o‘tkazib yuborishini `dry-run` aniqladi; `supabase/config.jsonc` ni o‘zgartirmasdan alohida vaqtinchalik `--workdir` (`"enabled": true`) orqali har bir migratsiya navbatma-navbat `--dry-run` -> `--yes` bilan qo‘llandi.

### 2) Birinchi Migratsiya: `20261217010000_backfill_legacy_gram_stock_and_unit_weight_sync.sql`
- **Production backup kloni (`savatchi_prod_clone`) va LIVE Production natijalari (jami `34` ta mahsulot, shundan `5` ta gramm birlikli):**
  - Mavjud `metadata.stockGrams` ga ega `2` ta mahsulot **o‘zgarmadi**:
    - `prod-1797248532862-93`: `stock = 3.333333`, `unitWeightGrams = 3000`, `stockGrams = 10000` (oldingi va keyingi qiymat bir xil).
    - `prod-1796499020688-5`: `stock = 107.573909`, `unitWeightGrams = 1100`, `stockGrams = 118331.3` (oldingi va keyingi qiymat bir xil).
  - `metadata.stockGrams` yetishmayotgan **`3` ta** eski gramm mahsuloti to‘ldirildi (`UPDATE 3`):
    - `prod-1797361421591-81`: `stock = 99.667`, `unitWeightGrams = 1500` -> `stockGrams = 149500.5` (`99.667 × 1500`).
    - `prod-1797363266367-14`: `stock = 99.334`, `unitWeightGrams = 1500` -> `stockGrams = 149001` (`99.334 × 1500`).
    - `prod-1797363745010-79`: `stock = 0.5`, `unitWeightGrams = 1000` -> `stockGrams = 500` (`0.5 × 1000`).
  - Qolgan `29` ta gramm bo‘lmagan (`kg`, `dona`, va h.k.) mahsulotga tegilmadi.
- **Idempotency (klonda):** Migratsiya 2-marta qayta bajarilganda **`UPDATE 0`** (`EXIT=0`).
- **Production qo‘llash (`rzrrvodiegjfwtebxxvo`):** `PUSH_STAGE1_EXIT=0`, `remote: "20261217010000"` tasdiqlandi; post-migration LIVE read-only tekshiruvda barcha `5` ta gramm mahsulotining `stock` va `stockGrams` qiymatlari yuqoridagi kutilgan qiymatlarga aynan mos ekani tasdiqlandi.

### 3) Ikkinchi Migratsiya: `20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql`
- **Production backup kloni (`savatchi_prod_clone`) natijalari:**
  - `MIG2_CLONE_EXIT=0` (va qayta bajarish `MIG2_CLONE_IDEMP_EXIT=0`).
  - Barcha `12` ta jadvaldagi (`activities`, `products`, `product_promotions`, `sales`, `debts`, `debt_payments`, `orders`, `rentals`, `installment_contracts`, `installment_payments`, `expenses`, `profiles`) RLS policylar `TO authenticated` ga o‘tkazildi; `activities` va `10` ta do‘kon jadvalida `DELETE` faqat `public.is_store_owner(store_id)` ga cheklandi; `profiles` dagi ochiq `"Authenticated users can search profiles"` (`USING (true)`) olib tashlanib `"Users can view own or team profiles"` yaratildi.
  - `16` ta RPC execute ruxsati tekshirildi: `create_public_storefront_order_rpc` da `anon = true`, `authenticated = true` saqlandi; qolgan `15` ta ichki/POS/xodim RPC larida (`get_owner_active_store`, `find_profile_by_identifier_rpc` va b.) `anon = false`, `authenticated = true`.
- **Production qo‘llash (`rzrrvodiegjfwtebxxvo`):** `--dry-run` faqat `20261217020000` ni ko‘rsatdi -> `PUSH_STAGE2_EXIT=0`.
- **Remote Migration History (yakuniy):** `supabase migration list --remote` — **`25/25` lokal va Production migratsiyalar to‘liq mos (`20261028` .. `20261217020000`)**.
- **Post-migration LIVE Production tekshiruvi (read-only schema dump + `anon` PostgREST probalari):**
  - LIVE Production sxemasida `"Users can view own or team profiles"`, `"activities_select_owner_or_own"`, `"activities_delete_store_owner"`, `"Store owners can delete products"`, `find_profile_by_identifier_rpc` va `REVOKE ... get_owner_active_store ... FROM PUBLIC` (`GRANT TO authenticated, service_role`), hamda `create_public_storefront_order_rpc` uchun `GRANT TO anon, authenticated` mavjudligi tasdiqlandi; eski `"Authenticated users can search profiles"` policy mavjud emas.
  - LIVE Production `anon` PostgREST so‘rovlari:
    - `POST /rest/v1/rpc/get_owner_active_store` -> **HTTP `401`** (`permission denied for function get_owner_active_store`)
    - `POST /rest/v1/rpc/find_profile_by_identifier_rpc` -> **HTTP `401`** (`permission denied for function find_profile_by_identifier_rpc`)
    - `GET /rest/v1/profiles`, `activities`, `products` (`anon`) -> **HTTP `200`, `[]` (0 ta qator)**

### 4) RLS / JWT Testlari Qamrovi va Bajarilmagan Qismlar
- **Bajarildi:** Lokal izolyatsiyalangan PostgreSQL `54322` (`test_h1_m1_m2_rls_security.mjs`) da haqiqiy Owner, Employee, Outsider va Anon JWT rollari bilan barcha H1/M1/M2 tekshiruvlari (`RLS_EXIT=0`) avval tasdiqlangan; Production backup klonida (`savatchi_prod_clone`) barcha policy va RPC huquqlari tasdiqlandi; LIVE Production da read-only schema/data va `anon` PostgREST probalari tasdiqlandi.
- **Bajarilmadi / Qolgan xavf:**
  - `savatchi_prod_clone` konteynerida `BEGIN; ... ROLLBACK;` ichidagi Owner/Employee/Outsider sintetik JWT ssenariy skripti `auth.users` FK schema ruxsati (`permission denied for schema auth` qayta tiklangan `auth` trigger sababli) tufayli yakuniga yetmay `CLONE_RLS_EXIT=3` bilan to‘xtadi (u yerda test qilinmagan hisoblanadi; klon esa `docker rm -f savatchi_prod_clone` bilan o‘chirildi).
  - LIVE Production da haqiqiy Owner/Employee hisoblariga kirib yozuvchi/o‘chiruvchi RLS/UI sinovlari ataylab bajarilmadi (Production ma’lumotlarini o‘zgartirmaslik qoidasiga ko‘ra `NOT TESTED` on live Prod writes).
  - Frontend (Vercel) hali React Router `7.18.8` buildi bilan deploy qilinmagan (topshiriq chegarasi bo‘yicha Git commit/push va Vercel deploy bajarilmadi).


---

# P. 4 ta Qolgan Muammo va «Qo‘shimcha gramm (qoldiq)» Inputi Tuzatishlari (2026-12-17)

## P1. Vazifa 1 — Ombordagi 4-karta (`OMBOR UMUMIY QIYMATI`) dizayn muammosi (**PASS**)
- **Asl muammo:** Desktop `1280×800` ekranda Ombor sahifasining 4-statistika kartasidagi (`OMBOR UMUMIY QIYMATI`) uzun kasrli summa (`1 361 714,613 so‘m`) o‘ng tomondagi yashil ikonka badge ustiga chiqib ketayotgan edi.
- **Aniqlangan sabab:** `1280px` kenglikdagi 4 ustunli grid (`xl:grid-cols-4`) ichida har bir karta eni ~`217px` bo‘lib, `p-6` padding (`48px`) va `w-12` ikonka (`48px`) + `gap-2` (`8px`) ayirilgandan keyin matn maydoni atigi ~`113px` qolgan; chap konteynerda `flex-1` va uzun summalar uchun `xl` breakpointga mos shrift/`break-words` himoyasi yo‘q edi.
- **O‘zgartirilgan fayl:** [src/pages/Inventory.jsx](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/pages/Inventory.jsx) (`inventory-kpi-value-card`, `inventory-kpi-value-text`, `inventory-kpi-value-icon`).
- **Qilingan tuzatish:** Faqat 4-kartada (qolgan 3 karta, ranglar, ikonka va uslubga tegmasdan) matn blokiga `flex-1 min-w-0`, kartaga `xl:p-5 gap-3 overflow-hidden` va qiymat qatoriga `xl:text-[17px] 2xl:text-[22px] leading-tight break-words` qo‘llandi.
- **Test natijasi (`verify_5_fixes_complete.mjs`, real Chrome, katta summa `"138 771 198,087 so‘m"`):**
  - `1280×800`: `overlap = false`, ikonka bilan bo‘shliq `iconGap = 12px`, gorizontal overflow `false` (**PASS**).
  - `1024×768`: `overlap = false`, `iconGap = 12px`, gorizontal overflow `false` (**PASS**).
  - `390×844`: `overlap = false`, `iconGap = 8px`, gorizontal overflow `false` (**PASS**).
- **Qolgan xavf:** Yo‘q (faqat Vercel’ga hali deploy qilinmagan).

## P2. Vazifa 2 — Storefront `/store/` dagi 3 ta buzilgan rasm (**PASS**)
- **Asl muammo:** `/store/` sahifasidagi eski mock katalog va Hero bannerda 3 ta tashqi `images.unsplash.com` URL `404 / ERR_BLOCKED_BY_ORB` berayotgan edi:
  1. `photo-1695048133142-1a20484d2569` (Hero 2-slayd + `Apple iPhone 15 Pro Max`)
  2. `photo-1587049352847-4a222e784d38` (`Tabiiy Asal`)
  3. `photo-1580481072645-022f9a6d83d0` (`Ergonomik Geymer & Ofis Kreslosi Pro`)
- **Aniqlangan sabab:** Uchta tashqi Unsplash ID endi CDN da mavjud emas / CORS/ORB tomonidan bloklangan (qolgan 9 ta mahsulot va Hero 1/3 rasmlari `HEAD 200 image/jpeg` qaytardi).
- **O‘zgartirilgan/qo‘shilgan fayllar:**
  - Yangi lokal assetlar: `public/images/storefront/iphone-15-pro.jpg` (`469,607 B`), `public/images/storefront/zomin-honey.jpg` (`577,515 B`), `public/images/storefront/ergonomic-chair.jpg` (`475,904 B`).
  - [src/components/Hero.jsx](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/components/Hero.jsx), [src/data/products.js](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/data/products.js), [src/components/ProductCard.jsx](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/components/ProductCard.jsx), [src/components/ProductModal.jsx](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/components/ProductModal.jsx).
- **Qilingan tuzatish:** Faqat shu 3 ta mahsulot va Hero 2-slayd rasmi lokal `/images/storefront/*.jpg` fayllariga almashtirildi (qolgan 9 rasmga tegilmadi); `Hero.jsx`, `ProductCard.jsx` va `ProductModal.jsx` dagi `<img>` larga `/logo.svg` ga o‘tuvchi `onError` fallback qo‘shildi.
- **Test natijasi:**
  - Har 3 ta lokal rasm HTTP `200 image/jpeg` (**PASS**).
  - Real Chrome `/store/` (jumladan Hero 2-slayd): 13/13 `<img>` yuklandi, `0` buzilgan rasm, `0` tarmoq xatosi (**PASS**).
  - `onError` fallback testi: ataylab 404 URL berilganda rasm `/logo.svg` ga o‘tdi va `naturalWidth > 0` (**PASS**).
- **Qolgan xavf:** Tashqi Unsplash rasmlari (qolgan 9 tasi) CDN ga bog‘liq bo‘lsa-da, hozir HTTP `200` beradi va `onError` fallback bilan himoyalangan.

## P3. Vazifa 3 — Firebase ishlatilmaydigan dependency va 4 ta HIGH advisory (**PASS**)
- **Asl muammo:** `firebase@12.19.0` -> `@firebase/firestore` -> `@firebase/firestore-compat` -> `@grpc/grpc-js` zanjirida 4 ta `HIGH` `npm audit` advisory mavjud edi.
- **Aniqlangan holat:** Butun repository (`src/`, `scripts/`, testlar, `vite.config.js`, `package.json`) bo‘yicha tekshirilganda `src/firebase/firebase.js` hech qayerdan import qilinmagani, faol autentifikatsiya to‘liq Supabase Auth orqali ishlashi va Firebase production bundle ga kirmasligi tasdiqlandi.
- **O‘zgartirilgan/o‘chirilgan fayllar:** `npm uninstall firebase` orqali [package.json](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/package.json) va [package-lock.json](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/package-lock.json) dan `firebase` (82 ta paket) olib tashlandi; ishlatilmagan `src/firebase/firebase.js` o‘chirildi; [vite.config.js](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/vite.config.js) dan foydalanilmaydigan `firebase-vendor` chunk sharti olib tashlandi.
- **Test natijasi:**
  - `git grep -i -E "firebase|firestore" -- src/ package.json vite.config.js`: **0 ta moslik** (`GREP_FIREBASE_EXIT=1`) (**PASS**).
  - `npm.cmd ls firebase @firebase/firestore @grpc/grpc-js`: **`(empty)`** (**PASS**).
  - `npm.cmd audit --json`: **`{"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}`** (**PASS — 0 ta zaiflik**).
  - Supabase Auth Owner & Employee login/logout (`verify_react_router_v7_chrome.mjs` — lokal Chrome): **7/7 blok PASS** (**PASS**).
- **Qolgan xavf:** Yo‘q (`.env.example` izohi va `supabase/config.jsonc` shablon izohi kodga ta’sir qilmaydi).

## P4. Vazifa 4 — Production'da Owner va Employee tekshiruvi
- **Holat:**
  - **Production Owner dashboard / Ombor / Savdo (oldindan ochiq sessiya, read-only):** **PASS** (avvalgi bosqichda jonli `https://www.savatchi.uz` da `Safaraliyev` / `KORZINKA` sessiyasi bilan Dashboard, Ombor va Savdo muvaffaqiyatli tekshirilgan).
  - **Production Owner logout / Employee login & logout / Employee Owner-only sahifa cheklovi / 2-terminal yozish:** **NOT TESTED (Production)** — Production'da alohida Employee hisob ma’lumotlari mavjud emas, yangi test foydalanuvchi yaratish yoki mavjud sessiyadan chiqarish taqiqlangan (qoidaga ko‘ra taxmin qilinmadi; lokal izolyatsiyalangan PostgreSQL + Vite `--mode test` muhitida esa Owner va Employee login/logout hamda ruxsatlar to‘liq `PASS` qilgan).

## P5. Vazifa 5 — «Qo‘shimcha gramm (qoldiq)» inputi faqat butun son bo‘lishi (**PASS**)
- **Asl muammo:** Ombor mahsulotini tahrirlash modalidagi `Qo‘shimcha gramm (qoldiq)` inputi `step="any"` bilan ishlar edi va eski kasrli yozuvlar ochilganda inputga `631.3` / `300,3` kabi kasrli qiymat tushib qolar hamda foydalanuvchi kasr son kiritib saqlashi mumkin edi.
- **Eski ma’lumotlardagi aniqlangan kasrli gramm yozuvlari (Production `rzrrvodiegjfwtebxxvo`, Section O dagi tekshiruvdan):**
  1. `prod-1796499020688-5` (`unitWeightGrams = 1100`, `stockGrams = 118331.3`) -> `107 dona` + **`631,3 gramm` kasrli qoldiq**.
  2. `prod-1797361421591-81` (`unitWeightGrams = 1500`, `stockGrams = 149500.5`) -> `99 dona` + **`1 000,5 gramm` kasrli qoldiq**.
- **O‘zgartirilgan fayllar:** [src/utils/weightUtils.js](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/utils/weightUtils.js), [src/pages/Inventory.jsx](file:///c:/Users/ASUS-PC/Desktop/LOYIHA/src/pages/Inventory.jsx).
- **Qilingan xavfsiz va ma’lumotsiz-yo‘qotishli tuzatish:**
  - `weightUtils.js` da `parseWholeGramRemainderInput(rawValue)` qo‘shildi: faqat bo‘sh (`''` -> `0`) yoki `0` va musbat butun son (`^\d+$`, `Number.isSafeInteger >= 0`) qabul qilinadi; `300.3`, `631.3`, `300,3`, `-1`, `NaN`, `Infinity`, `1e3` va harflar rad etiladi.
  - `Inventory.jsx` Edit modalidagi `Qo‘shimcha gramm (qoldiq)` inputi `type="number" step="1" min="0" inputMode="numeric"`, `onKeyDown` da `. , - + e E` bloklandi, `<form noValidate>` + `handleSaveEdit` ichida ham majburiy server-saqlashdan oldin integer tekshiruvi qo‘yildi va noto‘g‘ri kiritishda darhol inline xato (`edit-product-remainder-error`) ko‘rsatiladi.
  - **Eski kasrli qoldiqlarni himoya qilish:** `openEditModal` eski yozuvdagi kasrli qoldiqni (`631.3` yoki `1000.5`) inputga **kasr holda qo‘ymaydi** (inputda faqat butun qismi `631` / `1000` ko‘rinadi), lekin haqiqiy `_initialTotalGrams` (`118331.3` / `149500.5`), `_initialRawStock` va `_legacyFractionalRemainderGrams` ni alohida saqlaydi hamda sariq ogohlantirish chiqaradi: agar foydalanuvchi qoldiq maydonlarini o‘zgartirmasdan narx/nomini saqlasa (**no-op stock save**), DB dagi eski haqiqiy `stockGrams` **100% aniq (yaxlitlashsiz/kesishsiz)** saqlanib qoladi; foydalanuvchi yangi butun son kiritsa (`300`, `600`), shu butun qiymat bo‘yicha yangilanadi.
- **Test natijasi:**
  - Unit (`parseWholeGramRemainderInput`): `300`, `600`, `1000`, `0`, `''` -> **PASS**; `300.3`, `631.3`, `300,3`, `-1`, `NaN`, `Infinity`, `'1e3'`, `'abc'` -> rad etildi (**PASS**).
  - Chrome E2E (`verify_5_fixes_complete.mjs`):
    - `118331.3g` (`107 dona + 631.3g`) Edit ochilganda inputda `631` (`step="1" min="0"`) ko‘rindi + no-op narx tahriridan keyin DB `stockGrams = 118331.3` saqlandi (**PASS**).
    - `300.3`, `631.3`, `-1` kiritilganda inline xato chiqdi va submit bloklandi (**PASS**).
    - `300` -> DB `118000g` -> F5 dan keyin `300` saqlandi -> `600` -> DB `118300g` (**PASS**).
- **Qolgan xavf:** Eski kasrli yozuvda foydalanuvchi ataylab `Qo‘shimcha gramm` ni o‘zgartirib saqlamasa, `stockGrams` aniq qoladi; agar o‘zgartirsa, yangi butun son qoidasi bo‘yicha saqlanadi (kutilgan xatti-harakat).

## P6. Yakuniy Regression, Lint va Production Build (barcha tuzatishlardan keyin)
- `node test_gram_final_verification.mjs`: **8/8 PASS** (`GRAM_EXIT=0`).
- `node test_selected_fixes_and_sales_math.mjs`: **17/17 PASS** (`MATH_EXIT=0`).
- `PGPORT=54322 PGPASSWORD=postgres node run_all_tests.js`: **45/45 fayl, 445/445 PASS, 0 FAIL, 0 SKIP** (`RUN_ALL_EXIT=0`).
- `npm.cmd run lint`: **PASS** (`0` xato/ogohlantirish).
- `npm.cmd run build`: **PASS** (`6.17s`, `2329` modul, `index-Bu5B2W_I.js` `448.00 kB` / gzip `128.44 kB`, `firebase-vendor` yo‘q).
- `npm.cmd audit --json`: **0 vulnerabilities** (`0 critical, 0 high, 0 moderate, 0 low`).
- **Deploy holati:** Git commit/push va Vercel deploy bu bosqichda bajarilmadi (kod faqat lokalda tayyor).

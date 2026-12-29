# မြန်မာ POS / Myanmar POS

**Live app:** https://pos-studio-9513.ai.studio/

Myanmar mini-mart/shop point-of-sale app with Burmese UI. မြန်မာမီနီမတ်/ဆိုင်များအတွက် ငွေရှင်း၊ ပစ္စည်းစာရင်း၊ အစီရင်ခံစာနှင့် သတိပေးချက်များ ပါဝင်သော POS app ဖြစ်သည်။

## Features / လုပ်ဆောင်ချက်များ
- Checkout: Cash, KPay, WavePay, Split, Credit; barcode search/scan; cart qty, discount, tendered/change, hold bill
- Products, stock, expiry, low-stock alerts; customers/debts and repayment
- History, void, partial return/refund; reports, profit, best sellers, payment breakdown
- Receipt preview/reprint for 58mm / 80mm thermal layouts
- PIN login, owner/cashier roles, audit log
- AI Notification Center: low-stock forecast, expiry, debt overdue, shift mismatch, sync/backup, security, sales anomaly, dead stock
- AI daily summary with deterministic fallback when AI is unavailable
- 5 icon styles: Premium Cyan Glass, Clean Google Material, Lively Animated, Neon Night, Soft Silver Minimal
- Offline-first local data, dummy testing, backup/restore, Supabase sync

## Screenshots
Screenshots will be added later. (Placeholder only — no fake screenshots.)

## Getting started
Prerequisites: Node.js and npm.

```bash
npm install
npm run dev
npm run build
npm run preview
npm run lint
npm test
```

First run: create the owner account and owner PIN (6+ digits, confirm PIN). Remember your PIN — there is no demo/default PIN.

## Configuration
Use placeholders only; never commit real secrets:

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

`GEMINI_API_KEY` is managed/device-only where used. Never commit `.env`, secrets, or a Supabase `service_role` key.

## Supabase setup
`public.pos_backups` stores one backup row per authenticated user. Enable RLS and own-row policies:

```sql
alter table public.pos_backups enable row level security;
revoke all on public.pos_backups from anon;
grant select, insert, update, delete on public.pos_backups to authenticated;
create policy "pos_backups_select_own" on public.pos_backups for select to authenticated using (auth.uid() = user_id);
create policy "pos_backups_insert_own" on public.pos_backups for insert to authenticated with check (auth.uid() = user_id);
create policy "pos_backups_update_own" on public.pos_backups for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "pos_backups_delete_own" on public.pos_backups for delete to authenticated using (auth.uid() = user_id);
```

Test with dummy Auth users first and check Data API exposure/sync before real use.

## Security notes
- PINs are stored hashed/salted, never plaintext; wrong-PIN lockout applies.
- Owner-only settings, backup, audit, and profit/security views; cashier role is restricted in logic.
- Backup export excludes PINs/keys/secrets. Audit log records sensitive actions.
- Keep RLS enabled. If any secret is exposed, rotate it immediately.

## Dummy testing checklist
- [ ] Cash / KPay / WavePay / Split / Credit sales with exact totals and change
- [ ] Stock deduction, void restore, partial return
- [ ] Bill number uniqueness after delete/reload
- [ ] Backup export, reset dummy, import round-trip
- [ ] Notification triggers, dedupe, quiet hours, owner vs cashier
- [ ] All 5 icon styles, persistence, dark/light contrast

## Roadmap / gaps
Tax rules, bank/card payment, item-level discount, suppliers/purchase orders, expenses/net profit, deeper unit conversion, real thermal printer test, dummy Auth A-vs-B isolation test.

## Contributing
Issues and pull requests are welcome. Please use dummy data only in tests and screenshots.

## License
License TBD.

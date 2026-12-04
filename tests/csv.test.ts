import { parseCsv, guessMapping, cleanRows, parseAmount, parseDate } from "../src/lib/csv";
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) process.exitCode = 1; };
ok(parseAmount("$1,234.50") === 1234.5, "amount $1,234.50");
ok(parseAmount("(12.00)") === -12, "amount (12.00)");
ok(parseAmount("USD -3") === -3, "amount USD -3");
ok(parseAmount("12-") === -12, "amount 12-");
ok(parseAmount("1.234,56") === 1234.56, "amount 1.234,56");
ok(parseAmount("") === null, "amount empty");
ok(parseDate("04/12/2026", "DMY")?.getMonth() === 11, "DMY 04/12/2026 = Dec");
ok(parseDate("31/02/2026", "DMY") === null, "rejects 31 Feb");
ok(parseDate("4 Dec 2026", "DMY")?.getDate() === 4, "4 Dec 2026");
ok(parseDate("2026-11-30 14:05", "YMD")?.getHours() === 14, "ISO with time");
const bank = parseCsv(`Date,Narration,Debit,Credit,Balance
01/11/2026,"POS OK MART, BORROWDALE","$37.58",,100
02/11/2026,SALARY,,"$500.00",600
02/11/2026,kombi,1.00,,599
02/11/2026,kombi,1.00,,598
32/11/2026,bad row,5,,0
`);
const m1 = guessMapping(bank);
ok(m1.sign === "debit_credit" && m1.debit === "Debit" && m1.credit === "Credit" && m1.note === "Narration", "bank mapping " + JSON.stringify(m1));
const r1 = cleanRows(bank, m1, [], () => "Other");
ok(r1[0].kind === "out" && r1[0].cents === 3758, "bank debit row");
ok(r1[1].kind === "in" && r1[1].cents === 50000, "bank credit row");
ok(r1[3].status === "duplicate", "duplicate within file");
ok(r1[4].status === "error", "bad date flagged: " + r1[4].problem);
const eco = parseCsv(`Transaction Date;Details;Amount (USD)
4 Dec 2026;Airtime Econet;-5.00
3 Dec 2026;Received from T. Moyo;20.00
`);
const m2 = guessMapping(eco);
ok(m2.sign === "negative_is_spending" && eco.delimiter === ";", "semicolon + signed " + JSON.stringify(m2));
const r2 = cleanRows(eco, m2, [{ id: "x", client_id: "x", kind: "out", amount_cents: 500, category: "Airtime & data", note: "Airtime Econet", occurred_at: new Date(2026, 11, 4, 9).toISOString() }], () => "Other");
ok(r2[0].status === "duplicate", "duplicate vs existing log");
ok(r2[1].kind === "in" && r2[1].cents === 2000, "positive = in");
const us = parseCsv(`date,item,price\n12/25/2025,gift,10\n`);
ok(guessMapping(us).dateFormat === "MDY", "detects MDY");

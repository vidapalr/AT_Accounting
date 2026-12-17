"use client";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18 "refund screens still automatically select Cash"): the account a
 * payment goes from and the way it is paid, chosen together. Nothing is chosen for the person: the method starts at
 * "Select payment method", only methods that fit the chosen account are offered (a cash drawer: cash; a bank: UPI,
 * transfer, card, other), and a method that no longer fits is cleared when the account changes. When an existing
 * payment is edited, its method is kept. The server checks the same pairing (refund-save.ts); this only helps.
 * Change (17 Dec 2026, tracker 1.70, review D18 "one shared account-and-method rule"): the lists come from
 * payment-methods.ts, the same rule the server checks. Before: its own copy of the lists here.
 */
import { useState } from "react";

import { kindOfAccountChoice, METHOD_LABELS, methodFits, methodsFor } from "@/lib/payment-methods";

export type AccountChoice = { value: string; label: string };

export default function AccountMethodSelect(props: {
  accounts: AccountChoice[]; accountName: string; methodName: string; account?: string; method?: string; required?: boolean; labels?: boolean;
}) {
  const [account, setAccount] = useState(props.account ?? "");
  const [method, setMethod] = useState(props.method ?? "");
  const methods = methodsFor(kindOfAccountChoice(account));
  const accountSelect = (
    <select name={props.accountName} value={account} required={props.required}
      onChange={(e) => { const a = e.target.value; setAccount(a); if (!methodFits(kindOfAccountChoice(a), method)) setMethod(""); }}>
      <option value="">Choose account…</option>
      {props.accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
    </select>
  );
  const methodSelect = (
    <select name={props.methodName} value={method} required={props.required} onChange={(e) => setMethod(e.target.value)} disabled={methods.length === 0}>
      <option value="">Select payment method</option>
      {methods.map((m) => <option key={m} value={m}>{METHOD_LABELS[m] ?? m}</option>)}
    </select>
  );
  return props.labels
    ? <><label>Paid from<br />{accountSelect}</label><label>Method<br />{methodSelect}</label></>
    : <>{accountSelect}{methodSelect}</>;
}

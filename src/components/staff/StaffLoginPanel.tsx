"use client";

import Link from "next/link";
import { useActionState } from "react";

import { createStaffLoginAction, newStaffPasswordAction, type LoginPanelState } from "@/lib/staff-login-actions";

const big = { fontSize: 16, padding: "10px 18px", minHeight: 44 } as const;
const field = { width: "100%", fontSize: 16, padding: "8px 10px", minHeight: 44, boxSizing: "border-box" } as const;

/** The password, shown once, with a button to send it on WhatsApp (tap to send, free). */
function Given({ state }: { state: LoginPanelState }) {
  if (!state?.message) return null;
  if (!state.ok) return <p role="alert" style={{ color: "#b91c1c", margin: "8px 0" }}>{state.message}</p>;
  return (
    <div role="status" style={{ background: "#f0fdf4", border: "1px solid #86efac", borderRadius: 8, padding: 14, margin: "10px 0", display: "grid", gap: 6 }}>
      <strong>{state.message}</strong>
      {state.password && (
        <>
          <span>Sign in with: <strong>{state.signInWith}</strong></span>
          <span>Password: <strong style={{ fontFamily: "monospace", fontSize: 18, letterSpacing: 1 }}>{state.password}</strong></span>
          <span style={{ color: "#475569" }}>This password is shown only now. Send it to them, then close this page.</span>
          {state.whatsapp ? (
            <a className="btn-link btn-link-primary" style={{ ...big, justifySelf: "start" }} href={state.whatsapp} target="_blank" rel="noreferrer">Send it on WhatsApp</a>
          ) : (
            <span style={{ color: "#475569" }}>No WhatsApp number on their record: tell them the password in person.</span>
          )}
        </>
      )}
    </div>
  );
}

export function StaffLoginPanel(props: {
  employeeId: number;
  hasLogin: boolean;
  /** Suggested sign-in: their mobile (or WhatsApp number), else their email. */
  suggested: string;
  /** True when the person has a division set (a manager needs one). */
  hasDivision: boolean;
}) {
  const [made, create, creating] = useActionState<LoginPanelState, FormData>(createStaffLoginAction, null);
  const [fresh, renew, renewing] = useActionState<LoginPanelState, FormData>(newStaffPasswordAction, null);

  if (!props.hasLogin && !made?.ok) {
    return (
      <form action={create} style={{ display: "grid", gap: 12, maxWidth: 460 }}>
        <input type="hidden" name="employee_id" value={props.employeeId} />
        <label>Sign in with (their mobile number or email)
          <input name="sign_in_with" defaultValue={props.suggested} required maxLength={190} style={field} inputMode="email" autoComplete="off" />
        </label>
        <label>What they do in the app
          <select name="role" defaultValue="CASHIER" style={field}>
            <option value="CASHIER">Billing at the counter</option>
            <option value="DIVISION_MANAGER" disabled={!props.hasDivision}>Shop manager (one division){props.hasDivision ? "" : " – set their division first"}</option>
            <option value="ACCOUNTANT">Accounts</option>
            <option value="AUDITOR">Look only (auditor)</option>
          </select>
        </label>
        <label>Where they work in the app
          <select name="works_in" defaultValue="BRANCH" style={field}>
            <option value="BRANCH">Only their own branch</option>
            <option value="DIVISION">Their whole division (all its branches)</option>
            <option value="GROUP">The whole group (all branches)</option>
          </select>
        </label>
        <p style={{ color: "#475569", margin: 0 }}>A password is made for you. Afterwards you can choose exactly which parts they see, and more branches, on their access page.</p>
        <Given state={made} />
        <button type="submit" className="btn-link btn-link-primary" style={{ ...big, justifySelf: "start" }} disabled={creating}>
          {creating ? "Making the login…" : "Make their login"}
        </button>
      </form>
    );
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <Given state={made} />
      <Given state={fresh} />
      <form action={renew}>
        <input type="hidden" name="employee_id" value={props.employeeId} />
        <button type="submit" className="btn-link" style={big} disabled={renewing}>{renewing ? "Making…" : "Make a new password"}</button>
      </form>
      <span style={{ color: "#475569" }}>Forgot their password? Make a new one and send it. The old one stops working.</span>
      <Link className="btn-link" style={{ ...big, justifySelf: "start" }} href="/users">All logins</Link>
    </div>
  );
}

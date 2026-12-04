import { Suspense } from "react";

import { requireUser } from "@/lib/auth";
import { Notice, PageHeader } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { box, fieldBlock as field } from "@/lib/ui/styles";
import { changeOwnPasswordAction } from "@/lib/password-actions";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

async function Content({ searchParams }: Props) {
  const user = await requireUser();
  const q = await searchParams;
  return (
    <main style={{ padding: 16, maxWidth: 520 }}>
      <PageHeader title="Change my password" intro={`Signed in as ${user.full_name}. Type your present password, then the new one twice.`} />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 200)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 200)}</Notice>}
      <form action={changeOwnPasswordAction} style={{ ...box, display: "grid", gap: 12 }}>
        <label>Present password<input type="password" name="current" required autoComplete="current-password" style={field} /></label>
        <label>New password (8 or more, letters and a number)<input type="password" name="next" required minLength={8} autoComplete="new-password" style={field} /></label>
        <label>New password again<input type="password" name="again" required minLength={8} autoComplete="new-password" style={field} /></label>
        <div><SubmitButton label="Change password" /></div>
      </form>
      <p style={{ color: "#64748b" }}>Forgot your password? Ask the owner: on your staff record, Login, “Make a new password”.</p>
    </main>
  );
}

export default function PasswordPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}

// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, review D27, backup test coverage): run by tests/backup-restore against the RESTORED database
// (DB_DATABASE is the restored one). Signs in through the app's real code: the password check (verifyCredentials), a
// session (createSession) read back (getSessionUser), setting up the authenticator again (beginSetup, confirmSetup)
// and a sign-in code (checkLoginCode). Prints one line of JSON with what happened.
const [email, password] = process.argv.slice(2);
const { verifyCredentials, createSession, getSessionUser } = await import("../../src/lib/auth.ts");
const { beginSetup, confirmSetup, checkLoginCode } = await import("../../src/lib/two-step.ts");
const { newSecret, codeForStep } = await import("../../src/lib/totp.ts");
const out = {};
const wrong = await verifyCredentials(email, "not-the-password-1");
out.wrongPasswordRefused = !wrong;
const user = await verifyCredentials(email, password);
out.signedIn = Boolean(user);
if (user) {
  const id = Number(user.id);
  await createSession(id);
  const me = await getSessionUser();
  out.sessionCompany = me ? Number(me.legal_business_id) : null;
  const secret = newSecret();
  await beginSetup(id, secret);
  const step = Math.floor(Date.now() / 30000);
  const codes = await confirmSetup(id, codeForStep(secret, step));
  out.authenticatorSetUp = Array.isArray(codes) && codes.length > 0;
  out.codeAccepted = await checkLoginCode(id, codeForStep(secret, step + 1));
}
console.log(JSON.stringify(out));
(await import("../../src/lib/db.ts")).db.end?.();

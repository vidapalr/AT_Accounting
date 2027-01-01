
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import BrandLogo from "@/components/BrandLogo";
import styles from "./login.module.css";
import { getBrand } from "@/lib/brand";
import { homePath } from "@/lib/access";
import { hostDivision } from "@/lib/division-host";
import { currentBusinessId } from "@/lib/tenant";

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className={styles.page}>
          <section className={styles.card}>
            <p>Loading...</p>
          </section>
        </main>
      }
    >
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await getSessionUser();

  // Change (1 Jan 2027, migration 160), Ravi Shanker Vidapalapati: a signed-in login goes to its own first screen
  // (at a division's address, that division's); one refused at this address is told so. Before: always /dashboard.
  if (user) {
    redirect(user.hostDenied ? "/not-here" : homePath(user));
  }

  const params = await searchParams;
  const brand = await getBrand();
  const division = await hostDivision(await currentBusinessId());

  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <div className={styles.logo}><BrandLogo size={52} /></div>

        <p className={styles.brand}>{brand.groupName.toUpperCase()}</p>
        <h1>{division ? division.name : brand.appName}</h1>
        <p className={styles.subtitle}>
          Sign in to manage your business finances.
        </p>

        {params.error && (
          <div className={styles.error} role="alert">
            {params.error === "1"
              ? "Invalid email or password."
              : params.error === "3"
              ? "Too many wrong passwords. Please wait 15 minutes and try again."
              : params.error === "4"
              ? "That sign-in step timed out. Please start again."
              : params.error === "5"
              ? "Too many wrong codes. Please sign in again."
              : params.error === "6"
              ? "You are signed out on this device. The server could not close the sign-in just now; it closes by itself within 8 hours. If you think someone else may use it, sign in and change your password."
              : "Unable to sign in. Please try again."}
          </div>
        )}

        <form
          action="/api/auth/login"
          method="POST"
          className={styles.form}
        >
          <label htmlFor="email">Email or mobile number</label>
          <input
            id="email"
            name="email"
            type="text"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            required
            maxLength={190}
            placeholder="Your email or 10-digit mobile"
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            placeholder="Enter your password"
          />

          <button type="submit">Sign In</button>
        </form>

        <p className={styles.footer}>
          Secure Financial Management
        </p>
      </section>
    </main>
  );
}

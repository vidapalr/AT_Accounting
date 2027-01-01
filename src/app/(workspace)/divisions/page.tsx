
import { Suspense } from "react";
import { requireGroupOwner } from "@/lib/auth";
import { getDivisions } from "@/lib/business-master";
import { db } from "@/lib/db";
import type { RowDataPacket } from "mysql2";
import {
  createDivisionAction,
  updateDivisionAction,
} from "@/lib/division-actions";
import DivisionChecklist from "@/components/DivisionChecklist";
import styles from "../masters.module.css";
import { getBrand } from "@/lib/brand";
import { TRADE_LABELS, TRADE_TYPES, asTrade } from "@/lib/trade-types";

type PageProps = {
  searchParams: Promise<{
    status?: string;
    message?: string;
  }>;
};

export default function DivisionsPage({
  searchParams,
}: PageProps) {
  return (
    <Suspense
      fallback={
        <div className={styles.card}>Loading divisions...</div>
      }
    >
      <DivisionsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function DivisionsContent({
  searchParams,
}: PageProps) {
  const user = await requireGroupOwner();
  const brand = await getBrand();
  const divisions = await getDivisions(user.legal_business_id);
  // 1 Jan 2027 (migration 160): each division's staff web address, if set (none before 160 is run).
  const hosts = new Map<number, string>();
  try {
    const [hr] = await db.execute<RowDataPacket[]>(`SELECT host, division_id FROM acct_business_hosts WHERE legal_business_id = ? AND division_id IS NOT NULL AND status = 'ACTIVE'`, [user.legal_business_id]);
    for (const h of hr) hosts.set(Number(h.division_id), String(h.host));
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "ER_BAD_FIELD_ERROR" && code !== "ER_NO_SUCH_TABLE") throw e;
  }
  const params = await searchParams;

  const activeCount = divisions.filter(
    (division) => division.status === "ACTIVE"
  ).length;

  const messages: Record<string, string> = {
    "Division created successfully.": "Division created successfully.",
    "Division updated successfully.": "Division updated successfully.",
    "Division code already exists.": "Division code already exists.",
    "Invalid division code.": "Invalid division code.",
    "No changes required.": "No changes required.",
    "Saved.": "Saved.",
    "Unable to create division.": "Unable to create division.",
    "Unable to update division.": "Unable to update division.",
    "Division not found.": "Division not found.",
    "Business not found.": "Business not found.",
    "Invalid division ID.": "Invalid division ID.",
    "Invalid division status.": "Invalid division status.",
    "Division name must contain 3 to 180 characters.":
      "Division name must contain 3 to 180 characters.",
    // 1 Jan 2027 (migration 160): the staff web address.
    "The staff web address must look like chits.abhiraminc.com.": "The staff web address must look like chits.abhiraminc.com.",
    "That web address is already used by the company or another division.": "That web address is already used by the company or another division.",
    "Staff web addresses need the database step 160_division_web_address. Paste it in the phpMyAdmin SQL tab, then save again.":
      "Staff web addresses need the database step 160_division_web_address. Paste it in the phpMyAdmin SQL tab, then save again.",
  };

  const message = params.message
    ? messages[params.message]
    : undefined;

  return (
    <div>
      <div className={styles.heading}>
        <h1>Business Divisions</h1>
        <p>
          Create and manage business activities under {brand.groupName}.
        </p>
      </div>

      {message && (
        <div
          role="status"
          className={
            params.status === "success"
              ? styles.successMessage
              : styles.errorMessage
          }
        >
          {message}
        </div>
      )}

      <div className={styles.summary}>
        <div className={styles.summaryCard}>
          <span>Total Divisions</span>
          <strong>{divisions.length}</strong>
        </div>

        <div className={styles.summaryCard}>
          <span>Active Divisions</span>
          <strong>{activeCount}</strong>
        </div>

        <div className={styles.summaryCard}>
          <span>Inactive Divisions</span>
          <strong>{divisions.length - activeCount}</strong>
        </div>
      </div>

      <section className={styles.card}>
        <h2>Add New Division</h2>

        <form action={createDivisionAction} className={styles.formGrid}>
          <div className={styles.formField}>
            <input
              id="divisionName"
              type="text"
              name="name"
              placeholder="e.g. Agriculture"
              minLength={3}
              maxLength={180}
              required
            />
          </div>

          <div className={styles.formField}>
            <label htmlFor="divisionTrade" style={{ fontWeight: 600 }}>What does it sell?</label>
            <select id="divisionTrade" name="trade_type" defaultValue="CLOTHING" required>
              {TRADE_TYPES.map((t) => <option key={t} value={t}>{TRADE_LABELS[t]}</option>)}
            </select>
            <small style={{ color: "#64748b" }}>What it sells decides its forms (size words, batch and expiry, IMEI...). Clothing works exactly as today.</small>
          </div>

          <div className={styles.formSubmit}>
            <button type="submit" className={styles.primaryButton}>
              Create Division
            </button>
          </div>
        </form>
      </section>

      <section className={styles.card}>
        <h2>Division Register</h2>

        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Code</th>
                <th>Division Name</th>
                <th>Sells</th>
                <th>Status</th>
                <th>Created On</th>
                <th>Action</th>
              </tr>
            </thead>

            <tbody>
              {divisions.map((division) => (
                <tr key={division.id}>
                  <td>
                    <strong>{division.code}</strong>
                  </td>

                  <td>{division.name}</td>

                  <td>{TRADE_LABELS[asTrade((division as { trade_type?: string }).trade_type)]}</td>

                  <td>
                    <span
                      className={
                        division.status === "ACTIVE"
                          ? styles.status
                          : styles.inactiveStatus
                      }
                    >
                      {division.status}
                    </span>
                  </td>

                  <td>{division.created_at}</td>

                  <td>
                    <details className={styles.editDetails}>
                      <summary>Edit</summary>

                      <form
                        action={updateDivisionAction}
                        className={styles.editForm}
                      >
                        <input
                          type="hidden"
                          name="divisionId"
                          value={division.id}
                        />

                        <label htmlFor={`name-${division.id}`}>
                          Division Name
                        </label>

                        <input
                          id={`name-${division.id}`}
                          name="name"
                          defaultValue={division.name}
                          minLength={3}
                          maxLength={180}
                          required
                        />

                        <label htmlFor={`trade-${division.id}`}>
                          Sells
                        </label>

                        <select
                          id={`trade-${division.id}`}
                          name="trade_type"
                          defaultValue={asTrade((division as { trade_type?: string }).trade_type)}
                        >
                          {TRADE_TYPES.map((t) => <option key={t} value={t}>{TRADE_LABELS[t]}</option>)}
                        </select>

                        <label htmlFor={`host-${division.id}`}>
                          Staff web address (optional)
                        </label>
                        <input
                          id={`host-${division.id}`}
                          name="web_host"
                          defaultValue={hosts.get(division.id) ?? ""}
                          placeholder="chits.abhiraminc.com"
                          maxLength={190}
                        />
                        <small>Staff who sign in here see only this division. Add the same address at your hosting and DNS.</small>

                        <label htmlFor={`status-${division.id}`}>
                          Status
                        </label>

                        <select
                          id={`status-${division.id}`}
                          name="status"
                          defaultValue={division.status}
                        >
                          <option value="ACTIVE">Active</option>
                          <option value="INACTIVE">Inactive</option>
                        </select>

                        <button
                          type="submit"
                          className={styles.primaryButton}
                        >
                          Save Changes
                        </button>
                      </form>
                    </details>
                  </td>
                </tr>
              ))}

              {divisions.length === 0 && (
                <tr>
                  <td colSpan={6}>
                    No divisions have been created.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <DivisionChecklist businessId={user.legal_business_id} />
    </div>
  );
}

import mysql from "mysql2/promise";
const pool = mysql.createPool({ host: "127.0.0.1", user: "acct", password: "acctpw", database: "acct_ci_test" });
const [r] = await pool.execute(`SELECT d.id, d.status, d.uploaded_at, NOW() AS n,
  (SELECT JSON_VALUE(a.details_json, '$.replace') FROM acct_audit_events a WHERE a.legal_business_id = d.legal_business_id AND a.action = 'TAX_RECEIPT_UPLOAD_STARTED' AND a.subject_id = d.challan_id AND JSON_VALUE(a.details_json, '$.documentId') = d.id ORDER BY a.id DESC LIMIT 1) AS want_replace
  FROM acct_tax_documents d WHERE d.id IN (12,13)`);
console.log(r);
const [t] = await pool.query("SELECT @@time_zone tz, @@system_time_zone s");
console.log(t);
await pool.end();

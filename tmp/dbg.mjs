import mysql from "mysql2/promise";
const pool = mysql.createPool({ host: "127.0.0.1", user: "acct", password: "acctpw", database: "acct_ci_test" });
const [r] = await pool.query("SELECT id, challan_id, status, uploaded_at, NOW() n, uploaded_at <= NOW() - INTERVAL 0 MINUTE ok FROM acct_tax_documents WHERE status='UPLOADING' ORDER BY id DESC LIMIT 3");
console.log(r);
const [a] = await pool.query("SELECT subject_id, details_json FROM acct_audit_events WHERE action='TAX_RECEIPT_UPLOAD_STARTED' ORDER BY id DESC LIMIT 2");
console.log(a);
await pool.end();

import { Suspense } from "react";
import Link from "next/link";

import { requireGroupOwner } from "@/lib/auth";
import { getDivisions } from "@/lib/business-master";
import { archiveDocumentAction } from "@/lib/document-actions";
import { DOCUMENT_TYPES, getArchivedBusinessDocuments, getBusinessDocuments } from "@/lib/business-documents";
import { getBrand } from "@/lib/brand";
import { PageHeader } from "@/components/ui";
import styles from "../masters.module.css";

type Props = { searchParams: Promise<{ document?: string }> };

/**
 * Business documents (owner, 7 Dec 2026: their own place, not inside Set-up): registration papers,
 * licences and agreements of the group or a division, kept private, with archived ones below.
 */
export default function DocumentsPage(props: Props) {
  return (
    <Suspense fallback={<div className={styles.card}>Loading documents…</div>}>
      <DocumentsContent {...props} />
    </Suspense>
  );
}

async function DocumentsContent({ searchParams }: Props) {
  const params = await searchParams;
  const user = await requireGroupOwner();
  const brand = await getBrand();
  const [documents, archivedDocuments, divisions] = await Promise.all([
    getBusinessDocuments(user.legal_business_id),
    getArchivedBusinessDocuments(user.legal_business_id),
    getDivisions(user.legal_business_id),
  ]);

  return (
    <div>
      <PageHeader
        title="Documents"
        intro="Registration papers, licences and agreements of the group and each division. Only you can open them. For printed bills and vouchers see Printed papers."
        actions={<Link href="/accounting/documents">Printed papers</Link>}
      />

      <section className={styles.card}>
        <h2>Business Documents</h2>

        <p className={styles.sectionDescription}>
          Upload and maintain business registration documents.
          Documents are restricted to authorized users.
        </p>

        {params.document === "uploaded" && (
          <p className={styles.successNotice}>
            Document uploaded successfully.
          </p>
        )}

        {params.document &&
          params.document !== "uploaded" &&
          params.document !== "archived" &&
          params.document !== "already-archived" &&
          !params.document.startsWith("archive-") && (
            <p className={styles.errorNotice}>
              {params.document === "too-large"
                ? "Document exceeds the 5 MB limit."
                : params.document === "invalid-type"
                  ? "Only valid PDF, JPG and PNG files are allowed."
                  : params.document === "forbidden"
                    ? "The upload did not come from this page. Open Group, choose the file again and press Upload."
                    : "Document upload failed. Check the file and try again."}
            </p>
          )}

        {params.document === "archived" && (
          <p role="status" className={styles.successNotice}>
            Document archived successfully.
          </p>
        )}

        {params.document?.startsWith("archive-") && (
          <p role="alert" className={styles.errorNotice}>
            Unable to archive the selected document.
          </p>
        )}

        <form
          action="/api/documents"
          method="POST"
          encType="multipart/form-data"
          className={styles.editGrid}
        >
          <label>
            Business / Division
            <select name="division_id" defaultValue="">
              <option value="">{brand.groupName}</option>
              {divisions
                .filter((division) => division.status === "ACTIVE")
                .map((division) => (
                  <option key={division.id} value={division.id}>
                    {division.name}
                  </option>
                ))}
            </select>
          </label>

          <label>
            Document Type
            <select name="document_type" required>
              {DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>

          <label>
            Select Document
            <input
              type="file"
              name="document"
              accept=".pdf,.jpg,.jpeg,.png"
              required
            />
          </label>

          <div className={styles.formActions}>
            <button type="submit">Upload Document</button>
          </div>
        </form>

        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Business / Division</th>
                <th>Uploaded</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((document) => (
                <tr key={document.id}>
                  <td>{document.document_name}</td>
                  <td>
                    {document.document_type.replaceAll("_", " ")}
                  </td>
                  <td>{document.division_name ?? `${brand.groupName}`}</td>
                  <td>{document.uploaded_at}</td>
                  <td>
                    <div className={styles.documentActions}>
                      <a
                        href={`/api/documents/${document.id}/preview`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.documentLink}
                      >
                        View PDF
                      </a>

                      <Link
                        href={`/api/documents/${document.id}`}
                        className={styles.documentLink}
                      >
                        Download
                      </Link>

                      <details className={styles.editDetails}>
                        <summary>Archive</summary>

                        <form
                          action={archiveDocumentAction}
                          className={styles.editForm}
                        >
                          <input
                            type="hidden"
                            name="document_id"
                            value={document.id}
                          />

                          <label>Reason for archival</label>

                          <textarea
                            name="archive_reason"
                            rows={3}
                            minLength={5}
                            maxLength={500}
                            required
                            placeholder="e.g. Replaced by updated GST certificate"
                          />

                          <button
                            type="submit"
                            className={styles.archiveButton}
                          >
                            Confirm Archive
                          </button>
                        </form>
                      </details>
                    </div>
                  </td>
                </tr>
              ))}
              {documents.length === 0 && (
                <tr>
                  <td colSpan={5}>No documents uploaded yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card}>
        <h2>Archived Documents</h2>

        <p className={styles.sectionDescription}>
          Historical business documents retained for audit
          and reference purposes.
        </p>

        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Division</th>
                <th>Archived On</th>
                <th>Reason</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {archivedDocuments.map((document) => (
                <tr key={document.id}>
                  <td>{document.document_name}</td>
                  <td>
                    {document.document_type.replaceAll("_", " ")}
                  </td>
                  <td>{document.division_name ?? `${brand.groupName}`}</td>
                  <td>{document.archived_at ?? "—"}</td>
                  <td>{document.archive_reason ?? "—"}</td>
                  <td>
                    <Link
                      href={`/api/documents/${document.id}`}
                      className={styles.documentLink}
                    >
                      Download
                    </Link>
                  </td>
                </tr>
              ))}

              {archivedDocuments.length === 0 && (
                <tr>
                  <td colSpan={6}>No archived documents.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

    </div>
  );
}

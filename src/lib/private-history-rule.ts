/**
 * Author: Ravi Shanker Vidapalapati
 * Created (24 Dec 2026, review D35-01): the rule that keeps private lines out of the shared history, pure (no
 * database) so the backup, the screens and the tests use the same words. A shared history line whose subject starts
 * with PERSONAL_ belongs to one owner's My money and is never shown or copied for the company.
 */
export const notPrivate = (alias = "") => {
  const col = `${alias ? `${alias}.` : ""}subject_type`;
  return `(${col} IS NULL OR ${col} NOT LIKE 'PERSONAL\\_%')`;
};

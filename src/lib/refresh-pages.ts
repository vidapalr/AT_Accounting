/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70, review D16e "screen refresh failed after saving"): refreshes the pages that
 * show a saved record. A failure to refresh is logged and never turns a saved record into an error: the person is
 * still told it was saved (the page shows the new data on the next visit).
 */
import "server-only";
import { revalidatePath } from "next/cache";

export function refreshPages(...paths: string[]): void {
  for (const p of paths) {
    try {
      revalidatePath(p);
    } catch (e) {
      console.error(`Refresh of ${p} failed after a save (the save stands):`, e);
    }
  }
}

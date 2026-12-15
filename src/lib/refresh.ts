/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review D11-01): the one way screens are refreshed after a committed save
 * (see refresh-quietly.ts). Returns the paths that could not be refreshed (logged, never shown as a failure).
 */
import "server-only";
import { revalidatePath } from "next/cache";

import { refreshQuietly } from "@/lib/refresh-quietly";

export function refreshScreens(...paths: string[]): string[] {
  return refreshQuietly((p) => revalidatePath(p), paths);
}

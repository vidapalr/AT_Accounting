/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review D11-01): refreshing screens after money was saved must never change what
 * the person is told. Before: each screen called revalidatePath directly after the save had committed; if that threw,
 * the person saw an error for a save that HAD happened and might enter it again. Now: every refresh after a committed
 * save goes through refreshQuietly; a failure is logged and the saved outcome is still shown.
 * Pure (the refresh function is passed in), so it is unit-tested; screens use refreshScreens in refresh.ts.
 */
export function refreshQuietly(refresh: (path: string) => void, paths: string[]): string[] {
  const failed: string[] = [];
  for (const p of paths) {
    try {
      refresh(p);
    } catch (e) {
      failed.push(p);
      console.warn(`Screen not refreshed (${p}):`, (e as Error)?.message ?? e);
    }
  }
  return failed;
}

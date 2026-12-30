/*
 * Moves every value locked with the master key from the key before to the
 * current one (docs/RUNBOOK.md, "Replacing keys"):
 *
 *   node scripts/ops/with-prod.mjs npx tsx scripts/ops/reseal.ts          counts, changes nothing
 *   node scripts/ops/with-prod.mjs npx tsx scripts/ops/reseal.ts --yes    does it
 *
 * Both keys come from the environment. It can be stopped at any moment and
 * run again: a value already under the current key is counted and left alone.
 * It prints numbers and row ids, never a value or a key.
 */
import { pathToFileURL } from "node:url";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { lock, MASTER_KEY, MASTER_KEY_BEFORE, masterKeys, schoolSecretOwner, tokenOwner, unlock, type Sealed } from "../../src/lib/master-key";

export const TABLES = ["cloudConnections", "githubAccounts", "secretRecords"] as const;
type Table = (typeof TABLES)[number];
type Row = { id: string; sealed: Sealed; owner: string; about: string };
export type Store = {
  page(table: Table, cursor: string | null): Promise<{ rows: Row[]; cursor: string | null }>;
  put(table: Table, rows: { id: string; was: string; sealed: Sealed }[]): Promise<number>;
};
export type Count = { done: number; left: number; unreadable: string[] };

/** One walk over a table. `write` false only counts. */
export async function resealTable(store: Store, table: Table, keys: Buffer[], write: boolean, say: (count: Count) => void = () => undefined): Promise<Count> {
  const count: Count = { done: 0, left: 0, unreadable: [] };
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<Store["page"]>> = await store.page(table, cursor);
    const moved: { id: string; was: string; sealed: Sealed }[] = [];
    for (const row of page.rows) {
      const owner = table === "secretRecords" ? schoolSecretOwner(row.owner, row.about) : tokenOwner(row.owner, row.about);
      const opened = unlock(row.sealed, owner, keys);
      if (!opened) count.unreadable.push(row.id);
      else if (opened.key === 0) count.done += 1;
      else if (!write) count.left += 1;
      else {
        const sealed = lock(opened.value, owner, row.sealed.keyVersion, keys[0]);
        // Never put back what wouldn't open again.
        if (unlock(sealed, owner, [keys[0]!])?.value !== opened.value) throw new Error("A value didn't open after it was locked again. Nothing of this page was changed.");
        moved.push({ id: row.id, was: row.sealed.ciphertext, sealed });
      }
    }
    if (moved.length) {
      const put = await store.put(table, moved);
      count.done += put;
      count.left += moved.length - put;
    }
    cursor = page.cursor;
    say(count);
  } while (cursor);
  return count;
}

function storeOf(url: string, key: string): Store {
  const client = new ConvexHttpClient(url, { logger: false });
  (client as unknown as { setAdminAuth(token: string): void }).setAdminAuth(key);
  return {
    page: (table, cursor) => client.query(makeFunctionReference<"query">("resealing:page"), { table, cursor }),
    put: (table, rows) => client.mutation(makeFunctionReference<"mutation">("resealing:put"), { table, rows }),
  };
}

async function main() {
  const write = process.argv.includes("--yes");
  const url = process.env.CONVEX_SELF_HOSTED_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL;
  const admin = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY ?? process.env.CONVEX_DEPLOY_KEY;
  if (!url || !admin) throw new Error("NEXT_PUBLIC_CONVEX_URL or CONVEX_DEPLOY_KEY is missing.");
  const keys = masterKeys();
  if (keys.length < 2) throw new Error(`${MASTER_KEY_BEFORE} is missing: it holds the old key, ${MASTER_KEY} the new one.`);
  if (keys[0].equals(keys[1]!)) throw new Error(`${MASTER_KEY} and ${MASTER_KEY_BEFORE} are the same key.`);
  const store = storeOf(url, admin);
  let left = 0;
  for (const table of TABLES) {
    const count = await resealTable(store, table, keys, write, (now) => process.stdout.write(`\r${table}: ${now.done} done, ${now.left} left`));
    left += count.left;
    process.stdout.write(`\r${table}: ${count.done} done, ${count.left} left, ${count.unreadable.length} open with neither key\n`);
    if (count.unreadable.length) console.log(`  ${count.unreadable.slice(0, 50).join(" ")}`);
  }
  console.log(!left ? "Nothing is left under the old key." : write ? "Some changed while this ran. Run it again." : "Nothing was changed. Add --yes to do it.");
  if (left && write) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "It failed.");
    process.exit(1);
  });

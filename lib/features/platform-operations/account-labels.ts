// Names and roles of accounts shown to the administration and to the support operators (p5.5, p5.o3).
// A decoration of data already admitted: when a name cannot be read, the row simply has none.
export type AccountLabel = { name: string; role: string };
type Rpc = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
type Table = { from(table: string): unknown };

function collect(rows: unknown): Map<string, AccountLabel> {
  const found = new Map<string, AccountLabel>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const { id, name, full_name, role } = (row ?? {}) as { id?: unknown; name?: unknown; full_name?: unknown; role?: unknown };
    const label = typeof name === "string" ? name : full_name;
    if (typeof id === "string" && typeof label === "string" && label.trim() && typeof role === "string") found.set(id, { name: label, role });
  }
  return found;
}
const distinct = (ids: readonly (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => typeof id === "string"))].slice(0, 200);

/** With the caller's session: public.platform_account_labels decides what this caller may read. */
export async function accountLabels(db: Rpc, ids: readonly (string | null | undefined)[]): Promise<Map<string, AccountLabel>> {
  const wanted = distinct(ids);
  if (!wanted.length) return new Map();
  try {
    const result = await db.rpc("platform_account_labels", { p_ids: wanted });
    return result.error ? new Map() : collect(result.data);
  } catch { return new Map(); }
}
/** With the service client, only after the caller's administrator role has been established. */
export async function accountLabelsAsAdmin(admin: Table, ids: readonly (string | null | undefined)[]): Promise<Map<string, AccountLabel>> {
  const wanted = distinct(ids);
  if (!wanted.length) return new Map();
  try {
    const query = admin.from("profiles") as { select(columns: string): { in(column: string, values: string[]): { limit(count: number): PromiseLike<{ data: unknown; error: unknown }> } } };
    const result = await query.select("id,full_name,role").in("id", wanted).limit(200);
    return result.error ? new Map() : collect(result.data);
  } catch { return new Map(); }
}

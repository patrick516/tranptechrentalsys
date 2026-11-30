/** Case-insensitive "does any of these fields contain the query" helper for
 * the ?q= filters that the global search hands off to list pages. An empty
 * query matches everything, so pages can filter unconditionally. */
export function matchesQuery(
  query: string,
  ...fields: Array<string | null | undefined>
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((field) => (field ?? "").toLowerCase().includes(q));
}

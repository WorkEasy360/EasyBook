/** An in-app path with a query string — pass the result through appHref(). */
export function reportHref(path: string, query: Record<string, string>): string {
  const search = new URLSearchParams(query).toString();
  return search ? `${path}?${search}` : path;
}

export class ApiError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

/** Calls our API and throws the server's own message when it refuses. */
export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error?.message ?? "Twiggy didn't respond. Check your connection and try again.", data?.error?.code);
  return data as T;
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

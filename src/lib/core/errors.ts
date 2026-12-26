export const ERROR_STATUS = {
  UNAUTHORIZED: 401,
  INVALID_INPUT: 400,
  RATE_LIMITED: 429,
  EMAIL_TAKEN: 409,
  RESTAURANT_NOT_FOUND: 404,
  DISH_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  OUT_OF_DELIVERY_AREA: 422,
  RESTAURANT_CLOSED: 422,
  DIET_CONFLICT: 422,
  ALLERGEN_CONFLICT: 422,
  DIFFERENT_RESTAURANT: 409,
  OVER_MAX_TOTAL: 422,
  NOT_IN_CART: 404,
  QUANTITY_LIMIT: 422,
  CART_EMPTY: 422,
  CONFIRMATION_INVALID: 422,
  CONFIRMATION_EXPIRED: 422,
  CONFIRMATION_USED: 409,
  CART_CHANGED: 409,
  NOT_CANCELLABLE: 409,
  CHAT_NOT_FOUND: 404,
  GROUP_LINK_INVALID: 404,
  ASSISTANT_OFFLINE: 503,
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;

/** Postgres refuses NUL characters in text. That is the caller's mistake, not a crash. */
export const isBadText = (e: unknown) =>
  e instanceof Error && e.cause instanceof Error && ["22021", "22P05"].includes((e.cause as { code?: string }).code ?? "");

/**
 * Logs a failure without what the user sent. The database driver's own message lists every query parameter, which
 * can include an email or a password hash.
 */
export function logProblem(where: string, e: unknown): void {
  const root = e instanceof Error && e.cause instanceof Error ? e.cause : e;
  if (!(root instanceof Error)) return console.error(where, String(root).slice(0, 200));
  console.error(where, root.name, (root as { code?: string }).code ?? "", root.message.split("\n")[0]!.slice(0, 200), root.stack?.split("\n").slice(1, 4).join("\n") ?? "");
}

export const isDuplicate = (e: unknown) => e instanceof Error && (e.cause as { code?: string } | undefined)?.code === "23505";

/** An expected refusal. The message is written for the person ordering, and names the way forward. */
export class CommerceError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}

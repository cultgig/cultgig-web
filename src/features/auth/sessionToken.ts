type TokenGetter = () => Promise<string | null>;
type SignOutHandler = () => Promise<void>;

let tokenGetter: TokenGetter | null = null;
let signOutHandler: SignOutHandler | null = null;

export function setClerkSessionHandlers(handlers: {
  getToken: TokenGetter;
  signOut: SignOutHandler;
} | null): void {
  tokenGetter = handlers?.getToken ?? null;
  signOutHandler = handlers?.signOut ?? null;
}

/** During a Clerk outage a token request can hang; give up and carry on signed out. */
export const TOKEN_TIMEOUT_MS = 8_000;

export async function getClerkSessionToken(): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      requestToken(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), TOKEN_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function requestToken(): Promise<string | null> {
  if (tokenGetter) return tokenGetter();
  if (typeof window === "undefined") return null;
  const clerk = (window as Window & {
    Clerk?: { session?: { getToken(): Promise<string | null> } | null };
  }).Clerk;
  return (await clerk?.session?.getToken()) ?? null;
}

export async function clerkSignOut(): Promise<void> {
  if (signOutHandler) {
    await signOutHandler();
    return;
  }
  if (typeof window !== "undefined") {
    const clerk = (window as Window & { Clerk?: { signOut(): Promise<void> } }).Clerk;
    if (clerk?.signOut) {
      await clerk.signOut();
      return;
    }
  }
  throw new Error("Clerk sign-out is not ready yet. Please try again.");
}

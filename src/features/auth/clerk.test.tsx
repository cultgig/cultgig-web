import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketplaceSnapshot, SessionProfile } from "@/services/backend/types";

/* Production mode with Clerk replaced by a controllable stand-in. */
const clerk = vi.hoisted(() => ({
  userId: null as string | null,
  signOut: vi.fn(async () => undefined),
  signInProps: null as Record<string, unknown> | null,
  signUpProps: null as Record<string, unknown> | null,
}));
const posthogReset = vi.hoisted(() => vi.fn());

vi.mock("@clerk/react", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: Boolean(clerk.userId), userId: clerk.userId }),
  useUser: () => ({ user: clerk.userId ? { id: clerk.userId } : null }),
  useClerk: () => ({ signOut: clerk.signOut, openUserProfile: vi.fn() }),
  ClerkLoading: () => null,
  ClerkFailed: () => null,
  SignIn: (props: Record<string, unknown>) => {
    clerk.signInProps = props;
    return <p>clerk sign-in form</p>;
  },
  SignUp: (props: Record<string, unknown>) => {
    clerk.signUpProps = props;
    return <p>clerk sign-up form</p>;
  },
}));
vi.mock("@/config/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/env")>()),
  isDemoMode: false,
  clerkEnabled: true,
}));
vi.mock("@/lib/posthog", () => ({
  identifyPostHogUser: vi.fn(),
  resetPostHogUser: posthogReset,
  capturePostHogException: vi.fn(),
  trackEvent: vi.fn(),
}));

const { resolveRoute } = await import("@/app/routes");
const { RouterProvider, useRouter } = await import("@/lib/router");
const { MarketplaceProvider } = await import("@/state/MarketplaceContext");
const { createApiBackend } = await import("@/services/backend/apiBackend");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ClerkSessionBridge } = await import("./ClerkSessionBridge");
const { postAuthDestination } = await import("./session");

type Roles = SessionProfile["roles"];

/** A fake API that behaves like the server: it holds the roles and records every action. */
function fakeApi(initialRoles: Roles, { artistComplete = false } = {}) {
  let roles = [...initialRoles];
  const actions: string[] = [];
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const { action, input } = JSON.parse(String(init?.body)) as { action: string; input: { role?: Roles[number] } };
    actions.push(input.role ? `${action}:${input.role}` : action);
    if (action === "addRole" && input.role && !roles.includes(input.role)) roles.push(input.role);
    const completedAt = artistComplete ? "2026-01-01T00:00:00.000Z" : null;
    const account = { roles, onboarding: { artist: { step: 0, completedAt }, client: { step: 0, completedAt: null } } };
    const viewer = clerk.userId
      ? { id: clerk.userId, email: "a@example.com", displayName: "Asha", roles, activeRole: roles[0] ?? "client", avatarUrl: "", phone: "", city: "", onboarding: { artist: artistComplete ? "complete" : "not_started", client: "not_started" } }
      : null;
    const snapshot = { viewer, settings: null, artists: [], myArtistProfile: null, myClientProfile: null, gigs: [], applications: [], conversations: [], bookings: [], notifications: [], savedArtistIds: [], reviews: [], supportTickets: [] } as unknown as MarketplaceSnapshot;
    const onboarding = {
      step: 2,
      completedSteps: [1],
      profile: {
        displayName: "Asha",
        primaryCategory: "",
        city: "",
        state: "",
        quickAnswers: {},
        avatar: { publicId: "", url: "" },
        cover: { publicId: "", url: "" },
        tagline: "",
        bio: "",
        languages: [],
        experienceYears: 0,
        socials: { instagram: "", youtube: "", website: "" },
      },
      services: [],
      availability: { weekly: Array.from({ length: 7 }, (_, day) => ({ day, available: day < 5 })), leadTimeDays: 0, maxBookingsPerDay: 1 },
      consents: {
        termsAccepted: false,
        privacyAccepted: false,
        artistAgreementAccepted: false,
        adultConfirmed: false,
      },
      completedAt: null,
      missing: [],
    };
    const data = action === "snapshot"
      ? snapshot
      : action === "getOnboarding" || action === "saveOnboardingStep"
        ? onboarding
        : account;
    return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
  });
  const backend = createApiBackend({ baseUrl: "https://api.example.test", getToken: async () => (clerk.userId ? "token" : null), fetch: fetch as typeof globalThis.fetch });
  return { backend, actions, fetch };
}

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

/** Only the auth screens render for real; other destinations are asserted by URL. */
function renderAt(path: string, api: ReturnType<typeof fakeApi>) {
  window.history.pushState(null, "", path);
  const tree = () => (
    <RouterProvider>
      <MarketplaceProvider backend={api.backend}>
        <ClerkSessionBridge />
        <TooltipProvider>
          <Routes />
        </TooltipProvider>
      </MarketplaceProvider>
    </RouterProvider>
  );
  const view = render(tree());
  return { ...view, rerenderApp: () => view.rerender(tree()) };
}

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.sessionStorage.clear();
  clerk.userId = null;
  clerk.signInProps = null;
  clerk.signUpProps = null;
  posthogReset.mockClear();
});
afterEach(() => vi.clearAllMocks());

describe("Clerk sign-in and sign-up pages", () => {
  it("renders Clerk with path routing and no credential fields of our own", async () => {
    const view = renderAt("/sign-in", fakeApi([]));
    expect(await screen.findByText("clerk sign-in form")).toBeInTheDocument();
    expect(clerk.signInProps).toMatchObject({ routing: "path", path: "/sign-in", forceRedirectUrl: "/auth/callback" });
    expect(view.container.querySelector("input")).toBeNull();
  });

  it("keeps rendering Clerk on its sub-steps", async () => {
    renderAt("/sign-up/verify-email-address", fakeApi([]));
    expect(await screen.findByText("clerk sign-up form")).toBeInTheDocument();
  });

  it("stores the artist intent in sessionStorage only", async () => {
    window.localStorage.clear();
    renderAt("/sign-up?role=artist", fakeApi([]));
    await waitFor(() => expect(window.sessionStorage.getItem("cultgig:role-intent")).toBe("artist"));
    expect(window.localStorage.length).toBe(0);
  });
});

describe("after sign-in", () => {
  it("calls me, then addRole with the stored intent, then routes to artist onboarding", async () => {
    clerk.userId = "user_1";
    window.sessionStorage.setItem("cultgig:role-intent", "artist");
    const api = fakeApi([]);
    renderAt("/auth/callback", api);

    await waitFor(() => expect(window.location.pathname).toBe("/onboarding/artist"));
    const sessionCalls = api.actions.filter((a) => a !== "snapshot");
    expect(sessionCalls.slice(0, 2)).toEqual(["me", "addRole:artist"]);
    expect(window.sessionStorage.getItem("cultgig:role-intent")).toBeNull();
  });

  it("sends an account with no roles to the role chooser without adding one", async () => {
    clerk.userId = "user_1";
    const api = fakeApi([]);
    renderAt("/auth/callback", api);

    await waitFor(() => expect(window.location.pathname).toBe("/onboarding"));
    expect(api.actions.some((a) => a.startsWith("addRole"))).toBe(false);
  });

  it("routes from what the server reports", () => {
    const profile = (roles: Roles, artist: "complete" | "not_started" = "not_started"): SessionProfile => ({ roles, onboarding: { artist, client: "not_started" } });
    expect(postAuthDestination(profile([]), "/artist/earnings")).toBe("/onboarding");
    expect(postAuthDestination(profile(["artist"]), null)).toBe("/onboarding/artist");
    expect(postAuthDestination(profile(["artist"], "complete"), null)).toBe("/artist/dashboard");
    expect(postAuthDestination(profile(["client"]), null)).toBe("/artist/dashboard");
    expect(postAuthDestination(profile(["client"]), "/messages")).toBe("/messages");
  });
});

describe("guards", () => {
  it("sends signed-out visitors to sign-in with the page they wanted", async () => {
    renderAt("/artist/earnings", fakeApi([]));
    await waitFor(() => expect(window.location.pathname).toBe("/sign-in"));
    expect(window.location.search).toBe("?redirect=%2Fartist%2Fearnings");
    await waitFor(() => expect(window.sessionStorage.getItem("cultgig:redirect")).toBe("/artist/earnings"));
  });

  it("offers a client-only account the artist role instead of an error", async () => {
    clerk.userId = "user_1";
    const api = fakeApi(["client"]);
    renderAt("/artist/dashboard", api);

    expect(await screen.findByRole("heading", { name: "Become an artist" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Become an artist" }));
    await waitFor(() => expect(window.location.pathname).toBe("/onboarding/artist"));
    expect(api.actions).toContain("addRole:artist");
  });
});

describe("sign-out", () => {
  it("clears cached account data, stored wishes and the analytics identity", async () => {
    clerk.userId = "user_1";
    const api = fakeApi(["client"]);
    const view = renderAt("/artist/dashboard", api);
    await screen.findByRole("heading", { name: "Become an artist" });
    window.sessionStorage.setItem("cultgig:role-intent", "artist");
    window.sessionStorage.setItem("cultgig:redirect", "/artist/earnings");
    posthogReset.mockClear();

    clerk.userId = null; // the session ended, from any source
    view.rerenderApp();

    await waitFor(() => expect(window.location.pathname).toBe("/sign-in"));
    expect(posthogReset).toHaveBeenCalled();
    expect(window.sessionStorage.getItem("cultgig:role-intent")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Become an artist" })).not.toBeInTheDocument();
  });
});

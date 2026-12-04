import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

/**
 * Minimal History-API router (kept from the original codebase, extended with pattern matching,
 * redirects and a stable `query`). Cloudflare Pages rewrites SPA paths to index.html (public/_redirects).
 */

interface RouterContextValue {
  pathname: string;
  search: string;
  query: URLSearchParams;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

const NAVIGATE_EVENT = "cultgig:navigate";

/**
 * Navigate from anywhere, including code outside the React tree (Clerk's routerPush/routerReplace).
 * Same-origin URLs go through the History API; anything else is a normal page load.
 */
export function navigateTo(to: string, options?: { replace?: boolean }) {
  const url = new URL(to, window.location.origin);
  if (url.origin !== window.location.origin) {
    if (options?.replace) window.location.replace(url.toString());
    else window.location.assign(url.toString());
    return;
  }
  const target = `${url.pathname}${url.search}${url.hash}`;
  if (options?.replace) window.history.replaceState(null, "", target);
  else window.history.pushState(null, "", target);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  if (url.hash) {
    // getElementById, not querySelector: a hash such as "#/step" is not a valid CSS selector.
    requestAnimationFrame(() => document.getElementById(url.hash.slice(1))?.scrollIntoView({ behavior: "smooth" }));
  } else {
    window.scrollTo({ top: 0, behavior: "auto" });
  }
}

function currentLocation() {
  return { pathname: window.location.pathname || "/", search: window.location.search || "" };
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useState(currentLocation);

  useEffect(() => {
    const sync = () => setLocation(currentLocation());
    window.addEventListener("popstate", sync);
    window.addEventListener(NAVIGATE_EVENT, sync);
    sync(); // catch a navigation that happened before this effect subscribed
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(NAVIGATE_EVENT, sync);
    };
  }, []);

  const query = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const value = useMemo(() => ({ ...location, query, navigate: navigateTo }), [location, query]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter() {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error("useRouter must be used inside RouterProvider");
  return ctx;
}

/** Match `/messages/:id` and `/sign-in/*` style patterns. Returns params or null. */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const clean = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (pattern.endsWith("/*")) {
    const base = pattern.slice(0, -2);
    return clean === base || clean.startsWith(`${base}/`) ? {} : null;
  }
  const p = pattern.split("/");
  const s = clean.split("/");
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) {
      if (!s[i]) return null;
      try {
        params[p[i].slice(1)] = decodeURIComponent(s[i]);
      } catch {
        return null;
      }
    } else if (p[i] !== s[i]) {
      return null;
    }
  }
  return params;
}

export function Navigate({ to, replace = true }: { to: string; replace?: boolean }) {
  const { navigate } = useRouter();
  useEffect(() => navigate(to, { replace }), [navigate, to, replace]);
  return null;
}

/** Only allow same-origin relative redirects (prevents open-redirect via ?redirect= / ?next=). */
export function safeNextPath(value: string | null, fallback: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || /[\u0000-\u001f]/.test(value)) return fallback;
  return value;
}

export const Link = React.forwardRef<
  HTMLAnchorElement,
  { to: string; children: React.ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>
>(function Link({ to, onClick, children, ...props }, ref) {
  const { navigate } = useRouter();
  const isExternal = /^https?:\/\//i.test(to) || to.startsWith("mailto:") || to.startsWith("tel:");

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || isExternal || props.target === "_blank" || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };

  return (
    <a ref={ref} href={to} onClick={handleClick} {...(isExternal ? { rel: "noopener noreferrer" } : {})} {...props}>
      {children}
    </a>
  );
});

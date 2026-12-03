import type { SessionProfile } from "../../services/backend/types";
import { resetPostHogUser } from "../../lib/posthog";
import { safeNextPath } from "../../lib/router";
import type { MarketplaceRole } from "../../types/marketplace";

/*
 * What survives the trip through Clerk's screens (including the Google redirect). Both values are
 * wishes from the browser, not permissions: the server decides which roles an account really has.
 */
const ROLE_INTENT_KEY = "cultgig:role-intent";
const REDIRECT_KEY = "cultgig:redirect";

function readKey(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // Storage disabled: sign-in still works, the user picks a role on the chooser instead.
  }
}

const isRole = (value: string | null): value is MarketplaceRole => value === "artist" || value === "client";

export function rememberRoleIntent(role: string | null) {
  if (isRole(role)) writeKey(ROLE_INTENT_KEY, role);
}

export function readRoleIntent(): MarketplaceRole | null {
  const value = readKey(ROLE_INTENT_KEY);
  return isRole(value) ? value : null;
}

export function clearRoleIntent() {
  writeKey(ROLE_INTENT_KEY, null);
}

export function rememberRedirect(path: string | null) {
  writeKey(REDIRECT_KEY, path && safeNextPath(path, "") ? path : null);
}

export function readRedirect(): string | null {
  return safeNextPath(readKey(REDIRECT_KEY), "") || null;
}

/** Forget everything tied to the person who was signed in. */
export function clearSessionCaches() {
  writeKey(ROLE_INTENT_KEY, null);
  writeKey(REDIRECT_KEY, null);
  resetPostHogUser();
}

/** Where to go once the server has told us who this is. */
export function postAuthDestination(profile: SessionProfile, redirect: string | null): string {
  if (!profile.roles.length) return "/onboarding";
  if (redirect) return redirect;
  if (profile.roles.includes("artist") && profile.onboarding.artist !== "complete") return "/onboarding/artist";
  return "/artist/dashboard";
}

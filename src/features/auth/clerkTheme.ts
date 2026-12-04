import type { ComponentProps } from "react";
import type { ClerkProvider, SignIn } from "@clerk/clerk-react";

type ProviderProps = ComponentProps<typeof ClerkProvider>;

/**
 * Clerk derives shades from the colours it is given, so it gets resolved values read from the CSS
 * variables in globals.css, which stays the only place colours are defined.
 */
function token(name: string): string | undefined {
  const channels = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return channels ? `rgb(${channels.split(/\s+/).join(", ")})` : undefined;
}

const color = (name: string) => `rgb(var(--${name}))`;
const buttonBase = { minHeight: "48px", borderRadius: "var(--radius)", fontFamily: "var(--font-sans)", fontSize: "15px", fontWeight: 500, textTransform: "none" as const };

/** Theme for every Clerk surface. Call after globals.css has loaded. */
export function buildClerkAppearance(): NonNullable<ProviderProps["appearance"]> {
  return {
    layout: { socialButtonsPlacement: "top", socialButtonsVariant: "blockButton", logoPlacement: "none" },
    variables: {
      colorPrimary: token("color-brand-primary"),
      colorTextOnPrimaryBackground: token("color-text-on-primary"),
      colorText: token("color-text-primary"),
      colorTextSecondary: token("color-text-secondary"),
      colorBackground: token("color-surface"),
      colorInputBackground: token("color-surface"),
      colorInputText: token("color-text-primary"),
      colorDanger: token("color-error"),
      colorSuccess: token("color-success"),
      colorWarning: token("color-warning"),
      fontFamily: "var(--font-sans)",
      fontFamilyButtons: "var(--font-sans)",
      borderRadius: "var(--radius)",
    },
    elements: {
      formButtonPrimary: {
        ...buttonBase,
        backgroundColor: color("color-brand-primary"),
        backgroundImage: "none",
        border: "0",
        boxShadow: "var(--shadow-xs)",
        "&:hover": { backgroundColor: color("color-brand-primary-hover") },
        "&:active": { backgroundColor: color("color-brand-primary-pressed") },
        "&::after": { display: "none" },
      },
      socialButtonsBlockButton: {
        ...buttonBase,
        backgroundColor: color("color-surface"),
        border: "1px solid var(--color-border)",
        boxShadow: "var(--shadow-xs)",
        "&:hover": { backgroundColor: color("color-surface-low") },
      },
      formFieldInput: { minHeight: "40px", borderRadius: "calc(var(--radius) - 2px)" },
      headerTitle: { fontFamily: "var(--font-display)", fontSize: "clamp(28px, 3vw, 36px)", fontWeight: 600, lineHeight: 1.12, letterSpacing: "-0.025em", color: color("color-text-strong") },
      headerSubtitle: { fontSize: "14px", lineHeight: "22px", color: color("color-text-secondary") },
      footerActionLink: { color: color("color-brand-primary"), fontWeight: 600 },
    },
  };
}

/**
 * The embedded sign-in and sign-up forms sit inside our own card, so Clerk's card is flattened and
 * its "no account? / have an account?" line is replaced by ours below the card.
 */
export const embeddedAppearance: NonNullable<ComponentProps<typeof SignIn>["appearance"]> = {
  elements: {
    rootBox: { width: "100%" },
    cardBox: { width: "100%", maxWidth: "100%", boxShadow: "none", border: "0", borderRadius: "0", overflow: "visible" },
    card: { padding: "0", boxShadow: "none", border: "0", background: "transparent", overflow: "visible" },
    header: { textAlign: "left" },
    footer: { background: "transparent" },
    footerAction__signIn: { display: "none" },
    footerAction__signUp: { display: "none" },
  },
};

const signInSubtitle = "Sign in to manage gigs, messages and bookings.";
const signUpSubtitle = "One account works for hiring and for offering your services. You can add the other role any time.";

export const clerkLocalization: NonNullable<ProviderProps["localization"]> = {
  signIn: { start: { title: "Welcome to Cultgig", titleCombined: "Welcome to Cultgig", subtitle: signInSubtitle, subtitleCombined: signInSubtitle } },
  signUp: { start: { title: "Create your Cultgig account", titleCombined: "Create your Cultgig account", subtitle: signUpSubtitle, subtitleCombined: signUpSubtitle } },
};

import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider } from "@clerk/clerk-react";
import App from "./app/App";
import { appConfig, clerkEnabled } from "./config/env";
import { buildClerkAppearance, clerkLocalization } from "./features/auth/clerkTheme";
import { initPostHog } from "./lib/posthog";
import { navigateTo } from "./lib/router";
import { ConfigurationErrorPage } from "./pages/shared/ConfigurationErrorPage";
import "./styles/globals.css";

void initPostHog();

// The two usual first visits: fetch that screen while the app starts, not after.
if (window.location.pathname === "/") void import("./pages/public/HomePage");
else if (window.location.pathname.startsWith("/artists/")) void import("./pages/public/ArtistProfilePage");

/** ClerkProvider throws on a malformed key; show the configuration screen instead of a blank page. */
class ClerkStartupBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? <ConfigurationErrorPage reason={this.state.error.message} /> : this.props.children;
  }
}

const app = clerkEnabled ? (
  <ClerkStartupBoundary>
    <ClerkProvider
      publishableKey={appConfig.clerkPublishableKey}
      routerPush={(to) => navigateTo(to)}
      routerReplace={(to) => navigateTo(to, { replace: true })}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      afterSignOutUrl="/"
      appearance={buildClerkAppearance()}
      localization={clerkLocalization}
    >
      <App />
    </ClerkProvider>
  </ClerkStartupBoundary>
) : (
  <App />
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {app}
  </StrictMode>
);

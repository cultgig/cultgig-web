import { lazy, type ComponentType, type ReactNode } from "react";
import { legalKinds, type LegalKind } from "@/pages/public/legalKinds";
import { matchPath, Navigate } from "@/lib/router";
import { heroImage } from "@/content/images";
import { preloadImage } from "@/lib/preload";
import { DESKTOP_MEDIA_QUERY } from "@/lib/viewport";
import { NotFoundState } from "@/components/shared/states";
import { RequireAuth, RequireRole } from "./guards";
function named<P extends object = object>(loader: () => Promise<Record<string, unknown>>, name: string) {
  return lazy(async () => ({ default: (await loader())[name] as ComponentType<P> }));
}

// Every page is code-split; main.tsx fetches the likely first one while the app starts.
const HomePage = named(() => import("@/pages/public/HomePage"), "HomePage");
const ExplorePage = named(() => import("@/pages/public/ExplorePage"), "ExplorePage");
const CategoriesIndexPage = named(() => import("@/pages/public/CategoriesPages"), "CategoriesIndexPage");
const CategoryDetailPage = named<{ slug: string }>(() => import("@/pages/public/CategoriesPages"), "CategoryDetailPage");
const CategoryCityPage = named<{ slug: string; citySegment: string }>(() => import("@/pages/public/CategoriesPages"), "CategoryCityPage");
const ArtistProfilePage = named<{ slug: string }>(() => import("@/pages/public/ArtistProfilePage"), "ArtistProfilePage");
const marketing = () => import("@/pages/public/MarketingPages");
const AboutPage = named(marketing, "AboutPage");
const FaqPage = named(marketing, "FaqPage");
const ForArtistsPage = named(marketing, "ForArtistsPage");
const ForBusinessesPage = named(marketing, "ForBusinessesPage");
const GuideDetailPage = named<{ slug: string }>(marketing, "GuideDetailPage");
const GuidesIndexPage = named(marketing, "GuidesIndexPage");
const HowItWorksPage = named(marketing, "HowItWorksPage");
const PricingPage = named(marketing, "PricingPage");
const TrustAndSafetyPage = named(marketing, "TrustAndSafetyPage");
const LegalDocumentPage = named<{ kind: LegalKind }>(() => import("@/pages/public/LegalPages"), "LegalDocumentPage");
const SupportPage = named(() => import("@/pages/public/SupportPage"), "SupportPage");
const AccessibilityPage = named(() => import("@/pages/public/AccessibilityPage"), "AccessibilityPage");
const auth = () => import("@/pages/auth/AuthPages");
const AuthCallbackPage = named(auth, "AuthCallbackPage");
const SignInPage = named(auth, "SignInPage");
const SignUpPage = named(auth, "SignUpPage");

// Signed-in areas are code-split so public visitors don't download workspace code.
const OnboardingChooser = lazy(() => import("@/pages/auth/OnboardingPages").then((m) => ({ default: m.OnboardingChooserPage })));
const ArtistOnboarding = lazy(() => import("@/pages/auth/OnboardingPages").then((m) => ({ default: m.ArtistOnboardingPage })));
const ClientOnboarding = lazy(() => import("@/pages/auth/OnboardingPages").then((m) => ({ default: m.ClientOnboardingPage })));

const ArtistDashboard = lazy(() => import("@/pages/artist/ArtistDashboardPage"));
const ArtistProfile = lazy(() => import("@/pages/artist/ArtistProfilePage"));
const ArtistProfileEdit = lazy(() => import("@/pages/artist/ArtistProfileEditPage"));
const ArtistPortfolio = lazy(() => import("@/pages/artist/ArtistPortfolioPage"));
const ArtistServices = lazy(() => import("@/pages/artist/ArtistServicesPage"));
const ArtistGigs = lazy(() => import("@/pages/artist/ArtistGigsPage"));
const ArtistGigDetail = lazy(() => import("@/pages/artist/ArtistGigDetailPage"));
const ArtistApplications = lazy(() => import("@/pages/artist/ArtistApplicationsPage"));
const ArtistProposals = lazy(() => import("@/pages/artist/ArtistProposalsPage"));
const ArtistAvailability = lazy(() => import("@/pages/artist/ArtistAvailabilityPage"));
const ArtistEarnings = lazy(() => import("@/pages/artist/ArtistEarningsPage"));
const ArtistReviews = lazy(() => import("@/pages/artist/ArtistReviewsPage"));
const ArtistPayoutSetup = lazy(() => import("@/pages/artist/ArtistPayoutSetupPage"));
const CommissionStatement = lazy(() => import("@/pages/artist/CommissionStatementPage"));

const ClientDashboard = lazy(() => import("@/pages/client/ClientDashboardPage"));
const ClientSaved = lazy(() => import("@/pages/client/ClientSavedArtistsPage"));
const ClientGigs = lazy(() => import("@/pages/client/ClientGigsPage"));
const ClientGigEditor = lazy(() => import("@/pages/client/ClientGigEditorPage"));
const ClientGigDetail = lazy(() => import("@/pages/client/ClientGigDetailPage"));
const ClientApplications = lazy(() => import("@/pages/client/ClientApplicationsPage"));
const ClientSettingsProfile = lazy(() => import("@/pages/client/ClientSettingsProfilePage"));
const ClientPayments = lazy(() => import("@/pages/client/ClientPaymentsPage"));
const ClientReviews = lazy(() => import("@/pages/client/ClientReviewsPage"));
const PaymentReceiptPage = lazy(() => import("@/pages/client/PaymentReceiptPage"));

const Messages = lazy(() => import("@/pages/shared/MessagesPage"));
const BookingsList = lazy(() => import("@/pages/shared/BookingsPages").then((m) => ({ default: m.BookingsListPage })));
const BookingDetail = lazy(() => import("@/pages/shared/BookingDetailPage").then((m) => ({ default: m.BookingDetailPage })));
const Notifications = lazy(() => import("@/pages/shared/NotificationsPage"));
const Settings = lazy(() => import("@/pages/shared/SettingsPage"));
const Checkout = lazy(() => import("@/pages/shared/CheckoutPages").then((m) => ({ default: m.CheckoutPage })));
const PaymentStatus = lazy(() => import("@/pages/shared/CheckoutPages").then((m) => ({ default: m.PaymentStatusPage })));
const Readiness = lazy(() => import("@/pages/shared/ReadinessPage"));
const AdminEmailQuota = lazy(() => import("@/pages/shared/AdminEmailQuotaPage"));
const AdminQuota = lazy(() => import("@/pages/admin/AdminQuotaPage"));
const AdminPayouts = lazy(() => import("@/pages/admin/AdminPayoutsPage"));
const AdminDisputes = lazy(() => import("@/pages/admin/AdminDisputesPage"));
const AdminDispute = lazy(() => import("@/pages/admin/AdminDisputePage"));
const AdminSupport = lazy(() => import("@/pages/admin/AdminSupportPage"));
const AdminReports = lazy(() => import("@/pages/admin/AdminReportsPage"));
const AdminChats = lazy(() => import("@/pages/admin/AdminChatsPage"));
const AdminArtists = lazy(() => import("@/pages/admin/AdminArtistsPage"));

export interface ResolvedRoute {
  element: ReactNode;
  layout: "public" | "workspace" | "bare";
}

type Params = Record<string, string>;
interface RouteDef {
  path: string;
  layout?: ResolvedRoute["layout"];
  render: (params: Params) => ReactNode;
}

/** A "not found" that is the whole page needs its own landmark. */
const notFound = <main id="main-content"><NotFoundState /></main>;

const artist = (node: ReactNode) => <RequireRole role="artist">{node}</RequireRole>;
const client = (node: ReactNode) => <RequireRole role="client">{node}</RequireRole>;
const authed = (node: ReactNode) => <RequireAuth>{node}</RequireAuth>;

const routes: RouteDef[] = [
  // Public marketplace
  {
    path: "/",
    render: () => {
      // Start the desktop hero download while the home chunk is still loading. Idempotent.
      preloadImage(heroImage.src, { media: DESKTOP_MEDIA_QUERY, fetchPriority: "high" });
      return <HomePage />;
    },
  },
  { path: "/explore", render: () => <ExplorePage /> },
  { path: "/categories", render: () => <CategoriesIndexPage /> },
  { path: "/categories/:slug", render: (p) => <CategoryDetailPage slug={p.slug} /> },
  { path: "/categories/:slug/:city", render: (p) => <CategoryCityPage slug={p.slug} citySegment={p.city} /> },
  { path: "/artists/:slug", render: (p) => <ArtistProfilePage slug={p.slug} /> },
  { path: "/how-it-works", render: () => <HowItWorksPage /> },
  { path: "/for-artists", render: () => <ForArtistsPage /> },
  { path: "/for-businesses", render: () => <ForBusinessesPage /> },
  { path: "/pricing", render: () => <PricingPage /> },
  { path: "/faq", render: () => <FaqPage /> },
  { path: "/about", render: () => <AboutPage /> },
  { path: "/guides", render: () => <GuidesIndexPage /> },
  { path: "/guides/:slug", render: (p) => <GuideDetailPage slug={p.slug} /> },
  { path: "/safety", render: () => <TrustAndSafetyPage /> },
  { path: "/trust-and-safety", render: () => <Navigate to="/safety" /> },
  { path: "/support", render: () => <SupportPage /> },
  { path: "/contact", render: () => <LegalDocumentPage kind="contact" /> },
  { path: "/accessibility", render: () => <AccessibilityPage /> },
  { path: "/legal/:kind", render: (p) => (legalKinds.includes(p.kind as LegalKind) ? <LegalDocumentPage kind={p.kind as LegalKind} /> : notFound) },
  { path: "/terms", render: () => <LegalDocumentPage kind="terms" /> },
  { path: "/privacy", render: () => <LegalDocumentPage kind="privacy" /> },
  { path: "/refund-policy", render: () => <LegalDocumentPage kind="refunds" /> },
  { path: "/client-agreement", render: () => <LegalDocumentPage kind="client-agreement" /> },
  { path: "/community-guidelines", render: () => <LegalDocumentPage kind="community-guidelines" /> },
  { path: "/artist-agreement", render: () => <LegalDocumentPage kind="artist-agreement" /> },
  { path: "/eligibility", render: () => <LegalDocumentPage kind="eligibility" /> },
  { path: "/system/readiness", render: () => <Readiness /> },

  // Auth
  // The wildcard covers Clerk's own steps, such as /sign-in/factor-one and /sign-up/sso-callback.
  { path: "/sign-in/*", layout: "bare", render: () => <SignInPage /> },
  { path: "/sign-up/*", layout: "bare", render: () => <SignUpPage /> },
  { path: "/auth/callback", layout: "bare", render: () => <AuthCallbackPage /> },
  { path: "/onboarding", layout: "bare", render: () => authed(<OnboardingChooser />) },
  { path: "/onboarding/artist", layout: "bare", render: () => authed(<ArtistOnboarding />) },
  { path: "/onboarding/client", layout: "bare", render: () => authed(<ClientOnboarding />) },

  // Artist workspace
  { path: "/artist/dashboard", layout: "workspace", render: () => artist(<ArtistDashboard />) },
  { path: "/artist/profile", layout: "workspace", render: () => artist(<ArtistProfile />) },
  { path: "/artist/profile/edit", layout: "workspace", render: () => artist(<ArtistProfileEdit />) },
  { path: "/artist/portfolio", layout: "workspace", render: () => artist(<ArtistPortfolio />) },
  { path: "/artist/services", layout: "workspace", render: () => artist(<ArtistServices />) },
  { path: "/artist/gigs", layout: "workspace", render: () => artist(<ArtistGigs />) },
  { path: "/artist/gigs/:gigId", layout: "workspace", render: (p) => artist(<ArtistGigDetail gigId={p.gigId} />) },
  { path: "/artist/applications", layout: "workspace", render: () => artist(<ArtistApplications />) },
  { path: "/artist/proposals", layout: "workspace", render: () => artist(<ArtistProposals />) },
  { path: "/artist/bookings", layout: "workspace", render: () => artist(<BookingsList role="artist" />) },
  { path: "/artist/availability", layout: "workspace", render: () => artist(<ArtistAvailability />) },
  { path: "/artist/reviews", layout: "workspace", render: () => artist(<ArtistReviews />) },
  { path: "/artist/earnings", layout: "workspace", render: () => artist(<ArtistEarnings />) },
  { path: "/artist/earnings/payouts", layout: "workspace", render: () => artist(<ArtistPayoutSetup />) },
  { path: "/artist/earnings/statement/:bookingId", layout: "bare", render: (params) => artist(<CommissionStatement bookingId={params.bookingId ?? ""} />) },

  // Client workspace
  { path: "/client/dashboard", layout: "workspace", render: () => client(<ClientDashboard />) },
  { path: "/client/saved", layout: "workspace", render: () => client(<ClientSaved />) },
  { path: "/client/gigs", layout: "workspace", render: () => client(<ClientGigs />) },
  { path: "/client/gigs/new", layout: "workspace", render: () => client(<ClientGigEditor />) },
  { path: "/client/gigs/:gigId/edit", layout: "workspace", render: (p) => client(<ClientGigEditor gigId={p.gigId} />) },
  { path: "/client/gigs/:gigId", layout: "workspace", render: (p) => client(<ClientGigDetail gigId={p.gigId} />) },
  { path: "/client/applications", layout: "workspace", render: () => client(<ClientApplications />) },
  { path: "/client/bookings", layout: "workspace", render: () => client(<BookingsList role="client" />) },
  { path: "/client/payments", layout: "workspace", render: () => client(<ClientPayments />) },
  { path: "/client/reviews", layout: "workspace", render: () => client(<ClientReviews />) },
  { path: "/client/payments/:bookingId/receipt", layout: "bare", render: (p) => client(<PaymentReceiptPage bookingId={p.bookingId ?? ""} />) },

  // Shared signed-in areas (role-agnostic, use the active role's shell)
  { path: "/messages", layout: "workspace", render: () => authed(<Messages />) },
  { path: "/messages/:conversationId", layout: "workspace", render: (p) => authed(<Messages conversationId={p.conversationId} />) },
  { path: "/bookings/:bookingId", layout: "workspace", render: (p) => authed(<BookingDetail bookingId={p.bookingId} />) },
  { path: "/notifications", layout: "workspace", render: () => authed(<Notifications />) },
  { path: "/admin/email-quota", layout: "workspace", render: () => authed(<AdminEmailQuota />) },
  // Staff area. Guarded by the server on every call; signing in is all the browser checks.
  { path: "/admin", layout: "public", render: () => authed(<AdminQuota />) },
  { path: "/admin/payouts", layout: "public", render: () => authed(<AdminPayouts />) },
  { path: "/admin/disputes", layout: "public", render: () => authed(<AdminDisputes />) },
  { path: "/admin/disputes/:bookingId", layout: "public", render: (params) => authed(<AdminDispute bookingId={params.bookingId ?? ""} />) },
  { path: "/admin/reports", layout: "public", render: () => authed(<AdminReports />) },
  { path: "/admin/support", layout: "public", render: () => authed(<AdminSupport />) },
  { path: "/admin/chats", layout: "public", render: () => authed(<AdminChats />) },
  { path: "/admin/artists", layout: "public", render: () => authed(<AdminArtists />) },
  { path: "/settings", layout: "workspace", render: () => authed(<Settings />) },
  { path: "/checkout/:bookingId", render: (p) => authed(<Checkout bookingId={p.bookingId} />) },
  { path: "/payment/:status", render: (p) => <PaymentStatus status={p.status} /> },

  // Legacy aliases from the previous route map
  { path: "/artist/opportunities", render: () => <Navigate to="/artist/gigs" /> },
  { path: "/artist/opportunities/:gigId", render: (p) => <Navigate to={`/artist/gigs/${p.gigId}`} /> },
  { path: "/artist/settings", render: () => <Navigate to="/settings" /> },
  { path: "/artist/bookings/:bookingId", render: (p) => <Navigate to={`/bookings/${p.bookingId}`} /> },
  { path: "/client/bookings/:bookingId", render: (p) => <Navigate to={`/bookings/${p.bookingId}`} /> },
  { path: "/client/artists/saved", render: () => <Navigate to="/client/saved" /> },
  { path: "/client/messages", render: () => <Navigate to="/messages" /> },
  { path: "/client/settings/profile", layout: "workspace", render: () => client(<ClientSettingsProfile />) },
  { path: "/client/settings/billing", layout: "workspace", render: () => client(<ClientPayments />) },
];

export function resolveRoute(pathname: string): ResolvedRoute {
  for (const route of routes) {
    const params = matchPath(route.path, pathname);
    if (params) return { element: route.render(params), layout: route.layout ?? "public" };
  }
  return { element: notFound, layout: "public" };
}

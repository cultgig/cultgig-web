import { useState } from "react";
import { useClerk } from "@clerk/clerk-react";
import { ArrowsLeftRight, DownloadSimple, Lifebuoy, ShieldCheck, SignOut } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field, PageHeader, SectionCard } from "@/components/shared/primitives";
import { clerkEnabled, isDemoMode } from "@/config/env";
import { DeleteAccountCard } from "@/features/account/DeleteAccountCard";
import { PayoutMethodForm } from "@/features/payouts/PayoutMethodForm";
import { useSignOut } from "@/features/auth/useSignOut";
import { toUserMessage } from "@/domain/errors";
import { normaliseContactPhone } from "@/domain/phone";
import { getAnalyticsConsent, saveAnalyticsConsent, type AnalyticsConsent } from "@/lib/posthog";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { MarketplaceRole } from "@/types/marketplace";
import { formatDate } from "@/utils/format";

function ToggleRow({ id, label, description, checked, onChange }: { id: string; label: string; description: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <Label htmlFor={id} className="type-label text-ink">
          {label}
        </Label>
        <p className="type-body-sm text-ink-secondary">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** Password, email addresses and connected accounts are managed in Clerk's own screen. */
function ManageSignInButton() {
  const { openUserProfile } = useClerk();
  return (
    <Button variant="outline" onClick={() => openUserProfile()}>
      Manage sign-in methods
    </Button>
  );
}

export default function SettingsPage() {
  usePageMeta("Settings");
  const { viewer, settings, notificationPrefs, run, myArtistProfile } = useMarketplace();
  const { navigate, query } = useRouter();
  const [name, setName] = useState(viewer?.displayName ?? "");
  const [city, setCity] = useState(viewer?.city ?? "");
  const [contactPhone, setContactPhone] = useState(viewer?.contactPhone ?? "");
  const [analyticsConsent, setAnalyticsConsentState] = useState<AnalyticsConsent>(() => getAnalyticsConsent());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const signOut = useSignOut();
  if (!viewer) return null;

  const saveAccount = async () => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = "Your name can't be empty.";
    setErrors(e);
    if (Object.keys(e).length) return;
    await run((b) => b.market.updateAccount({ displayName: name, city }), { success: "Account details saved" });
  };

  const savePhone = async () => {
    try {
      normaliseContactPhone(contactPhone);
    } catch (failure) {
      setErrors({ phone: toUserMessage(failure) });
      return;
    }
    setErrors({});
    await run((b) => b.market.setContactPhone(contactPhone), { success: contactPhone.trim() ? "Contact phone saved" : "Contact phone removed" });
  };

  const downloadData = () => void run(async (b) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await b.market.exportMyData(), null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "cultgig-my-data.json";
    link.click();
    URL.revokeObjectURL(url);
  }, { success: "Your data is downloading" });

  const setEventReminders = (value: boolean) => void run(
    (b) => b.market.updateNotificationPrefs({ eventReminderEmail: value }),
    { success: "Email preferences saved" },
  );

  const switchTo = async (role: MarketplaceRole) => {
    await run((b) => b.market.setActiveRole(role));
    navigate(viewer.onboarding[role] === "complete" ? `/${role}/dashboard` : `/onboarding/${role}`);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Manage your account, notifications, privacy and roles." />
      <Tabs defaultValue={query.get("tab") ?? "account"}>
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="account">Account</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="privacy">Privacy</TabsTrigger>
          {myArtistProfile && <TabsTrigger value="payout">Payout</TabsTrigger>}
          <TabsTrigger value="roles">Roles</TabsTrigger>
          <TabsTrigger value="security">Sign out</TabsTrigger>
        </TabsList>

        <TabsContent value="account" className="space-y-4 pt-4">
          <SectionCard title="Account details" description="Your email is never shown publicly.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="st-name" label="Name" error={errors.name}>
                <Input id="st-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </Field>
              <Field id="st-email" label="Email" hint={viewer.emailVerified ? "Verified" : undefined}>
                <Input id="st-email" value={viewer.email} disabled />
              </Field>
              <Field id="st-city" label="City">
                <Input id="st-city" value={city} onChange={(e) => setCity(e.target.value)} />
              </Field>
            </div>
            <Button className="mt-4" onClick={() => void saveAccount()}>
              Save changes
            </Button>
            {clerkEnabled && <div className="mt-3"><ManageSignInButton /></div>}
          </SectionCard>
          <SectionCard title="Contact phone" description="Optional. It is shared with the other person only after a booking is confirmed, and is never used to sign in.">
            <Field id="st-contact-phone" label="Phone number" hint="With country code, like +91 98765 43210. Leave empty to remove it." error={errors.phone}>
              <Input id="st-contact-phone" type="tel" autoComplete="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
            </Field>
            <Button className="mt-4" variant="outline" onClick={() => void savePhone()}>
              Save phone
            </Button>
          </SectionCard>
        </TabsContent>

        <TabsContent value="notifications" className="pt-4">
          <SectionCard title="Email notifications" description={isDemoMode ? "Demo mode never sends email; this preference is saved for when email is configured." : "In-app notifications are always on."}>
            <div className="divide-y divide-line">
              <ToggleRow
                id="n-event-reminders"
                label="Event reminders"
                description="Email reminders 48 hours before a confirmed booking. You can turn these off."
                checked={notificationPrefs?.eventReminderEmail ?? true}
                onChange={setEventReminders}
              />
            </div>
            <p className="mt-3 type-body-sm text-ink-secondary">
              Transactional emails for offers, booking confirmations, payouts and disputes cannot be turned off.
            </p>
          </SectionCard>
        </TabsContent>

        <TabsContent value="privacy" className="space-y-4 pt-4">
          {settings && <><SectionCard title="Profile visibility">
            <div className="divide-y divide-line">
              {myArtistProfile && (
                <ToggleRow
                  id="p-visible"
                  label="Show my artist profile in search"
                  description="When off, your profile is hidden from Explore and category pages. Existing conversations continue."
                  checked={settings.profileVisibility === "public"}
                  onChange={(v) => void run((b) => b.market.updateSettings({ profileVisibility: v ? "public" : "hidden" }), { success: v ? "Profile visible" : "Profile hidden" })}
                />
              )}
              <ToggleRow id="p-city" label="Show my city on my profile" description="Clients see your base city to judge travel." checked={settings.showCityOnProfile} onChange={(v) => void run((b) => b.market.updateSettings({ showCityOnProfile: v }), { success: "Saved" })} />
            </div>
          </SectionCard>
          <SectionCard title="Blocked people">
            {settings.blockedUserIds.length ? (
              <p className="type-body-sm text-ink-secondary">You've blocked {settings.blockedUserIds.length} {settings.blockedUserIds.length === 1 ? "person" : "people"}. Blocked people can't message you or send inquiries.</p>
            ) : (
              <p className="type-body-sm text-ink-secondary">You haven't blocked anyone. Block someone from the menu in a conversation.</p>
            )}
          </SectionCard>
          </>}
          <SectionCard title="Your data">
            <p className="type-body-sm text-ink-secondary">
              Download what Cultgig holds about you or request deletion. Booking and payment records may be de-identified and retained for accounting; media is queued for removal and messages are intended to be deleted or de-identified within 90 days after account deletion. Read the{" "}
              <Link to="/privacy" className="text-brand">Privacy Policy</Link>.
            </p>
            <Button className="mt-3" variant="outline" onClick={downloadData}>
              <DownloadSimple aria-hidden /> Download my data
            </Button>
          </SectionCard>
          <SectionCard title="Optional analytics">
            <p className="type-body-sm text-ink-secondary">
              Analytics are off unless you opt in. Your choice is saved in this browser.
            </p>
            <ToggleRow
              id="p-analytics"
              label="Share optional usage analytics"
              description="Allow PostHog to collect product usage events. You can turn this off at any time."
              checked={analyticsConsent === "accepted"}
              onChange={(enabled) => {
                const choice = enabled ? "accepted" : "rejected";
                saveAnalyticsConsent(choice);
                setAnalyticsConsentState(choice);
              }}
            />
          </SectionCard>
          <DeleteAccountCard />
        </TabsContent>

        {myArtistProfile && <TabsContent value="payout" className="pt-4">
          <PayoutMethodForm />
        </TabsContent>}

        <TabsContent value="roles" className="pt-4">
          <SectionCard title="How you use Cultgig" description="One account can hire and offer services. Switch any time.">
            <div className="grid gap-3 sm:grid-cols-2">
              {(["client", "artist"] as const).map((role) => {
                const active = viewer.activeRole === role;
                const state = viewer.onboarding[role];
                return (
                  <div key={role} className={`rounded-xl border p-4 ${active ? "border-line-selected bg-brand-subtle" : "border-line"}`}>
                    <p className="type-h4 text-ink">{role === "client" ? "Client workspace" : "Artist workspace"}</p>
                    <p className="type-body-sm text-ink-secondary">{state === "complete" ? "Set up" : state === "draft" ? "Setup in progress" : "Not set up"}</p>
                    <Button className="mt-3" size="sm" variant={active ? "outline" : "default"} disabled={active} onClick={() => void switchTo(role)}>
                      <ArrowsLeftRight aria-hidden /> {active ? "Currently active" : state === "complete" ? `Switch to ${role}` : `Set up ${role} workspace`}
                    </Button>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="security" className="space-y-4 pt-4">
          <SectionCard title="Sign-in and sessions">
            <div className="space-y-2 type-body-sm text-ink-secondary">
              <p className="flex items-center gap-2">
                <ShieldCheck className="text-brand" aria-hidden /> Signed in as {viewer.email} ({viewer.authProvider === "demo" ? "demo account on this browser" : "Cultgig account"}).
              </p>
              <p>Account created {formatDate(viewer.createdAt)}.</p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void signOut()}>
                <SignOut aria-hidden /> Sign out of this device
              </Button>
            </div>
          </SectionCard>
          <Button asChild variant="ghost">
            <Link to="/support">
              <Lifebuoy aria-hidden /> Help and support
            </Link>
          </Button>
        </TabsContent>
      </Tabs>
    </div>
  );
}

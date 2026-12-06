import { useState } from "react";
import { ArrowsLeftRight, CaretDown, UserPlus } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRouter } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { MarketplaceRole } from "@/types/marketplace";

/** What each role is called in the interface. */
export const ROLE_MODE_LABEL: Record<MarketplaceRole, string> = { client: "Hiring", artist: "Performing" };
const ROLE_NOUN: Record<MarketplaceRole, string> = { client: "client", artist: "artist" };
const ROLES: readonly MarketplaceRole[] = ["client", "artist"];

/**
 * Switching changes what the interface shows (navigation, dashboard), nothing more. The server
 * checks the role and ownership of every action on its own, whatever mode the screen is in.
 * The choice is saved on the account (setActiveRole), so it follows the person to other devices.
 */
export function useRoleSwitch() {
  const { viewer, run } = useMarketplace();
  const { navigate } = useRouter();
  const [busy, setBusy] = useState(false);

  const homeFor = (role: MarketplaceRole) =>
    viewer?.onboarding[role] === "complete" ? `/${role}/dashboard` : `/onboarding/${role}`;

  async function switchTo(role: MarketplaceRole) {
    if (!viewer || busy || role === viewer.activeRole || !viewer.roles.includes(role)) return;
    setBusy(true);
    const done = await run((b) => b.market.setActiveRole(role).then(() => true));
    setBusy(false);
    if (done) navigate(homeFor(role));
  }

  /** For someone who has one role: add the other, then start its onboarding. */
  async function join(role: MarketplaceRole) {
    if (!viewer || busy || viewer.roles.includes(role)) return;
    setBusy(true);
    const done = await run((b) => b.market.addRole(role).then(() => true));
    setBusy(false);
    if (done) navigate(`/onboarding/${role}`);
  }

  return { viewer, busy, switchTo, join };
}

type Variant = "menu" | "list";

/**
 * Two roles: a menu ("Hiring" / "Performing"). One role: no switcher, an "Also join as…" link instead.
 * `menu` is the compact header form; `list` lays the same choices out for a sheet.
 */
export function RoleSwitcher({ variant = "menu", className, onDone }: { variant?: Variant; className?: string; onDone?: () => void }) {
  const { viewer, busy, switchTo, join } = useRoleSwitch();
  if (!viewer) return null;

  if (viewer.roles.length < 2) {
    const other: MarketplaceRole = viewer.roles.includes("artist") ? "client" : "artist";
    if (!viewer.roles.length) return null;
    return (
      <Button
        variant={variant === "list" ? "outline" : "ghost"}
        className={cn(variant === "list" && "w-full justify-start", className)}
        disabled={busy}
        onClick={() => { onDone?.(); void join(other); }}
      >
        <UserPlus aria-hidden /> <span className={variant === "menu" ? "sr-only xl:not-sr-only" : undefined}>Also join as {other === "artist" ? "an artist" : "a client"}</span>
      </Button>
    );
  }

  if (variant === "list") {
    return (
      <div role="radiogroup" aria-label="Switch mode" className={cn("grid gap-2", className)}>
        {ROLES.map((role) => (
          <Button
            key={role}
            role="radio"
            aria-checked={viewer.activeRole === role}
            variant={viewer.activeRole === role ? "default" : "outline"}
            className="justify-start"
            disabled={busy}
            onClick={() => { onDone?.(); void switchTo(role); }}
          >
            <ArrowsLeftRight aria-hidden /> {ROLE_MODE_LABEL[role]}
          </Button>
        ))}
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className={cn("gap-1.5", className)} aria-label={`Mode: ${ROLE_MODE_LABEL[viewer.activeRole]}. Switch mode`} disabled={busy}>
          <ArrowsLeftRight aria-hidden /> {ROLE_MODE_LABEL[viewer.activeRole]} <CaretDown size={14} aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Use Cultgig as</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={viewer.activeRole} onValueChange={(value) => void switchTo(value as MarketplaceRole)}>
          {ROLES.map((role) => (
            <DropdownMenuRadioItem key={role} value={role}>
              {ROLE_MODE_LABEL[role]}
              <span className="sr-only"> ({ROLE_NOUN[role]})</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Trash } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Field, PageHeader } from "@/components/shared/primitives";
import { creativeCategories } from "@/data/categories";
import { FEES } from "@/domain/fees";
import { isMoreThanOneBandFromTypical } from "@/domain/servicePricing";
import { starterServiceTemplates } from "@/domain/serviceTemplates";
import { formatPaise } from "@/domain/money";
import { toUserMessage } from "@/domain/errors";
import { usePageMeta } from "@/hooks/usePageMeta";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ManagedService, ServiceInput, ServiceUnit } from "@/services/backend/types";
import type { CategorySlug } from "@/types/marketplace";

const units: { value: ServiceUnit; label: string }[] = [
  { value: "per_event", label: "Per event" },
  { value: "per_hour", label: "Per hour" },
  { value: "per_day", label: "Per day" },
  { value: "per_piece", label: "Per piece" },
];

function rupeesToPaise(value: string): number | null {
  if (!value.trim()) return null;
  const amount = Number(value.replaceAll(",", ""));
  if (!Number.isFinite(amount)) return null;
  const exactPaise = amount * 100;
  return Number.isInteger(exactPaise) ? exactPaise : null;
}

function formatRupeeInput(value: string): string {
  if (!value.trim()) return "";
  const amount = Number(value.replaceAll(",", ""));
  if (!Number.isFinite(amount)) return value;
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

function ServiceEditorSheet({
  open,
  initial,
  category,
  busy,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  initial: ManagedService | null;
  category: CategorySlug;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (input: ServiceInput, serviceId?: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [serviceCategory, setServiceCategory] = useState<CategorySlug>(initial?.category ?? category);
  const [unit, setUnit] = useState<ServiceUnit>(initial?.unit ?? "per_event");
  const [price, setPrice] = useState(initial ? String(initial.basePricePaise / 100) : "");
  const [minHours, setMinHours] = useState(String(initial?.minHours ?? 1));
  const [durationMinutes, setDurationMinutes] = useState(initial?.durationMinutes ? String(initial.durationMinutes) : "");
  const [travelFee, setTravelFee] = useState(String((initial?.travelFeePaise ?? 0) / 100));
  const [inclusions, setInclusions] = useState(initial?.inclusions.join("\n") ?? "");
  const [addOns, setAddOns] = useState(initial?.addOns.map((item) => ({
    title: item.title,
    price: String(item.pricePaise / 100),
  })) ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [priceFocused, setPriceFocused] = useState(false);
  const [travelFocused, setTravelFocused] = useState(false);

  useEffect(() => {
    setTitle(initial?.title ?? "");
    setDescription(initial?.description ?? "");
    setServiceCategory(initial?.category ?? category);
    setUnit(initial?.unit ?? "per_event");
    setPrice(initial ? String(initial.basePricePaise / 100) : "");
    setMinHours(String(initial?.minHours ?? 1));
    setDurationMinutes(initial?.durationMinutes ? String(initial.durationMinutes) : "");
    setTravelFee(String((initial?.travelFeePaise ?? 0) / 100));
    setInclusions(initial?.inclusions.join("\n") ?? "");
    setAddOns(initial?.addOns.map((item) => ({
      title: item.title,
      price: String(item.pricePaise / 100),
    })) ?? []);
    setErrors({});
  }, [category, initial]);

  const pricePaise = rupeesToPaise(price);
  const includedItems = inclusions.split("\n").map((item) => item.trim()).filter(Boolean);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (title.trim().length < 3 || title.trim().length > 60) nextErrors.title = "Use 3 to 60 characters.";
    if (description.trim().length > 600) nextErrors.description = "Keep the description under 600 characters.";
    if (pricePaise === null || pricePaise < 10_000 || pricePaise > 1_000_000_000) {
      nextErrors.price = "Enter a whole-rupee price from ₹100 to ₹1 crore.";
    }
    if (unit === "per_hour" && (!Number.isInteger(Number(minHours)) || Number(minHours) < 1)) {
      nextErrors.minHours = "Hourly services need a minimum of at least one hour.";
    }
    const durationValue = durationMinutes.trim() === "" ? undefined : Number(durationMinutes);
    if (durationValue !== undefined && (!Number.isInteger(durationValue) || durationValue < 1 || durationValue > 1_440)) {
      nextErrors.durationMinutes = "Enter a whole number of minutes from 1 to 1,440.";
    }
    if (includedItems.length > 8 || includedItems.some((item) => item.length > 80)) {
      nextErrors.inclusions = "Add up to eight inclusions, each 80 characters or fewer.";
    }
    const validAddOns = addOns.map((addOn) => ({
      title: addOn.title.trim(),
      pricePaise: rupeesToPaise(addOn.price),
    }));
    if (validAddOns.length > 6 || validAddOns.some((item) =>
      item.title.length < 3 || item.title.length > 60
      || item.pricePaise === null || item.pricePaise < 10_000 || item.pricePaise > 1_000_000_000
    )) {
      nextErrors.addOns = "Add up to six add-ons with a title and price from ₹100 to ₹1 crore.";
    }
    const travelFeePaise = rupeesToPaise(travelFee.trim() === "" ? "0" : travelFee);
    if (travelFeePaise === null || travelFeePaise < 0 || travelFeePaise > 1_000_000_000) {
      nextErrors.travelFee = "Enter a non-negative travel fee.";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length || pricePaise === null || travelFeePaise === null) return;

    await onSave({
      title: title.trim(),
      description: description.trim(),
      category: serviceCategory,
      basePricePaise: pricePaise,
      unit,
      ...(unit === "per_hour" ? { minHours: Number(minHours) } : {}),
      ...(durationValue !== undefined ? { durationMinutes: durationValue } : {}),
      inclusions: includedItems,
      addOns: validAddOns.map((item) => ({ title: item.title, pricePaise: item.pricePaise! })),
      travelFeePaise,
    }, initial?.id);
  };

  const formattedPrice = pricePaise === null ? null : formatPaise(pricePaise);
  const clientFeePercent = Math.round(FEES.clientFeeRate * 100);
  const artistPayoutPercent = Math.round((1 - FEES.artistCommissionRate) * 100);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="inset-y-0 right-0 h-dvh w-full overflow-y-auto p-0 sm:max-w-2xl">
        <form onSubmit={(event) => void save(event)} className="flex min-h-full flex-col">
          <SheetHeader className="border-b border-line px-5 py-5 pr-14 text-left sm:px-7">
            <SheetTitle>{initial ? "Edit service" : "Add package"}</SheetTitle>
            <SheetDescription>Set a clear price and tell clients exactly what is included.</SheetDescription>
          </SheetHeader>
          <div className="grid flex-1 gap-5 p-5 sm:grid-cols-2 sm:p-7">
            <Field id="service-title" label="Package title" required error={errors.title} className="sm:col-span-2">
              <Input id="service-title" value={title} maxLength={60} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Wedding photography, full day" />
              <p className="text-right text-xs text-ink-secondary">{title.length}/60</p>
            </Field>
            <Field id="service-category" label="Category">
              <select id="service-category" value={serviceCategory} onChange={(event) => setServiceCategory(event.target.value as CategorySlug)} className="min-h-11 w-full rounded-md border border-line bg-background px-3 text-ink">
                {creativeCategories.map((item) => <option key={item.slug} value={item.slug}>{item.label}</option>)}
              </select>
            </Field>
            <Field id="service-unit" label="Price applies to">
              <select id="service-unit" value={unit} onChange={(event) => setUnit(event.target.value as ServiceUnit)} className="min-h-11 w-full rounded-md border border-line bg-background px-3 text-ink">
                {units.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </Field>
            <Field id="service-price" label="Base price" required error={errors.price} hint="From ₹100 to ₹1 crore.">
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary">₹</span>
                <Input
                  id="service-price"
                  className="pl-8"
                  inputMode="decimal"
                  value={priceFocused ? price : formatRupeeInput(price)}
                  onFocus={() => setPriceFocused(true)}
                  onBlur={() => { setPriceFocused(false); setPrice((current) => current.replaceAll(",", "")); }}
                  onChange={(event) => setPrice(event.target.value.replace(/[^\d.]/g, ""))}
                  placeholder="25,000"
                  aria-describedby={errors.price ? "service-price-error" : undefined}
                />
              </div>
            </Field>
            {unit === "per_hour" && (
              <Field id="service-min-hours" label="Minimum hours" required error={errors.minHours}>
                <Input id="service-min-hours" type="number" min={1} step={1} value={minHours} onChange={(event) => setMinHours(event.target.value)} />
              </Field>
            )}
            <Field id="service-duration" label="Estimated duration (minutes)" hint="Optional" error={errors.durationMinutes}>
              <Input id="service-duration" type="number" min={1} max={1440} step={1} value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.value)} placeholder="120" />
            </Field>
            <Field id="service-description" label="Description" error={errors.description} className="sm:col-span-2">
              <Textarea id="service-description" rows={3} maxLength={600} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="A short overview of the service and who it suits." />
              <p className="text-right text-xs text-ink-secondary">{description.length}/600</p>
            </Field>
            <Field id="service-inclusions" label="What's included" hint="One item per line. Up to 8, 80 characters each." error={errors.inclusions} className="sm:col-span-2">
              <Textarea id="service-inclusions" rows={4} value={inclusions} onChange={(event) => setInclusions(event.target.value)} placeholder={"Pre-event planning call\nSetup and pack-down"} />
            </Field>
            <Field id="service-travel" label="Travel fee (optional)" error={errors.travelFee}>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary">₹</span>
                <Input
                  id="service-travel"
                  className="pl-8"
                  inputMode="decimal"
                  value={travelFocused ? travelFee : formatRupeeInput(travelFee)}
                  onFocus={() => setTravelFocused(true)}
                  onBlur={() => { setTravelFocused(false); setTravelFee((current) => current.replaceAll(",", "")); }}
                  onChange={(event) => setTravelFee(event.target.value.replace(/[^\d.]/g, ""))}
                  placeholder="0"
                />
              </div>
            </Field>
            <div className="sm:col-span-2">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-ink">Optional add-ons</p>
                  <p className="text-xs text-ink-secondary">Up to 6 add-ons.</p>
                </div>
                <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={addOns.length >= 6} onClick={() => setAddOns((current) => [...current, { title: "", price: "" }])}>
                  <Plus aria-hidden /> Add add-on
                </Button>
              </div>
              <div className="space-y-2">
                {addOns.map((addOn, index) => (
                  <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(7rem,0.6fr)_2.75rem] gap-2">
                    <Input value={addOn.title} maxLength={60} onChange={(event) => setAddOns((current) => current.map((item, i) => i === index ? { ...item, title: event.target.value } : item))} aria-label={`Add-on ${index + 1} title`} placeholder="Extra hour" />
                    <Input value={addOn.price} inputMode="decimal" onChange={(event) => setAddOns((current) => current.map((item, i) => i === index ? { ...item, price: event.target.value.replace(/[^\d.]/g, "") } : item))} aria-label={`Add-on ${index + 1} price in rupees`} placeholder="₹2,000" />
                    <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label={`Remove add-on ${index + 1}`} onClick={() => setAddOns((current) => current.filter((_, i) => i !== index))}><Trash aria-hidden /></Button>
                  </div>
                ))}
              </div>
              {errors.addOns && <p className="mt-1 text-sm text-status-error" role="alert">{errors.addOns}</p>}
            </div>

            <div className="rounded-xl border border-line bg-surface-low p-4 sm:col-span-2">
              <h3 className="text-sm font-semibold text-ink">What the client sees</h3>
              <div className="mt-3 rounded-lg border border-line bg-surface p-4">
                <p className="font-semibold text-ink">{title.trim() || "Your package title"}</p>
                <p className="mt-1 text-sm text-ink-secondary">{description.trim() || "Your short service description will appear here."}</p>
                <p className="mt-3 text-lg font-semibold text-ink">{formattedPrice ?? "Your price"}{formattedPrice ? ` · ${units.find((item) => item.value === unit)?.label.toLowerCase()}` : ""}</p>
                {includedItems.length > 0 && <ul className="mt-2 list-inside list-disc text-sm text-ink-secondary">{includedItems.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>}
              </div>
            </div>

            <p className="rounded-lg bg-brand-subtle p-3 text-sm text-ink sm:col-span-2">
              You receive {artistPayoutPercent}% of the agreed price. Cultgig charges the client a separate service fee ({clientFeePercent}%, minimum {formatPaise(FEES.clientFeeMinPaise)}).
            </p>
          </div>
          <SheetFooter className="sticky bottom-0 border-t border-line bg-surface px-5 py-4 sm:px-7">
            <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" className="min-h-11" disabled={busy}>{initial ? "Save changes" : "Add package"}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

export default function ArtistServicesPage() {
  usePageMeta("My services");
  const { myArtistProfile, backend, run } = useMarketplace();
  const [services, setServices] = useState<ManagedService[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ManagedService | null>(null);
  const [deleting, setDeleting] = useState<ManagedService | null>(null);
  const category = myArtistProfile?.primaryCategory ?? "other-creative-professionals";

  const loadServices = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setServices(await backend.market.listMyServices());
    } catch (error) {
      setLoadError(toUserMessage(error, "We couldn't load your services. Check your connection and try again."));
    } finally {
      setLoading(false);
    }
  }, [backend]);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  const openNew = (template?: { title: string; inclusions: string[] }) => {
    setEditing(template ? {
      id: "",
      title: template.title,
      description: "",
      category,
      basePricePaise: 10_000,
      unit: "per_event",
      inclusions: template.inclusions,
      addOns: [],
      travelFeePaise: 0,
      isActive: true,
    } : null);
    setEditorOpen(true);
  };

  const saveService = async (input: ServiceInput, serviceId?: string) => {
    setBusy(true);
    const saved = await run((b) => serviceId
      ? b.market.updateService(serviceId, input)
      : b.market.createService(input), {
      success: serviceId ? "Service updated" : "Package added",
    });
    setBusy(false);
    if (saved) {
      setServices((current) => serviceId
        ? current.map((service) => service.id === serviceId ? saved : service)
        : [...current, saved]);
      setEditorOpen(false);
      setEditing(null);
    }
  };

  const activeServices = services.filter((service) => service.isActive);
  const cheapest = useMemo(
    () => activeServices.reduce<ManagedService | null>((current, service) =>
      !current || service.basePricePaise < current.basePricePaise ? service : current, null),
    [activeServices],
  );
  const priceHint = cheapest && isMoreThanOneBandFromTypical(cheapest.basePricePaise, myArtistProfile?.typicalPriceBand);

  return (
    <div className="space-y-6">
      <PageHeader
        title="My services"
        description="Create clear packages that help clients understand what you offer and what it costs."
        actions={<Button onClick={() => openNew()} disabled={services.length >= 8} className="min-h-11"><Plus aria-hidden /> Add package</Button>}
      />

      <p className="rounded-xl border border-line bg-surface-low p-4 text-sm text-ink">
        You receive {Math.round((1 - FEES.artistCommissionRate) * 100)}% of the agreed price. Cultgig charges the client a separate service fee ({Math.round(FEES.clientFeeRate * 100)}%, minimum {formatPaise(FEES.clientFeeMinPaise)}).
      </p>

      {priceHint && (
        <p role="status" className="rounded-lg border border-status-warning/30 bg-status-warning-soft p-3 text-sm text-ink">
          Your lowest service price is quite different from your typical booking band. You can keep it as-is or adjust your package.
        </p>
      )}

      {services.length >= 8 && (
        <p role="status" className="text-sm text-ink-secondary">You’ve reached the limit of 8 services. Remove one before adding another.</p>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading services">
          {[0, 1, 2].map((item) => <div key={item} className="h-28 animate-pulse rounded-xl bg-surface-low" />)}
        </div>
      ) : loadError ? (
        <ErrorState title="We couldn't load your services" description={loadError} onRetry={() => void loadServices()} />
      ) : services.length === 0 ? (
        <div className="space-y-4">
          <EmptyState compact title="No services yet" description="Start with a template for your category. Prices are left blank until you set them." />
          <div className="grid gap-3 sm:grid-cols-3">
            {starterServiceTemplates(category).map((template) => (
              <button
                type="button"
                key={template.title}
                onClick={() => openNew(template)}
                className="min-h-32 rounded-xl border border-line bg-surface p-4 text-left transition-colors hover:bg-surface-low focus-visible:outline-2"
              >
                <span className="block font-semibold text-ink">{template.title}</span>
                <span className="mt-2 block text-sm text-ink-secondary">{template.inclusions.join(" · ")}</span>
                <span className="mt-3 block text-sm font-medium text-brand">Use template</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {services.map((service) => (
            <article key={service.id} className={`rounded-xl border border-line p-4 ${service.isActive ? "bg-surface" : "bg-surface-low"}`}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <button type="button" onClick={() => { setEditing(service); setEditorOpen(true); }} className="min-w-0 basis-full text-left sm:basis-0 sm:flex-1">
                  <span className="block break-words text-lg font-semibold text-ink">{service.title}</span>
                  <span className="mt-1 block text-sm text-ink-secondary">
                    {formatPaise(service.basePricePaise)} · {units.find((item) => item.value === service.unit)?.label.toLowerCase()}
                    {service.unit === "per_hour" && service.minHours ? ` · ${service.minHours} hr minimum` : ""}
                  </span>
                  {service.description && <span className="mt-2 block line-clamp-2 text-sm text-ink-secondary">{service.description}</span>}
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={service.isActive}
                    aria-label={`${service.isActive ? "Deactivate" : "Activate"} ${service.title}`}
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      const updated = await run((b) => b.market.toggleService(service.id, !service.isActive), {
                        success: service.isActive ? "Service paused" : "Service activated",
                      });
                      setBusy(false);
                      if (updated) setServices((current) => current.map((item) => item.id === service.id ? updated : item));
                    }}
                    className={`min-h-11 rounded-full px-4 text-sm font-medium ${service.isActive ? "bg-status-success-soft text-ink" : "bg-surface-low text-ink-secondary"}`}
                  >
                    {service.isActive ? "Active" : "Paused"}
                  </button>
                  <Button variant="outline" className="min-h-11" disabled={busy} aria-label={`Edit ${service.title}`} onClick={() => { setEditing(service); setEditorOpen(true); }}>Edit</Button>
                  <Button variant="ghost" size="icon" className="min-h-11 min-w-11 text-status-error" aria-label={`Delete ${service.title}`} disabled={busy} onClick={() => setDeleting(service)}><Trash aria-hidden /></Button>
                </div>
              </div>
              {service.inclusions.length > 0 && <ul className="mt-3 flex flex-wrap gap-2">{service.inclusions.map((item, index) => <li key={`${item}-${index}`} className="rounded-full bg-surface-low px-3 py-1 text-xs text-ink-secondary">{item}</li>)}</ul>}
            </article>
          ))}
          {services.length < 8 && <Button variant="outline" className="min-h-11" onClick={() => openNew()}><Plus aria-hidden /> Add package</Button>}
        </div>
      )}

      <ServiceEditorSheet
        key={editing?.id || (editing ? `template-${editing.title}` : "new-service")}
        open={editorOpen}
        initial={editing}
        category={category}
        busy={busy}
        onOpenChange={(open) => {
          setEditorOpen(open);
          if (!open) setEditing(null);
        }}
        onSave={saveService}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.title ?? "this service"}”?`}
        description="If it is connected to an active booking, it will be deactivated instead so the booking remains intact."
        confirmLabel="Delete service"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          setBusy(true);
          const result = await run((b) => b.market.deleteService(deleting.id));
          setBusy(false);
          if (result) {
            setServices((current) => result.deactivated
              ? current.map((service) => service.id === deleting.id ? { ...service, isActive: false } : service)
              : current.filter((service) => service.id !== deleting.id));
            toast.success(result.deactivated ? "Service deactivated to protect an active booking." : "Service deleted");
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}

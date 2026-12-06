import { useId } from "react";
import { cn } from "@/lib/utils";

export interface OptionCardItem {
  value: string;
  label: string;
}

/**
 * Radio (`max` omitted, single) or checkbox (multi) cards built on native inputs, so
 * arrow-key, space and screen reader behaviour comes from the browser. Each target is 44px tall.
 */
export function OptionCards({
  legend,
  hint,
  options,
  value,
  onChange,
  multiple = false,
  max,
  error,
  columns = 2,
}: {
  legend: string;
  hint?: string;
  options: readonly OptionCardItem[];
  value: string | string[];
  onChange: (next: string | string[]) => void;
  multiple?: boolean;
  max?: number;
  error?: string | null;
  columns?: 1 | 2;
}) {
  const name = useId();
  const selected = Array.isArray(value) ? value : value ? [value] : [];
  const full = multiple && max !== undefined && selected.length >= max;
  return (
    <fieldset className="space-y-2" aria-describedby={error ? `${name}-error` : undefined}>
      <legend className="type-label text-ink">{legend}</legend>
      {hint && <p className="type-caption text-ink-secondary">{hint}</p>}
      <div className={cn("grid gap-2", columns === 2 && "sm:grid-cols-2")}>
        {options.map((option) => {
          const checked = selected.includes(option.value);
          const disabled = multiple && full && !checked;
          return (
            <label
              key={option.value}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 type-body-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                checked ? "border-line-selected bg-brand-subtle text-ink" : "border-line text-ink-secondary hover:bg-surface-low",
                disabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
              )}
            >
              <input
                type={multiple ? "checkbox" : "radio"}
                name={name}
                value={option.value}
                checked={checked}
                disabled={disabled}
                aria-invalid={error ? true : undefined}
                className="sr-only"
                onChange={() => {
                  if (!multiple) onChange(option.value);
                  else onChange(checked ? selected.filter((item) => item !== option.value) : [...selected, option.value]);
                }}
              />
              <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center border", multiple ? "rounded-md" : "rounded-full", checked ? "border-line-selected bg-brand" : "border-line bg-surface")}>
                {checked && <span className={cn("block bg-ink-inverse", multiple ? "size-2.5 rounded-sm" : "size-2 rounded-full")} />}
              </span>
              <span className="flex-1">{option.label}</span>
            </label>
          );
        })}
      </div>
      {max !== undefined && multiple && (
        <p className="type-caption text-ink-secondary" aria-live="polite">
          {selected.length} of {max} chosen
        </p>
      )}
      {error && (
        <p id={`${name}-error`} role="alert" className="type-caption text-status-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}

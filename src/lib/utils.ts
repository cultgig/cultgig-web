import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/* Our named font sizes must be registered, or tailwind-merge reads `text-compact` as a colour
 * and drops it next to `text-ink`. */
const twMerge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: ['micro', 'compact', 'emphasis', 'wordmark', 'figure'] }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

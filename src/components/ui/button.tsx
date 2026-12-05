import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { CircleNotch } from "@phosphor-icons/react"
import { useMarketplaceWritePending } from "@/state/MarketplaceContext"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-[color,background-color,border-color,transform] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:bg-surface-high disabled:text-ink-secondary disabled:border-surface-high disabled:shadow-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-xs hover:bg-brand-hover active:bg-brand-pressed",
        destructive:
          "bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90",
        outline:
          "border border-line bg-surface text-ink shadow-xs hover:bg-surface-low active:bg-surface-container active:border-line-strong",
        secondary:
          "bg-surface-low text-ink hover:bg-surface-container active:bg-surface-high",
        ghost: "text-ink hover:bg-surface-low active:bg-surface-container",
        link: "text-brand underline-offset-4 hover:text-brand-hover hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2 touch:min-h-11",
        sm: "h-8 rounded-md px-3 text-compact touch:min-h-11",
        lg: "h-12 rounded-lg px-6 text-emphasis",
        icon: "h-10 w-10 touch:min-h-11 touch:min-w-11",
        "icon-sm": "h-8 w-8 touch:min-h-11 touch:min-w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  loading?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading, disabled, children, type, ...props }, ref) => {
    const writePending = useMarketplaceWritePending()
    const busy = loading ?? (type === "submit" && writePending)
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        type={type}
        disabled={disabled || (busy && !asChild)}
        aria-busy={busy || undefined}
        {...props}
      >
        {asChild ? children : (
          <>
            {busy && <CircleNotch className="animate-spin" aria-hidden />}
            {children}
          </>
        )}
      </Comp>
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }

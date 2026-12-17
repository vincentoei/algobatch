// Adapted from shadcn/ui's New York Button (MIT).
import type { ComponentProps } from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { twMerge } from "tailwind-merge"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-teal-700 disabled:pointer-events-none disabled:opacity-60",
  {
    variants: {
      variant: {
        default: "bg-slate-800 px-4 py-2.5 text-white",
        ghost: "px-3 py-2 text-slate-700 hover:bg-slate-200",
        tile: "justify-start gap-4 rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-xs hover:border-teal-600",
      },
    },
    defaultVariants: { variant: "default" },
  },
)

export function Button({
  variant, className, ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return <button data-slot="button" className={twMerge(buttonVariants({ variant }), className)} {...props} />
}

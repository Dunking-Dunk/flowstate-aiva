import * as React from "react";
import { cn } from "@/lib/utils";

/** The browser's own picker in shadcn/ui's look: it works with a thumb on a phone and keeps the plain onChange. */
const NativeSelect = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn("h-11 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50", className)}
    {...props}
  />
));
NativeSelect.displayName = "NativeSelect";

export { NativeSelect };

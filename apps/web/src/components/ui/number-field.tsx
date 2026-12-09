"use client";

import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";
import { MinusIcon, PlusIcon } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/cn";

// Base UI put `id` on the input (so a `<Label htmlFor>` reaches it); the SDK's
// root would take it for itself. The id travels to the control instead.
const NumberFieldIdContext = React.createContext<string | undefined>(undefined);

type WithClassName<P> = Omit<P, "className"> & { className?: string };

function NumberField({
  id,
  className,
  size = "default",
  ...props
}: WithClassName<React.ComponentProps<typeof NumberInput>> & {
  size?: "sm" | "default" | "lg";
}) {
  return (
    <NumberFieldIdContext.Provider value={id}>
      <NumberInput
        className={cn("flex w-full flex-col items-start gap-2", className)}
        data-size={size}
        data-slot="number-field"
        {...props}
      />
    </NumberFieldIdContext.Provider>
  );
}

function NumberFieldGroup({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof NumberInputGroup>>) {
  return (
    <NumberInputGroup
      className={cn(
        "relative flex w-full justify-between rounded-lg border border-input bg-background not-dark:bg-clip-padding text-base text-foreground shadow-xs/5 ring-ring/24 transition-shadow before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] not-data-disabled:not-focus-within:not-aria-invalid:before:shadow-[0_1px_--theme(--color-black/4%)] focus-within:border-ring focus-within:ring-[3px] has-aria-invalid:border-destructive/36 has-autofill:bg-foreground/4 focus-within:has-aria-invalid:border-destructive/64 focus-within:has-aria-invalid:ring-destructive/48 data-disabled:pointer-events-none data-disabled:opacity-64 sm:text-sm dark:bg-input/32 dark:has-autofill:bg-foreground/8 dark:has-aria-invalid:ring-destructive/24 dark:not-data-disabled:not-focus-within:not-aria-invalid:before:shadow-[0_-1px_--theme(--color-white/6%)] [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 [[data-disabled],:focus-within,[aria-invalid]]:shadow-none",
        className,
      )}
      data-slot="number-field-group"
      {...props}
    />
  );
}

// The step buttons carry no text; Base UI named them itself, the SDK leaves
// the name to the caller, so the incumbent names are kept here.
function NumberFieldDecrement({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof NumberInputDecrement>>) {
  return (
    <NumberInputDecrement
      aria-label="Decrease"
      className={cn(
        "relative flex shrink-0 cursor-pointer items-center justify-center rounded-s-[calc(var(--radius-lg)-1px)] in-data-[size=sm]:px-[calc(--spacing(2.5)-1px)] px-[calc(--spacing(3)-1px)] transition-colors pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 hover:bg-accent",
        className,
      )}
      data-slot="number-field-decrement"
      {...props}
    >
      <MinusIcon />
    </NumberInputDecrement>
  );
}

function NumberFieldIncrement({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof NumberInputIncrement>>) {
  return (
    <NumberInputIncrement
      aria-label="Increase"
      className={cn(
        "relative flex shrink-0 cursor-pointer items-center justify-center rounded-e-[calc(var(--radius-lg)-1px)] in-data-[size=sm]:px-[calc(--spacing(2.5)-1px)] px-[calc(--spacing(3)-1px)] transition-colors pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 hover:bg-accent",
        className,
      )}
      data-slot="number-field-increment"
      {...props}
    >
      <PlusIcon />
    </NumberInputIncrement>
  );
}

function NumberFieldInput({
  className,
  ...props
}: WithClassName<React.ComponentProps<typeof NumberInputControl>>) {
  const id = React.useContext(NumberFieldIdContext);
  return (
    <NumberInputControl
      aria-roledescription="Number field"
      className={cn(
        "h-8.5 in-data-[size=lg]:h-9.5 in-data-[size=sm]:h-7.5 w-full min-w-0 grow bg-transparent in-data-[size=sm]:px-[calc(--spacing(2.5)-1px)] px-[calc(--spacing(3)-1px)] text-center tabular-nums in-data-[size=lg]:leading-9.5 in-data-[size=sm]:leading-7.5 leading-8.5 outline-none [transition:background-color_5000000s_ease-in-out_0s] sm:h-7.5 sm:in-data-[size=lg]:h-8.5 sm:in-data-[size=sm]:h-6.5 sm:in-data-[size=lg]:leading-8.5 sm:in-data-[size=sm]:leading-8.5 sm:leading-7.5",
        className,
      )}
      data-slot="number-field-input"
      id={id}
      {...props}
    />
  );
}

export {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
};

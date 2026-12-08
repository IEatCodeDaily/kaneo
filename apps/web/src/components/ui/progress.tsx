"use client";

import {
  ProgressIndicator as ProgressIndicatorPart,
  ProgressLabel as ProgressLabelPart,
  Progress as ProgressRoot,
  type ProgressState,
  ProgressTrack as ProgressTrackPart,
  ProgressValue as ProgressValuePart,
} from "@ui-sdk/react/progress";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/cn";

type ProgressProps = Omit<
  ComponentProps<typeof ProgressRoot>,
  "children" | "format" | "getValueLabel" | "locale"
> & {
  children?: ReactNode;
  format?: Intl.NumberFormatOptions;
  getAriaValueText?: (
    formattedValue: string | null,
    value: number | null,
  ) => string;
  locale?: Intl.LocalesArgument;
};

function Progress({
  className,
  children,
  format,
  getAriaValueText,
  locale,
  ...props
}: ProgressProps) {
  // The existing display formats the raw reading, not its position in the range.
  const formatter = new Intl.NumberFormat(
    locale,
    format ?? { style: "percent" },
  );
  return (
    <ProgressRoot
      className={cn("flex w-full flex-col gap-2", className)}
      data-slot="progress"
      format={(value) => formatter.format(format ? value : value / 100)}
      getValueLabel={(value, { formatted }) =>
        getAriaValueText
          ? getAriaValueText(formatted, value)
          : value == null
            ? "indeterminate progress"
            : formatted
      }
      {...props}
    >
      {children ? (
        children
      ) : (
        <ProgressTrack>
          <ProgressIndicator />
        </ProgressTrack>
      )}
      {/* Keep the existing NVDA/JAWS label-announcement workaround. */}
      <span className="sr-only" role="presentation">
        x
      </span>
    </ProgressRoot>
  );
}

function ProgressLabel({
  className,
  ...props
}: ComponentProps<typeof ProgressLabelPart>) {
  return (
    <ProgressLabelPart
      className={cn("font-medium text-sm", className)}
      data-slot="progress-label"
      role="presentation"
      {...props}
    />
  );
}

function ProgressTrack({
  className,
  ...props
}: ComponentProps<typeof ProgressTrackPart>) {
  return (
    <ProgressTrackPart
      className={cn(
        "block h-1.5 w-full overflow-hidden rounded-full bg-input",
        className,
      )}
      data-slot="progress-track"
      {...props}
    />
  );
}

function ProgressIndicator({
  className,
  style,
  ...props
}: ComponentProps<typeof ProgressIndicatorPart>) {
  return (
    <ProgressIndicatorPart
      className={cn(
        "bg-primary transition-[width] duration-300 ease-linear",
        className,
      )}
      data-slot="progress-indicator"
      style={(state: ProgressState) => ({
        height: state.status === "indeterminate" ? undefined : "inherit",
        ...(typeof style === "function" ? style(state) : style),
      })}
      {...props}
    />
  );
}

type ProgressValueProps = Omit<
  ComponentProps<typeof ProgressValuePart>,
  "children"
> & {
  children?:
    | null
    | ((formattedValue: string | null, value: number | null) => ReactNode);
};

function ProgressValue({ className, children, ...props }: ProgressValueProps) {
  return (
    <ProgressValuePart
      className={cn("text-sm tabular-nums", className)}
      data-slot="progress-value"
      {...props}
    >
      {children
        ? ({ text, value }) =>
            children(value == null ? "indeterminate" : text, value)
        : undefined}
    </ProgressValuePart>
  );
}

export {
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
  ProgressValue,
};

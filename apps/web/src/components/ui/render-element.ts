import {
  type RenderProp,
  renderElement as renderSdkElement,
} from "@ui-sdk/react/primitive";
import * as React from "react";

type Props = Record<string, unknown>;
type Handler = (...args: unknown[]) => unknown;
type PreventableEvent = {
  nativeEvent: unknown;
  baseUIHandlerPrevented?: boolean;
  preventBaseUIHandler?: () => void;
};

function isEventHandler(key: string, value: unknown): value is Handler {
  return (
    key.charCodeAt(0) === 111 &&
    key.charCodeAt(1) === 110 &&
    key.charCodeAt(2) >= 65 &&
    key.charCodeAt(2) <= 90 &&
    typeof value === "function"
  );
}

function isSyntheticEvent(event: unknown): event is PreventableEvent {
  return event !== null && typeof event === "object" && "nativeEvent" in event;
}

function makeEventPreventable(event: PreventableEvent) {
  event.preventBaseUIHandler = () => {
    event.baseUIHandlerPrevented = true;
  };
}

function composeHandlers(earlier: Handler, later: Handler): Handler {
  return (...args) => {
    const event = args[0];
    if (isSyntheticEvent(event)) {
      makeEventPreventable(event);
      const result = later(...args);
      if (!event.baseUIHandlerPrevented) {
        earlier(...args);
      }
      return result;
    }

    const result = later(...args);
    earlier(...args);
    return result;
  };
}

export function renderElement<State>(
  tag: string,
  props: Record<string, unknown>,
  render?: RenderProp<State>,
  state?: State,
): React.ReactElement {
  let outerProps = props;
  let preparedRender = render;

  if (React.isValidElement(render)) {
    const overrides: Props = {};
    outerProps = { ...props };
    const renderProps = render.props as Props;

    for (const key in renderProps) {
      const outer = outerProps[key];
      const inner = renderProps[key];
      if (outer === undefined || inner === undefined) {
        continue;
      }
      if (key === "className") {
        overrides[key] = `${inner} ${outer}`;
        delete outerProps[key];
      } else if (isEventHandler(key, inner) && isEventHandler(key, outer)) {
        overrides[key] = composeHandlers(outer, inner);
        delete outerProps[key];
      }
    }

    if (Object.keys(overrides).length > 0) {
      preparedRender = React.cloneElement(render, overrides);
    }
  }

  if (!preparedRender && tag === "button" && outerProps.type == null) {
    outerProps = { ...outerProps, type: "button" };
  }

  return renderSdkElement(tag, outerProps, preparedRender, state);
}

// SDK popup primitives reserve data-slot for their own part names. Wave-4
// wrappers keep the incumbent slot names by rendering through this seam.
// onHostElement rides the SDK's own element ref: the SDK drops a wrapper's
// JSX ref on the floor for its parts, but always hands the element ref to
// the render prop it invokes.
export function renderWithSlot<State>(
  slot: string,
  render?: RenderProp<State>,
  onHostElement?: (element: HTMLElement | null) => void,
): RenderProp<State> {
  return (props, state) => {
    const outerProps: Props = { ...props, "data-slot": slot };
    if (onHostElement) {
      const sdkRef = outerProps.ref as
        | ((node: HTMLElement | null) => void)
        | undefined;
      outerProps.ref = (node: HTMLElement | null) => {
        sdkRef?.(node);
        onHostElement(node);
      };
    }
    return renderElement("div", outerProps, render, state);
  };
}

// Same seam for parts whose host element is not the popup div.
export function renderWithSlotAs<State>(
  tag: string,
  slot: string,
  render?: RenderProp<State>,
): RenderProp<State> {
  return (props, state) =>
    renderElement(tag, { ...props, "data-slot": slot }, render, state);
}

// A composed outer part may lend its slot to the primitive it renders (for
// example Button render={<DialogClose />}). Keep that incoming slot when one
// is present; otherwise use the primitive's incumbent slot.
export function partSlot(props: Record<string, unknown>, fallback: string) {
  return typeof props["data-slot"] === "string"
    ? (props["data-slot"] as string)
    : fallback;
}

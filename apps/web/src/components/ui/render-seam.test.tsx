import "@/test/jsdom-elements";
import "@/test/no-animations";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./dialog";

vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));

afterEach(cleanup);

type LinkProps = React.ComponentProps<"a">;

const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(
  function Link(props, ref) {
    return <a ref={ref} {...props} />;
  },
);

function closeFixture(
  direction: "button-renders-close" | "close-renders-button",
) {
  return function CloseFixture() {
    const [open, setOpen] = React.useState(true);
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Seam fixture</DialogTitle>
          </DialogHeader>
          {direction === "button-renders-close" ? (
            <Button
              className="button-side-class"
              render={<DialogClose className="close-side-class" />}
              variant="outline"
            >
              Cancel
            </Button>
          ) : (
            <DialogClose
              className="close-side-class"
              render={
                <Button className="button-side-class" variant="outline" />
              }
            >
              Cancel
            </DialogClose>
          )}
        </DialogContent>
      </Dialog>
    );
  };
}

describe("W1 render seam parity", () => {
  it("composes render={<Link />} into one element with both classes, refs and handlers", () => {
    const outerRef = React.createRef<HTMLAnchorElement>();
    const innerRef = React.createRef<HTMLAnchorElement>();
    const calls: string[] = [];

    const { container } = render(
      <Button
        className="caller-button-class"
        onClick={() => calls.push("button")}
        ref={outerRef as unknown as React.Ref<HTMLButtonElement>}
        render={
          <Link
            className="caller-link-class"
            href="/settings"
            onClick={() => calls.push("link")}
            ref={innerRef}
          />
        }
      >
        Settings
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Settings" });
    expect(container.querySelectorAll("button, a")).toHaveLength(1);
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "/settings");
    expect(link).toHaveAttribute("data-slot", "button");
    expect(link.className).toContain("caller-button-class");
    expect(link.className).toContain("caller-link-class");
    expect(link.className).toContain("inline-flex");
    expect(outerRef.current).toBe(link);
    expect(innerRef.current).toBe(link);
    expect(link).not.toHaveAttribute("type");

    fireEvent.click(link);
    expect(calls).toEqual(["link", "button"]);
  });

  it("keeps type=button on the native default button", () => {
    render(<Button>Plain</Button>);

    expect(screen.getByRole("button", { name: "Plain" })).toHaveAttribute(
      "type",
      "button",
    );
  });

  it("supports the render function form with props, state, ref and handler", () => {
    const outerRef = React.createRef<HTMLAnchorElement>();
    const onClick = vi.fn();
    let seenState: unknown;

    const { container } = render(
      <Button
        className="function-caller-class"
        onClick={onClick}
        ref={outerRef as unknown as React.Ref<HTMLButtonElement>}
        render={(props, state) => {
          seenState = state;
          return (
            <a
              {...props}
              className={`${props.className} function-render-class`}
              href="/function"
            />
          );
        }}
      >
        Function body
      </Button>,
    );

    const link = screen.getByRole("link", { name: /Function body/ });
    expect(container.querySelectorAll("button, a")).toHaveLength(1);
    expect(link.className).toContain("function-caller-class");
    expect(link.className).toContain("function-render-class");
    expect(link).toHaveAttribute("data-slot", "button");
    expect(outerRef.current).toBe(link);
    expect(seenState).toEqual({});

    fireEvent.click(link);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the later handler running when the render element prevents default", () => {
    const calls: string[] = [];
    render(
      <Button
        onClick={() => calls.push("button")}
        render={
          <Link
            href="/prevented"
            onClick={(event) => {
              event.preventDefault();
              calls.push("link");
            }}
          />
        }
      >
        Prevented
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Prevented" });
    expect(fireEvent.click(link)).toBe(false);
    expect(calls).toEqual(["link", "button"]);
  });

  it("puts the caller class after the render element class so the caller wins a conflict", () => {
    render(
      <Button
        className="h-6"
        render={<Link href="/conflict" className="h-9" />}
      >
        Conflict
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Conflict" });
    const tokens = link.className.split(/\s+/);

    // tailwind-merge in a composed child resolves a conflict by token order,
    // so the caller's class has to come last.
    expect(tokens).toContain("h-9");
    expect(tokens).toContain("h-6");
    expect(tokens.lastIndexOf("h-6")).toBeGreaterThan(tokens.indexOf("h-9"));
  });

  it("keeps Button render={<Close />} one closing element", async () => {
    const Fixture = closeFixture("button-renders-close");
    render(<Fixture />);

    const close = screen.getByRole("button", { name: "Cancel" });
    expect(close.querySelectorAll("button")).toHaveLength(0);
    expect(close.className).toContain("button-side-class");
    expect(close.className).toContain("close-side-class");
    expect(close).toHaveAttribute("data-slot", "button");
    expect(screen.getByText("Seam fixture")).toBeInTheDocument();

    fireEvent.click(close);
    await waitFor(() =>
      expect(screen.queryByText("Seam fixture")).not.toBeInTheDocument(),
    );
  });

  it("keeps Close render={<Button />} one closing element", async () => {
    const Fixture = closeFixture("close-renders-button");
    render(<Fixture />);

    const close = screen.getByRole("button", { name: "Cancel" });
    expect(close.querySelectorAll("button")).toHaveLength(0);
    expect(close.className).toContain("button-side-class");
    expect(close.className).toContain("close-side-class");
    expect(close).toHaveAttribute("data-slot", "dialog-close");
    expect(screen.getByText("Seam fixture")).toBeInTheDocument();

    fireEvent.click(close);
    await waitFor(() =>
      expect(screen.queryByText("Seam fixture")).not.toBeInTheDocument(),
    );
  });

  it("keeps a consumer slot on a rendered close part", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Slot fixture</DialogTitle>
          </DialogHeader>
          <DialogClose
            data-slot="custom-close"
            render={<Button variant="outline" />}
          >
            Cancel
          </DialogClose>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute(
      "data-slot",
      "custom-close",
    );
  });
});

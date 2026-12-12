import "@/test/no-animations";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointerPress } from "@/test/press";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog";
import { CommandDialog, CommandDialogPopup } from "./command";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./sheet";

vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));

afterEach(cleanup);

function dialogBody(title = "Details") {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Details description</DialogDescription>
      </DialogHeader>
      <input aria-label="Detail field" />
      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
      </DialogFooter>
    </>
  );
}

function ControlledDialog({
  contentProps,
  dialogProps,
}: {
  contentProps?: Omit<React.ComponentProps<typeof DialogContent>, "children">;
  dialogProps?: Omit<React.ComponentProps<typeof Dialog>, "children">;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button">Outside</button>
      <Dialog open={open} onOpenChange={setOpen} {...dialogProps}>
        <DialogTrigger>Open details</DialogTrigger>
        <DialogContent {...contentProps}>{dialogBody()}</DialogContent>
      </Dialog>
    </>
  );
}

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe("W5 modal overlay parity baselines", () => {
  it("names and describes a dialog, moves focus inside, closes on Escape and returns focus", async () => {
    render(<ControlledDialog />);

    const trigger = screen.getByRole("button", { name: "Open details" });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Details" });
    const title = screen.getByText("Details");
    const description = screen.getByText("Details description");
    expect(dialog).toHaveAttribute("data-slot", "dialog-popup");
    expect(dialog.getAttribute("aria-labelledby")).toBe(title.id);
    expect(dialog.getAttribute("aria-describedby")).toBe(description.id);
    expect(
      document.querySelector('[data-slot="dialog-backdrop"]'),
    ).not.toBeNull();

    const input = screen.getByLabelText("Detail field");
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.keyDown(input, { key: "Escape" });

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Details" }),
      ).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it("honors a function initialFocus", async () => {
    function InitialFocusFixture() {
      const formRef = React.useRef<HTMLFormElement>(null);
      return (
        <Dialog open>
          <DialogContent
            initialFocus={() =>
              formRef.current?.querySelector<HTMLElement>(
                'input, textarea, [role="button"], button',
              ) ?? null
            }
          >
            <DialogHeader>
              <DialogTitle>New row</DialogTitle>
            </DialogHeader>
            <form ref={formRef}>
              <input aria-label="Row title" />
            </form>
          </DialogContent>
        </Dialog>
      );
    }

    render(<InitialFocusFixture />);

    await waitFor(() =>
      expect(screen.getByLabelText("Row title")).toHaveFocus(),
    );
  });

  it("closes a dismissible dialog from its backdrop and keeps a controlled dirty dialog open", async () => {
    const { unmount } = render(<ControlledDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Open details" }));
    await screen.findByRole("dialog", { name: "Details" });

    const backdrop = document.querySelector('[data-slot="dialog-backdrop"]');
    expect(backdrop).not.toBeNull();
    pointerPress(backdrop as Element);

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Details" }),
      ).not.toBeInTheDocument(),
    );
    unmount();

    function DirtyDialog() {
      return (
        <Dialog open onOpenChange={() => {}}>
          <DialogContent>{dialogBody("Dirty form")}</DialogContent>
        </Dialog>
      );
    }
    render(<DirtyDialog />);
    const input = await screen.findByLabelText("Detail field");
    fireEvent.keyDown(input, { key: "Escape" });
    await settle();
    expect(
      screen.getByRole("dialog", { name: "Dirty form" }),
    ).toBeInTheDocument();
  });

  it("closes only the topmost nested dialog on Escape", async () => {
    function NestedFixture() {
      const [parentOpen, setParentOpen] = React.useState(true);
      const [childOpen, setChildOpen] = React.useState(false);
      return (
        <Dialog open={parentOpen} onOpenChange={setParentOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Parent dialog</DialogTitle>
            </DialogHeader>
            <input aria-label="Parent field" />
            <Dialog open={childOpen} onOpenChange={setChildOpen}>
              <DialogTrigger>Open child</DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Child dialog</DialogTitle>
                </DialogHeader>
                <input aria-label="Child field" />
                <DialogFooter>
                  <DialogClose>Close child</DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </DialogContent>
        </Dialog>
      );
    }

    render(<NestedFixture />);
    fireEvent.click(screen.getByRole("button", { name: "Open child" }));
    const child = await screen.findByRole("dialog", {
      name: "Child dialog",
    });
    const parent = screen.getByRole("dialog", {
      name: "Parent dialog",
      hidden: true,
    });

    expect(
      parent.hasAttribute("data-nested-dialog-open") ||
        parent.hasAttribute("data-nested-open"),
    ).toBe(true);
    await waitFor(() =>
      expect(screen.getByLabelText("Child field")).toHaveFocus(),
    );

    fireEvent.keyDown(screen.getByLabelText("Child field"), {
      key: "Escape",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Child dialog" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("dialog", { name: "Parent dialog" }),
    ).toBeInTheDocument();
    expect(child).not.toBeInTheDocument();

    const parentInput = screen.getByLabelText("Parent field");
    parentInput.focus();
    fireEvent.keyDown(parentInput, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Parent dialog" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("treats a dialog opened from a sheet as the nested topmost layer", async () => {
    function DialogInSheet() {
      const [dialogOpen, setDialogOpen] = React.useState(true);
      return (
        <Sheet open onOpenChange={() => {}}>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Row sheet</SheetTitle>
              <SheetDescription>Sheet description</SheetDescription>
            </SheetHeader>
            <input aria-label="Sheet field" />
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Nested picker</DialogTitle>
                </DialogHeader>
                <input aria-label="Nested field" />
              </DialogContent>
            </Dialog>
          </SheetContent>
        </Sheet>
      );
    }

    render(<DialogInSheet />);
    const sheet = await screen.findByRole("dialog", {
      name: "Row sheet",
      hidden: true,
    });
    await screen.findByRole("dialog", { name: "Nested picker" });
    expect(
      sheet.hasAttribute("data-nested-dialog-open") ||
        sheet.hasAttribute("data-nested-open"),
    ).toBe(true);

    fireEvent.keyDown(screen.getByLabelText("Nested field"), {
      key: "Escape",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Nested picker" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("dialog", { name: "Row sheet" }),
    ).toBeInTheDocument();
  });

  it("uses alertdialog semantics, focuses a close action, refuses backdrop dismissal and closes on Escape", async () => {
    function AlertFixture() {
      const [open, setOpen] = React.useState(false);
      return (
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogTrigger>Delete row</AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete row?</AlertDialogTitle>
              <AlertDialogDescription>
                This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose>Cancel</AlertDialogClose>
              <AlertDialogClose>Delete</AlertDialogClose>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      );
    }

    render(<AlertFixture />);
    const trigger = screen.getByRole("button", { name: "Delete row" });
    fireEvent.click(trigger);
    const alert = await screen.findByRole("alertdialog", {
      name: "Delete row?",
    });
    expect(alert).toHaveAttribute("data-slot", "alert-dialog-popup");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );

    const backdrop = document.querySelector(
      '[data-slot="alert-dialog-backdrop"]',
    );
    expect(backdrop).not.toBeNull();
    pointerPress(backdrop as Element);
    await settle();
    expect(
      screen.getByRole("alertdialog", { name: "Delete row?" }),
    ).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), {
      key: "Escape",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("alertdialog", { name: "Delete row?" }),
      ).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it("names a sheet as a dialog and closes it from an explicit close part", async () => {
    function SheetFixture() {
      const [open, setOpen] = React.useState(true);
      return (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Task drawer</SheetTitle>
              <SheetDescription>Task drawer description</SheetDescription>
            </SheetHeader>
            <input aria-label="Task title" />
            <SheetClose>Done</SheetClose>
          </SheetContent>
        </Sheet>
      );
    }

    render(<SheetFixture />);
    const sheet = await screen.findByRole("dialog", { name: "Task drawer" });
    const description = screen.getByText("Task drawer description");
    expect(sheet).toHaveAttribute("data-slot", "sheet-popup");
    expect(sheet.getAttribute("aria-describedby")).toBe(description.id);
    await waitFor(() =>
      expect(screen.getByLabelText("Task title")).toHaveFocus(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Task drawer" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("opens command dialog chrome with dialog semantics and closes it on Escape", async () => {
    function CommandFixture() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open palette
          </button>
          <CommandDialog open={open} onOpenChange={setOpen}>
            <CommandDialogPopup instant>
              <div role="document" aria-label="Palette body">
                <input aria-label="Command query" />
              </div>
            </CommandDialogPopup>
          </CommandDialog>
        </>
      );
    }

    render(<CommandFixture />);
    const trigger = screen.getByRole("button", { name: "Open palette" });
    trigger.focus();
    fireEvent.click(trigger);
    const popup = await screen.findByRole("dialog");
    expect(popup).toHaveAttribute("data-slot", "command-dialog-popup");

    const query = screen.getByLabelText("Command query");
    query.focus();
    fireEvent.change(query, { target: { value: "new" } });
    expect(query).toHaveValue("new");
    fireEvent.keyDown(query, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it("keeps a dialog opened from inside a form out of that form", async () => {
    // The popup must not become a nested <form>: a form inside a form is
    // invalid HTML and its submit button would submit the outer form. The
    // incumbent portals to body; the wrapper pins the SDK container to body.
    function FormOpenedDialog() {
      return (
        <form aria-label="Outer form">
          <Dialog open>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>From a form</DialogTitle>
              </DialogHeader>
              <form aria-label="Inner form">
                <input aria-label="Inner field" />
              </form>
            </DialogContent>
          </Dialog>
        </form>
      );
    }

    render(<FormOpenedDialog />);

    const dialog = await screen.findByRole("dialog", { name: "From a form" });
    const outer = screen.getByRole("form", { name: "Outer form" });
    expect(outer.contains(dialog)).toBe(false);
    expect(dialog.ownerDocument.body.contains(dialog)).toBe(true);
  });
});

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "./form";

vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));

afterEach(cleanup);

type Values = {
  name: string;
};

function Fixture() {
  const form = useForm<Values>({
    defaultValues: { name: "" },
  });

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(() => {})}>
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Name</FormLabel>
              <FormControl>
                <input {...field} />
              </FormControl>
              <FormDescription>Shown help</FormDescription>
              <FormMessage />
            </FormItem>
          )}
          rules={{ required: "Name required" }}
        />
        <button type="submit">Save</button>
      </form>
    </Form>
  );
}

describe("FormControl parity", () => {
  it("puts id, aria-describedby and aria-invalid on the control", () => {
    render(<Fixture />);

    const input = screen.getByLabelText("Name");
    const description = screen.getByText("Shown help");
    expect(input).toHaveAttribute("data-slot", "form-control");
    expect(input.id).toMatch(/-form-item$/);
    expect(description.id).toBe(
      input.id.replace(/-form-item$/, "-form-item-description"),
    );
    expect(input).toHaveAttribute("aria-describedby", description.id);
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it("describes the error and react-hook-form still focuses the control", async () => {
    render(<Fixture />);

    const input = screen.getByLabelText("Name");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
    const description = screen.getByText("Shown help");
    const message = screen.getByText("Name required");
    expect(input).toHaveAttribute(
      "aria-describedby",
      `${description.id} ${message.id}`,
    );
    expect(document.activeElement).toBe(input);
  });
});

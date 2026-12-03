import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SearchResultContent } from "./search-result-content";

describe("SearchResultContent", () => {
  afterEach(cleanup);
  it("shows the stable ticket reference and context beside the title", () => {
    render(
      <SearchResultContent
        query="gasket"
        result={{
          id: "task-1",
          type: "task",
          title: "Replace gasket",
          reference: "KFL-123",
          context: "Integration Board · NevrLabs",
          status: "in-progress",
          userName: "Ayu Saraswati",
        }}
      />,
    );

    expect(screen.getByTestId("search-result-reference")).toHaveTextContent(
      "KFL-123",
    );
    expect(screen.getByTestId("search-result-title")).toHaveTextContent(
      "Replace gasket",
    );
    expect(screen.getByTestId("search-result-context")).toHaveTextContent(
      "Integration Board · NevrLabs",
    );
    expect(screen.getByTestId("search-result-context")).toHaveTextContent(
      "Ayu Saraswati",
    );
  });

  it("does not duplicate a reference already embedded in an issue title", () => {
    render(
      <SearchResultContent
        query="pressure"
        result={{
          id: "issue-1",
          type: "issue",
          title: "#42 Pressure sensor fails",
          reference: "#42",
          context: "acme/delivery",
        }}
      />,
    );

    expect(screen.getByTestId("search-result-reference")).toHaveTextContent(
      "#42",
    );
    expect(screen.getByTestId("search-result-title")).toHaveTextContent(
      "Pressure sensor fails",
    );
    expect(screen.getByTestId("search-result-title")).not.toHaveTextContent(
      "#42",
    );
  });
  it("does not repeat a reference that is the whole repository title", () => {
    render(
      <SearchResultContent
        query="acme"
        result={{
          id: "repo-1",
          type: "repository",
          title: "acme/delivery",
          reference: "acme/delivery",
          context: "NevrLabs",
        }}
      />,
    );

    expect(screen.queryByTestId("search-result-reference")).toBeNull();
    expect(screen.getByTestId("search-result-title")).toHaveTextContent(
      "acme/delivery",
    );
  });
});

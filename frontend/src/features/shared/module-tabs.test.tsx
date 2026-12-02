import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ModuleTabs } from "./module-tabs";

describe("ModuleTabs", () => {
  it("links the list and its recurring profiles, marking the current one", () => {
    render(<ModuleTabs module="invoices" current="recurring" role="owner" />);
    expect(screen.getByRole("link", { name: "All Invoices" })).toHaveAttribute("href", "/sales/invoices");
    const recurring = screen.getByRole("link", { name: "Recurring Invoices" });
    expect(recurring).toHaveAttribute("href", "/sales/recurring-invoices");
    expect(recurring).toHaveAttribute("aria-current", "page");
  });

  it("renders nothing when the role can open only one of the two", () => {
    const { container } = render(<ModuleTabs module="bills" current="all" role={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

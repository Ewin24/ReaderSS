import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/preact";
import { Pagination } from "./Pagination";

describe("Pagination", () => {
  it("names the nav, shows the position, and disables Prev on the first page", () => {
    const onNextPage = vi.fn();
    render(<Pagination label="Entry pages" page={1} pageCount={3} onNextPage={onNextPage} />);

    expect(screen.getByRole("navigation", { name: "Entry pages" })).toHaveTextContent(
      "Page 1 of 3",
    );
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(onNextPage).toHaveBeenCalledTimes(1);
  });

  it("disables Next on the last page", () => {
    const onPrevPage = vi.fn();
    render(<Pagination label="Article pages" page={3} pageCount={3} onPrevPage={onPrevPage} />);

    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(onPrevPage).toHaveBeenCalledTimes(1);
  });
});

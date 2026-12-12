import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Delta, InkLine, MainButton, Progress, RollingNumber, VerdictMark, outcomeOf } from "@/components/ink";

const points = (abs: number) => `${Math.round(abs)} bodů`;

describe("Delta", () => {
  it("the arrow shows the real direction; the colour says whether that is better", () => {
    const { container, rerender } = render(<Delta change={6} text={points} />);
    const d = () => container.querySelector("[data-delta]");
    expect(d()).toHaveAttribute("data-delta", "better");
    expect(d()).toHaveClass("text-ok");
    expect(d()).toHaveTextContent("6 bodů");
    // Slower time: the number went up, which is worse.
    rerender(<Delta change={150} lowerIsBetter text={(a) => `${a} ms`} />);
    expect(d()).toHaveAttribute("data-delta", "worse");
    expect(d()).toHaveClass("text-muted");
    rerender(<Delta change={-150} lowerIsBetter text={(a) => `${a} ms`} />);
    expect(d()).toHaveAttribute("data-delta", "better");
  });

  it("says nothing without a previous value or when the change rounds to zero", () => {
    const { container, rerender } = render(<Delta change={null} text={points} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Delta change={0.3} text={points} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Delta change={Number.NaN} text={points} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Progress", () => {
  it("each finished sentence keeps its result; the current one shows its own once known", () => {
    const { rerender } = render(<Progress done={["ok", "fail", "excluded"]} current={null} index={3} total={5} />);
    const bar = screen.getByRole("img", { name: "Věta 4 z 5" });
    const segs = () => [...bar.children].map((c) => c.getAttribute("data-seg"));
    expect(segs()).toEqual(["ok", "fail", "excluded", "current", "todo"]);
    rerender(<Progress done={["ok", "fail", "excluded"]} current="slow" index={3} total={5} />);
    expect(segs()).toEqual(["ok", "fail", "excluded", "current-slow", "todo"]);
  });
});

describe("RollingNumber", () => {
  it("screen readers get the value once; each digit rolls on its own", () => {
    const { container } = render(<RollingNumber value="62 %" />);
    expect(screen.getByRole("img", { name: "62 %" })).toBeInTheDocument();
    expect(container.querySelectorAll(".odo")).toHaveLength(2);
  });
});

describe("InkLine and MainButton", () => {
  it("the line takes the shape it is given and is hidden from screen readers", () => {
    render(<InkLine shape="reading" readMs={2400} />);
    const line = screen.getByTestId("ink-line");
    expect(line).toHaveAttribute("data-shape", "reading");
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line.style.getPropertyValue("--read-ms")).toBe("2400ms");
  });

  it("the main button is one control with several forms; waiting and off are disabled", () => {
    const click = vi.fn();
    const { rerender } = render(<MainButton form="record" label="Nahrát" onClick={click} />);
    const b = screen.getByRole("button", { name: "Nahrát" });
    expect(b).toHaveAttribute("data-form", "record");
    fireEvent.click(b);
    expect(click).toHaveBeenCalledTimes(1);
    for (const form of ["wait", "off"] as const) {
      rerender(<MainButton form={form} label="Hodnotím" onClick={click} />);
      expect(screen.getByRole("button", { name: "Hodnotím" })).toBeDisabled();
    }
    rerender(<MainButton form="next" label="Další věta" onClick={click} ringMs={2500} ringKey="a" />);
    expect(screen.getByTestId("countdown-ring").style.getPropertyValue("--ring-ms")).toBe("2500ms");
    rerender(<MainButton form="next" label="Další věta" onClick={click} />);
    expect(screen.queryByTestId("countdown-ring")).toBeNull();
  });
});

describe("VerdictMark", () => {
  it("maps the result to one of four marks; an excluded one is a dashed circle", () => {
    expect([outcomeOf(true, true), outcomeOf(true, false), outcomeOf(false, true), outcomeOf(null, null)]).toEqual(["ok", "slow", "fail", null]);
    const { container } = render(<VerdictMark kind="excluded" size={28} />);
    expect(container.querySelector("[data-mark]")).toHaveAttribute("data-mark", "excluded");
    expect(container.querySelector("[stroke-dasharray]")).not.toBeNull();
  });
});

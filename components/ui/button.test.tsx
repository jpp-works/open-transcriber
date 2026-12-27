import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "./button";

// All buttons are pills; the primary one at 600, with a shadow and 20 px of side padding, but only
// in the normal sizes (the small ones, such as the one in the Calendar grid, stay narrow).

const classes = (el: React.ReactElement) =>
  renderToStaticMarkup(el)
    .match(/class="([^"]*)"/)![1]
    .split(" ");

describe("buttons", () => {
  it("the primary one is a pill, at 600, with a shadow and 20 px of side padding", () => {
    const c = classes(<Button className="h-10 px-3.5">Enviar</Button>);
    expect(c).toEqual(
      expect.arrayContaining(["rounded-full", "font-semibold", "shadow-button", "px-5"]),
    );
    expect(c).not.toContain("px-3.5");
  });

  it("the small primary (xs and sm) keeps its own side padding, to fit the Calendar blocks", () => {
    for (const size of ["xs", "sm"] as const) {
      const c = classes(<Button size={size}>Enviar assistente</Button>);
      expect(c).toContain("rounded-full");
      expect(c).not.toContain("px-5");
    }
  });

  it("an icon-only button does not get the 20 px of side padding", () => {
    expect(classes(<Button size="icon">+</Button>)).not.toContain("px-5");
  });

  it("the secondary one is a pill, without a shadow", () => {
    const c = classes(<Button variant="outline">Exportar</Button>);
    expect(c).toContain("rounded-full");
    expect(c).not.toContain("shadow-button");
  });
});

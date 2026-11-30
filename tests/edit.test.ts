import { describe, expect, it } from "vitest";
import { buildEditPrompt, nearestRatio, PRESETS } from "@/lib/ai/edit";

describe("buildEditPrompt", () => {
  it("usa la edición elegida y siempre pide conservar a las personas", () => {
    const p = buildEditPrompt({ preset: "luz" });
    expect(p).toContain(PRESETS.luz.prompt);
    expect(p).toContain("Keep the same people with exactly the same faces");
  });
  it("si hay marcas, pide quitar lo marcado aunque se combine con otra edición", () => {
    const p = buildEditPrompt({ preset: "bn", marked: true });
    expect(p).toContain(PRESETS.bn.prompt);
    expect(p).toContain("marked with a red circle");
  });
  it("incluye la instrucción libre de los novios", () => {
    expect(buildEditPrompt({ prompt: "quita el vaso de la mesa" })).toContain("«quita el vaso de la mesa»");
  });
});

describe("nearestRatio", () => {
  it("elige la proporción soportada más cercana", () => {
    expect(nearestRatio(2048, 1536)).toBe("4:3");
    expect(nearestRatio(1536, 2048)).toBe("3:4");
    expect(nearestRatio(1920, 1080)).toBe("16:9");
    expect(nearestRatio(1000, 1000)).toBe("1:1");
    expect(nearestRatio(null, 100)).toBeUndefined();
  });
});

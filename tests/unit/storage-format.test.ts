import { describe, expect, it } from "vitest";
import { formatGb, formatStorage, storagePercent } from "@/lib/storage-format";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

describe("storage-format", () => {
  it("formats bytes as GB with one decimal (1024^3)", () => {
    expect(formatStorage(1.5 * GB)).toBe("1.5 GB");
    expect(formatStorage(300 * MB)).toBe("0.3 GB");
    expect(formatStorage(0)).toBe("0.0 GB");
  });

  it("formatGb drops a trailing .0 for whole limits", () => {
    expect(formatGb(2 * GB)).toBe("2");
    expect(formatGb(8 * GB)).toBe("8");
    expect(formatGb(1.5 * GB)).toBe("1.5");
    expect(formatGb(0)).toBe("0");
  });

  it("storagePercent rounds and handles a zero limit", () => {
    expect(storagePercent(1.5 * GB, 2 * GB)).toBe(75);
    expect(storagePercent(3 * GB, 2 * GB)).toBe(150);
    expect(storagePercent(5, 0)).toBe(0);
  });
});

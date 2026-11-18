import { describe, expect, it, vi } from "vitest";
import {
  generateDraftViaCli,
  parseArgs,
  parseCliDraft,
  selectProviders,
  type CommandExecutor,
} from "@/cli/worker";

const goodDraft = {
  listing: {
    title: "Handmade Ceramic Mug, Coffee Lover Gift",
    description: "A handmade ceramic mug.",
    tags: ["ceramic mug", "coffee gift"],
    category: "Home & Living > Kitchen",
    price: null,
  },
  evidence: [],
  inspected_images: [],
  conflicts: [],
  omitted_fields: [],
  warnings: [],
};
const badDraft = {
  ...goodDraft,
  listing: { ...goodDraft.listing, title: "x".repeat(300) },
};

const ok = (stdout: string) => ({ stdout, stderr: "", code: 0 });

describe("parseCliDraft", () => {
  it("parses a raw draft", () => {
    expect(parseCliDraft(JSON.stringify(goodDraft)).listing.title).toBe(goodDraft.listing.title);
  });
  it("unwraps a claude envelope with fenced JSON in result", () => {
    const env = { type: "result", result: "Here:\n```json\n" + JSON.stringify(goodDraft) + "\n```" };
    expect(parseCliDraft(JSON.stringify(env)).listing.tags).toHaveLength(2);
  });
  it("unwraps structured_output objects", () => {
    expect(parseCliDraft(JSON.stringify({ structured_output: goodDraft })).listing).toBeTruthy();
  });
  it("throws on garbage and on CLI errors", () => {
    expect(() => parseCliDraft("no json here")).toThrow();
    expect(() => parseCliDraft(JSON.stringify({ is_error: true, result: "boom" }))).toThrow(/boom/);
  });
});

describe("provider selection", () => {
  it("auto tries agy then claude", () => {
    expect(selectProviders("auto")).toEqual(["agy", "claude"]);
    expect(selectProviders("claude")).toEqual(["claude"]);
    expect(selectProviders("agy")).toEqual(["agy"]);
  });
  it("parses args", () => {
    expect(parseArgs(["--", "--once", "--provider=claude", "--workspace=w1"])).toMatchObject({
      once: true,
      provider: "claude",
      workspaceId: "w1",
    });
    expect(() => parseArgs(["--provider=x"])).toThrow();
  });
});

describe("generateDraftViaCli", () => {
  const base = {
    instruction: "go",
    retryInstruction: (m: string[]) => `retry ${m.join(" ")}`,
    cwd: ".",
    dirs: ["."],
  };

  it("falls back to claude when agy fails", async () => {
    const exec: CommandExecutor = vi.fn(async (cmd) =>
      cmd === "agy" ? { stdout: "", stderr: "nope", code: 1 } : ok(JSON.stringify(goodDraft))
    );
    const res = await generateDraftViaCli({ ...base, exec, providers: selectProviders("auto") });
    expect(res.provider).toBe("claude");
    expect((exec as any).mock.calls.map((c: any[]) => c[0])).toEqual(["agy", "claude"]);
  });

  it("forced provider does not fall back", async () => {
    const exec: CommandExecutor = vi.fn(async () => ({ stdout: "", stderr: "x", code: 1 }));
    await expect(
      generateDraftViaCli({ ...base, exec, providers: selectProviders("agy") })
    ).rejects.toThrow(/All providers failed/);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it("retries once with validation feedback", async () => {
    const exec: CommandExecutor = vi
      .fn()
      .mockResolvedValueOnce(ok(JSON.stringify(badDraft)))
      .mockResolvedValueOnce(ok(JSON.stringify(goodDraft)));
    const res = await generateDraftViaCli({ ...base, exec, providers: ["agy"] });
    expect(res.provider).toBe("agy");
    expect(exec).toHaveBeenCalledTimes(2);
    expect((exec as any).mock.calls[1][1][1]).toMatch(/^retry /);
  });

  it("fails when the retry is still invalid", async () => {
    const exec: CommandExecutor = vi.fn(async () => ok(JSON.stringify(badDraft)));
    await expect(generateDraftViaCli({ ...base, exec, providers: ["agy"] })).rejects.toThrow(
      /validation failed after retry/
    );
    expect(exec).toHaveBeenCalledTimes(2);
  });
});

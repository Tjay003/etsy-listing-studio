import { describe, it, expect, vi } from "vitest";
import { runCli } from "@/cli/jobs";

describe("jobs CLI", () => {
  it("outputs usage and available commands for help", async () => {
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runCli(["node", "jobs", "help"]);

    expect(stdoutSpy).toHaveBeenCalled();
    const outputText = stdoutSpy.mock.calls[0][0] as string;
    const parsed = JSON.parse(outputText);
    expect(parsed.commands).toContain("claim-next [workspace-id]");
    expect(parsed.commands).toContain("context <job-id>");
    expect(parsed.commands).toContain("complete <job-id> <result-json>");

    stdoutSpy.mockRestore();
  });
});

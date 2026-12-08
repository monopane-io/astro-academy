import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = resolve(__dirname, "../../scripts/setup.mjs");

describe("npm run setup", () => {
	it("adds the session secret on a line of its own when .dev.vars has no final newline", () => {
		const dir = mkdtempSync(join(tmpdir(), "setup-"));
		writeFileSync(join(dir, ".dev.vars"), "MONOPANE_API_KEY=msk_kept");
		execFileSync(process.execPath, [SCRIPT], {
			cwd: dir,
			env: {
				PATH: process.env.PATH,
				MONOPANE_PROJECT_ID: "prj_1",
				MONOPANE_SETUP_API_KEY: "key",
				MONOPANE_API_KEY: "msk_kept",
			},
		});
		const lines = readFileSync(join(dir, ".dev.vars"), "utf8").split("\n");
		rmSync(dir, { recursive: true });
		expect(lines).toContain("MONOPANE_API_KEY=msk_kept");
		expect(lines.some((line) => /^SESSION_SECRET=[0-9a-f]{64}$/.test(line))).toBe(true);
	});
});

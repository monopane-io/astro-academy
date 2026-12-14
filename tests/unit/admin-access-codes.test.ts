import { afterEach, describe, expect, it, vi } from "vitest";
import { accessCodePage } from "../../src/lib/admin/access-codes";
import { adminPage, list, monopane } from "./admin-harness";

/**
 * An access code's page in the admin area (src/lib/admin/access-codes.ts):
 * who used each code of a single-use one.
 */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

describe("an access code's page", () => {
	it("names who used each code, beyond the 50 people the page lists", async () => {
		const values = Array.from({ length: 60 }, (_, i) => ({
			code: `CODE-${i}`,
			userId: i === 59 ? null : `usr_${i}`,
			used: true,
			usedAt: "2026-12-01T00:00:00.000Z",
		}));
		// The people list is the newest 50: codes 10 to 58 and one gone since.
		const listed = values.slice(10, 59).map((value) => ({
			id: `red_${value.userId}`,
			userId: value.userId,
			userName: `Listed ${value.userId}`,
			userEmail: null,
			code: value.code,
			redeemedAt: "2026-12-01T00:00:00.000Z",
			status: "active",
			progress: null,
		}));
		const calls = monopane({
			"GET /access-codes/acc_1": {
				id: "acc_1",
				courseId: "crs_1",
				pathId: null,
				name: "Acme seats",
				note: null,
				kind: "single_use",
				code: null,
				enabled: true,
				state: "active",
				maxUsers: 60,
				expiresAt: null,
				emailDomains: [],
				userCount: 59,
				buyerId: null,
				orderIds: [],
				createdAt: "2026-11-30T00:00:00.000Z",
			},
			"GET /access-codes/acc_1/codes": { ...list(values), hasMore: false },
			"GET /access-codes/acc_1/redemptions": list(listed),
			"GET /courses": list([{ id: "crs_1", title: "Safety" }]),
			"GET /paths": list([]),
			"GET /users": (call: { query: URLSearchParams }) =>
				list(
					(call.query.get("ids") ?? "")
						.split(",")
						.filter((id) => id !== "usr_3")
						.map((id) => ({ id, displayName: `Read ${id}`, email: null })),
				),
		});

		const result = await accessCodePage(
			adminPage("/admin/access-codes/acc_1", { params: { accessCodeId: "acc_1" } }),
		);
		const usedBy = result.data?.codes.map((row) => row.usedBy);
		expect(usedBy?.[0]).toBe("Read usr_0");
		expect(usedBy?.[3]).toBe("Someone");
		expect(usedBy?.[10]).toBe("Listed usr_10");
		expect(usedBy?.[59]).toBe("Someone no longer a user");
		expect(usedBy?.filter((name) => name === "Someone")).toHaveLength(1);
		// Only the ten off the people list are read by ID.
		const asked = calls
			.filter((call) => call.path === "/users")
			.flatMap((call) => (call.query.get("ids") ?? "").split(","));
		expect(asked.sort()).toEqual(
			values
				.slice(0, 10)
				.map((value) => value.userId)
				.sort(),
		);
	});
});

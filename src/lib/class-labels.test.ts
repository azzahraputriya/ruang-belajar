// Owns: tests for class and person initials. Not here: role labels, which are a plain lookup.

import { describe, expect, it } from "vitest";
import { initials } from "#/lib/class-labels";

describe("initials", () => {
	it.each([
		["Fisika XI IPA 2", "FX"],
		["dana", "D"],
		["Jo", "J"],
		["王秀英", "王"],
		["🦊 Anggi", "A"],
		["  Sam   Lee ", "SL"],
		["Ólafur Darri", "ÓD"],
		["🦊", "🦊"],
	])("%s reads %s", (name, expected) => {
		expect(initials(name)).toBe(expected);
	});
});

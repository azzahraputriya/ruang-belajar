// Owns: how a class role and a class title read on screen (role names, initials). Not here: the roles themselves (src/db/class-schema.ts).

import type { ClassRole } from "#/db/class-schema";

export const ROLE_LABEL: Record<ClassRole, string> = { teacher: "Guru", student: "Siswa" };

// "Fisika XI IPA 2" becomes "FX". Two letters stay readable in a 40px tile.
// Words that open with an emoji or a symbol are skipped, so "🦊 Anggi" reads "A", not "🦊A".
// Graphemes, not code points, so an accent written as a separate mark stays on its letter.
const graphemes = new Intl.Segmenter();
export function initials(title: string) {
	const words = title.split(/\s+/).filter(Boolean);
	const lettered = words.filter((word) => /^[\p{L}\p{N}]/u.test(word));
	return (lettered.length > 0 ? lettered : words)
		.slice(0, 2)
		.map((word) => graphemes.segment(word)[Symbol.iterator]().next().value?.segment.toUpperCase())
		.join("");
}

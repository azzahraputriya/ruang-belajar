// Owns: a small, realistic class for demo screenshots and rehearsals: one teacher, eight students, three chapters on impulse and momentum, and work in every state. Not here: tests and their fixtures. Throwaway database: DATABASE_URL=…/ruang_showcase UPLOAD_DIR=/tmp/ruang-showcase-uploads pnpm dlx tsx scripts/seed-showcase.ts. Live site, once: see docs/deploy.md.

/* oxlint-disable no-await-in-loop -- Order matters here: positions, attempt numbers, and post times follow the order of the calls. */

import { eq } from "drizzle-orm";
import { user as userTable } from "#/db/auth-schema.gen";
import { classTable } from "#/db/class-schema";
import { db } from "#/db/client";
import { type ModuleId, type StepId, UserId } from "#/db/ids";
import { AnnouncementInput, createAnnouncement } from "#/server/announcements";
import { signUp } from "#/server/auth";
import { CreateClassInput, InviteInput, acceptInvite, createClass, invite } from "#/server/classes";
import { PostInput, createPost, reply } from "#/server/discussions";
import { ModuleInput, StepInput, createModule, createStep, recordVisit } from "#/server/modules";
import { QuestionInput, createQuestion, submitAttempt } from "#/server/quizzes";
import { uploadFile } from "#/server/submission-files";
import {
	DraftInput,
	GradeInput,
	ReturnInput,
	grade,
	listSubmissions,
	returnSubmission,
	saveDraft,
	submit,
} from "#/server/submissions";
import {
	TutorMessageInput,
	type TutorModel,
	sendTutorMessage,
	setTutorConsent,
} from "#/server/tutor";

// The live site is public, so it opts in by name and brings its own password.
const live = process.env.SEED_LIVE === "lms.afiefabd.com";
if (live) {
	if ((process.env.SEED_PASSWORD ?? "").length < 10) {
		throw new Error("Set SEED_PASSWORD to 10 or more characters for the live site.");
	}
} else {
	if (!(process.env.DATABASE_URL ?? "").endsWith("/ruang_showcase")) {
		throw new Error("Point DATABASE_URL at the ruang_showcase database.");
	}
	if (!process.env.UPLOAD_DIR?.startsWith("/tmp/")) {
		throw new Error("Point UPLOAD_DIR at a folder under /tmp.");
	}
}

const PASSWORD = live ? (process.env.SEED_PASSWORD ?? "") : "demo12345";
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

const isOk = <T extends { ok: boolean }>(result: T): result is Extract<T, { ok: true }> =>
	result.ok;
function ok<T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> {
	if (isOk(result)) return result;
	throw new Error(`${what}: ${JSON.stringify(result)}`);
}

async function user(username: string, name: string) {
	const { response } = await signUp({ username, name, password: PASSWORD });
	return UserId.assert(response.user.id);
}

// A tiny valid PNG, so the upload passes the type check.
const PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	),
	(c) => c.charCodeAt(0),
);
const photo = (name: string) => new File([PNG], name, { type: "image/png" });

const READING = `Saat bola menumbuk dinding, dinding memberi gaya yang besar dalam waktu yang singkat. Hasil kali gaya dan selang waktu itu disebut **impuls**.

## Rumus

Impuls (I) sama dengan gaya (F) dikali selang waktu (Δt), dan sama dengan perubahan momentum (Δp):

\`I = F × Δt = Δp = m × v₂ − m × v₁\`

Satuannya newton sekon (N·s), sama dengan kg·m/s.

## Contoh di sekitar kita

| Peristiwa | Yang terjadi pada impuls |
| --- | --- |
| Kantong udara mobil | Selang waktu tumbukan diperpanjang, jadi gaya pada penumpang lebih kecil |
| Menangkap bola sambil menarik tangan | Sama: waktu lebih lama, gaya lebih kecil |
| Palu memukul paku | Waktu sangat singkat, gaya sangat besar |

> Ingat: kecepatan punya arah. Bola yang memantul berbalik arah, jadi tandanya ikut berubah.`;

const read = async (who: UserId, id: StepId) => {
	await recordVisit(who, id, "opened");
	await recordVisit(who, id, "finished");
};

async function main() {
	// Signing up the same usernames twice fails halfway, leaving a half-seeded class behind.
	const [taken] = await db.select().from(userTable).where(eq(userTable.username, "bu.rina"));
	if (taken) throw new Error("bu.rina already exists. This database is already seeded.");
	const guru = await user("bu.rina", "Rina Wulandari");
	const names = [
		["adit", "Aditya Pratama"],
		["bunga", "Bunga Lestari"],
		["citra", "Citra Ayu Kirana"],
		["dimas", "Dimas Saputra"],
		["eka", "Eka Putri Ramadhani"],
		["fajar", "Fajar Nugroho"],
		["gita", "Gita Maharani"],
		["hana", "Hana Safitri"],
	] as const;
	const s: Record<string, UserId> = {};
	for (const [username, name] of names) s[username] = await user(username, name);
	// Signs up during the demo-style screenshots with no class yet, then gets an invite.
	await user("rafi", "Rafi Ananda");

	const { class: kelas } = await createClass(
		guru,
		CreateClassInput.assert({ title: "Fisika XI IPA 2", subject: "Fisika" }),
	);
	const classId = kelas.id;
	await createClass(guru, CreateClassInput.assert({ title: "Fisika XI IPA 3", subject: "Fisika" }));
	for (const [username] of names) {
		const sent = ok(await invite(guru, classId, InviteInput.assert({ username })), "invite");
		ok(await acceptInvite(s[username], sent.inviteId), "accept");
	}
	ok(await invite(guru, classId, InviteInput.assert({ username: "rafi" })), "invite rafi");
	await db.update(classTable).set({ aiTutorEnabled: true }).where(eq(classTable.id, classId));

	await createAnnouncement(
		guru,
		classId,
		AnnouncementInput.assert({
			body: "Selamat datang di kelas Fisika XI IPA 2! Kerjakan Bab 1 sebelum Jumat. Kalau ada yang bingung, tanya di diskusi atau pakai **Tanya tutor** di kuis.",
		}),
	);

	const mod = async (title: string, opens: number | null, due: number | null) =>
		ok(
			await createModule(
				guru,
				classId,
				ModuleInput.assert({
					title,
					opensAt: opens === null ? null : new Date(now + opens * DAY),
					dueAt: due === null ? null : new Date(now + due * DAY),
				}),
			),
			title,
		).module.id as ModuleId;
	const bab1 = await mod("Bab 1: Impuls", -7, 5);
	const bab2 = await mod("Bab 2: Hukum Kekekalan Momentum", -1, 12);
	await mod("Bab 3: Tumbukan", 7, 21);

	const step = async (moduleId: ModuleId, kind: string, title: string, content: unknown) =>
		ok(await createStep(guru, moduleId, StepInput.assert({ kind, title, content })), title).step
			.id as StepId;

	const bacaan = await step(bab1, "reading", "Apa itu impuls?", { body: READING });
	const simulasi = await step(bab1, "embed", "Simulasi: lab tumbukan", {
		url: "https://phet.colorado.edu/sims/html/collision-lab/latest/collision-lab_all.html",
		instructions:
			"Coba ubah massa dan kecepatan bola. Perhatikan apa yang terjadi pada momentum total sebelum dan sesudah tumbukan.",
	});
	const kuis = await step(bab1, "quiz", "Kuis: impuls", { maxAttempts: 3, passScore: 70 });
	const q = async (input: unknown) =>
		ok(await createQuestion(guru, kuis, QuestionInput.assert(input)), "question").question.id;
	const qBola = await q({
		kind: "number",
		prompt:
			"Bola bermassa 0,2 kg menumbuk dinding dengan kecepatan 10 m/s, lalu memantul dengan kecepatan 8 m/s. Berapa besar impuls yang diterima bola (dalam N·s)?",
		correct: { value: 3.6, tolerance: 0.05 },
		feedback: "Ingat, bola berbalik arah. Tanda kecepatannya berubah.",
		solution: "Δp = m(v₂ − v₁) = 0,2 × (−8 − 10) = −3,6 N·s. Besarnya 3,6 N·s.",
	});
	const qSatuan = await q({
		kind: "single_choice",
		prompt: "Satuan impuls adalah …",
		choices: [
			{ id: "a", text: "N·s" },
			{ id: "b", text: "N/s" },
			{ id: "c", text: "J" },
			{ id: "d", text: "kg·m/s²" },
		],
		correct: "a",
		solution: "Impuls = gaya × waktu, jadi satuannya newton × sekon.",
	});
	const qIsian = await q({
		kind: "short_text",
		prompt: "Impuls sama dengan perubahan …",
		correct: "momentum",
	});
	const tugas = await step(bab1, "assignment", "Tugas: percobaan bola memantul", {
		prompt:
			"Jatuhkan bola dari ketinggian 1 m dan ukur tinggi pantulannya tiga kali. Hitung kecepatan sebelum dan sesudah memantul, lalu hitung impulsnya. Unggah foto pengukuranmu.",
		accepts: { text: true, files: true },
		rubric: [
			{ id: "data", title: "Data pengukuran lengkap", maxPoints: 30 },
			{ id: "hitung", title: "Perhitungan impuls benar", maxPoints: 50 },
			{ id: "simpul", title: "Kesimpulan jelas", maxPoints: 20 },
		],
	});
	const refleksi = await step(bab1, "reflection", "Refleksi: bagian tersulit", {
		prompt: "Bagian mana dari bab ini yang paling sulit? Apa yang membantumu memahaminya?",
	});
	const diskusi = await step(bab1, "discussion", "Diskusi: impuls di kehidupan sehari-hari", {
		prompt:
			"Ceritakan satu contoh impuls yang kamu temui sehari-hari. Lalu balas cerita satu teman: apakah gayanya besar atau kecil, dan kenapa?",
		requiredPosts: 1,
		requiredReplies: 1,
	});
	await step(bab2, "reading", "Momentum total sebelum dan sesudah", {
		body: "Pada tumbukan tanpa gaya luar, momentum total sebelum tumbukan sama dengan momentum total sesudahnya.",
	});
	await step(bab2, "quiz", "Kuis: kekekalan momentum", { maxAttempts: 3, passScore: 70 });

	// Progress: Adit is ahead, Bunga ran out of quiz attempts, the rest are spread out.
	for (const who of ["adit", "bunga", "citra", "dimas", "eka", "fajar", "gita"]) {
		await read(s[who], bacaan);
	}
	for (const who of ["adit", "bunga", "dimas", "fajar"]) await read(s[who], simulasi);
	const right = { [qBola]: 3.6, [qSatuan]: "a", [qIsian]: "momentum" };
	await submitAttempt(s.adit, kuis, right);
	await submitAttempt(s.dimas, kuis, { [qBola]: 0.4, [qSatuan]: "a", [qIsian]: "momentum" });
	await submitAttempt(s.dimas, kuis, right);
	await submitAttempt(s.fajar, kuis, { [qBola]: 3.6, [qSatuan]: "a", [qIsian]: "gaya" });
	for (const answer of [0.4, -3.6, 0.4]) {
		await submitAttempt(s.bunga, kuis, { [qBola]: answer, [qSatuan]: "b", [qIsian]: "gaya" });
	}
	await setTutorConsent(s.adit, classId, true);

	// A stored chat the teacher can read even when the live site has no API key or the call fails.
	// Fajar, not Bunga: Bunga's consent and chat are shown live in the demo.
	const replies = [
		"Kita mulai dari rumusnya. Impuls ditulis I = F × Δt. Menurutmu, F × Δt sama dengan perubahan besaran apa pada benda?",
		"Belum tepat. Ingat hukum Newton kedua: F = Δp / Δt. Kalau kedua ruas dikali Δt, F × Δt sama dengan apa?",
		"Langkah itu tepat. Sekarang, p itu lambang besaran apa?",
		"Kalau begitu, coba jawab ulang soal itu di LMS. Kamu masih punya dua percobaan.",
	];
	const scripted: TutorModel = async () => ({
		text: replies.shift() ?? "",
		inputTokens: 0,
		outputTokens: 0,
	});
	await setTutorConsent(s.fajar, classId, true);
	for (const text of [
		'Kenapa jawabanku "gaya" salah?',
		"Perubahan gaya?",
		"Jadi F × Δt sama dengan Δp?",
		"p itu momentum. Jadi aku jawab ulang ya?",
	]) {
		ok(
			await sendTutorMessage(s.fajar, qIsian, TutorMessageInput.assert(text), scripted),
			"tutor turn",
		);
	}

	const hand = async (who: string, text: string, file?: string) => {
		ok(await saveDraft(s[who], tugas, DraftInput.assert({ text })), "draft");
		if (file) ok(await uploadFile(s[who], tugas, photo(file)), "upload");
	};
	await hand(
		"adit",
		"Tinggi jatuh 1 m, tinggi pantulan rata-rata 0,64 m. v₁ = 4,4 m/s ke bawah, v₂ = 3,5 m/s ke atas. Massa bola 0,06 kg, jadi impulsnya 0,06 × (3,5 + 4,4) = 0,47 N·s.",
		"pengukuran-adit.png",
	);
	await hand(
		"dimas",
		"Pantulan rata-rata 0,7 m. Impuls = 0,06 × (3,7 + 4,4) = 0,49 N·s. Kesimpulan: bola kehilangan sedikit energi setiap memantul.",
		"foto-percobaan.png",
	);
	await hand("fajar", "Impuls = 0,06 × (3,5 − 4,4) = −0,05 N·s.");
	await hand("eka", "Data: 0,62 m, 0,65 m, 0,63 m.");
	for (const who of ["adit", "dimas", "fajar"]) ok(await submit(s[who], tugas), "submit");
	const list = await listSubmissions(guru, tugas);
	if (!list.ok) throw new Error("list submissions");
	const sub = (who: string) => {
		const found = list.students.find((r) => r.userId === s[who])?.submission;
		if (!found) throw new Error(`no submission for ${who}`);
		return found.id;
	};
	ok(
		await grade(
			guru,
			sub("dimas"),
			GradeInput.assert({
				points: { data: 30, hitung: 45, simpul: 18 },
				comment: "Rapi dan lengkap. Tulis satuan di setiap langkah, ya.",
			}),
		),
		"grade",
	);
	ok(
		await returnSubmission(
			guru,
			sub("fajar"),
			ReturnInput.assert({
				comment:
					"Arah kecepatan setelah memantul berlawanan, jadi tandanya berubah. Coba hitung lagi.",
			}),
		),
		"return",
	);
	ok(
		await saveDraft(
			s.adit,
			refleksi,
			DraftInput.assert({ text: "Bagian tanda arah kecepatan. Simulasi PhET membantu." }),
		),
		"reflection",
	);
	ok(await submit(s.adit, refleksi), "reflection submit");

	const post = async (who: string, body: string) =>
		ok(await createPost(s[who], diskusi, PostInput.assert({ body })), "post").postId;
	const pAdit = await post(
		"adit",
		"Waktu main futsal, kiper menangkap bola sambil menarik tangannya ke belakang. Tangannya jadi tidak sakit.",
	);
	const pCitra = await post(
		"citra",
		"Helm motor punya busa di dalamnya, jadi kalau terbentur waktunya lebih lama.",
	);
	await post("dimas", "Palu yang memukul paku. Waktunya singkat sekali.");
	ok(
		await reply(
			s.dimas,
			pAdit,
			PostInput.assert({
				body: "Gayanya kecil karena waktu tumbukannya diperpanjang, padahal perubahan momentumnya sama.",
			}),
		),
		"reply",
	);
	ok(
		await reply(
			s.adit,
			pCitra,
			PostInput.assert({ body: "Setuju! Prinsipnya sama dengan kantong udara di mobil." }),
		),
		"reply",
	);

	process.stdout.write(
		`Seeded. Teacher bu.rina, students adit…hana, new user rafi.${live ? "" : ` Password ${PASSWORD}.`}\n`,
	);
	await db.$client.end();
}

await main();

// Owns: the worst-case dataset for /break-ui checks: long Indonesian names, a full class, every step kind with content at its limits, and every submission state. Run against a throwaway database only, never dev or prod: DATABASE_URL=…/ruang_worst UPLOAD_DIR=/tmp/ruang-worst-uploads pnpm dlx tsx scripts/seed-worst-case.ts

/* oxlint-disable no-await-in-loop -- Order matters here: positions, attempt numbers, and post times follow the order of the calls. */

import { eq } from "drizzle-orm";
import { classMember, classTable } from "#/db/class-schema";
import { db } from "#/db/client";
import { type ClassId, type ModuleId, type StepId, UserId } from "#/db/ids";
import { tutorMessage, tutorThread } from "#/db/tutor-schema";
import { AnnouncementInput, createAnnouncement } from "#/server/announcements";
import { signUp } from "#/server/auth";
import { CreateClassInput, InviteInput, acceptInvite, createClass, invite } from "#/server/classes";
import { PostInput, createPost, reply } from "#/server/discussions";
import { ModuleInput, StepInput, createModule, createStep } from "#/server/modules";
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

if (!(process.env.DATABASE_URL ?? "").endsWith("/ruang_worst")) {
	throw new Error(
		"Point DATABASE_URL at the ruang_worst database. This script fills it with junk.",
	);
}

const PASSWORD = "demo12345";
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

async function user(username: string, name: string) {
	const { response } = await signUp({ username, name, password: PASSWORD });
	return UserId.assert(response.user.id);
}

const isOk = <T extends { ok: boolean }>(result: T): result is Extract<T, { ok: true }> =>
	result.ok;

function ok<T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> {
	if (isOk(result)) return result;
	throw new Error(`${what}: ${JSON.stringify(result)}`);
}

async function join(
	teacher: UserId,
	classId: ClassId,
	id: UserId,
	username: string,
	role?: "teacher",
) {
	const sent = ok(
		await invite(teacher, classId, InviteInput.assert({ username, ...(role && { role }) })),
		`invite ${username}`,
	);
	ok(await acceptInvite(id, sent.inviteId), `accept ${username}`);
}

const LONG_URL =
	"https://example.com/sumber-belajar/fisika/kelas-xii/semester-genap/bab-3-gelombang-elektromagnetik/latihan-soal-hots-dan-pembahasan-lengkap?versi=final-revisi-3&sumber=mgmp";

const LONG_READING = `Gelombang elektromagnetik merambat tanpa medium. Baca bagian ini pelan-pelan, lalu kerjakan kuis di langkah berikutnya.

## Spektrum gelombang elektromagnetik dari frekuensi terendah sampai tertinggi beserta contoh penerapannya dalam kehidupan sehari-hari

Sumber tambahan: ${LONG_URL}

| Jenis gelombang | Panjang gelombang (m) | Frekuensi (Hz) | Sumber alami | Contoh penerapan dalam teknologi modern |
| --- | --- | --- | --- | --- |
| Gelombang radio | 1 000 – 100 000 | 3 000 – 300 000 | Petir, bintang | Siaran radio AM dan FM, komunikasi kapal laut |
| Gelombang mikro | 0,001 – 1 | 300 000 000 – 300 000 000 000 | Radiasi latar kosmik | Oven, radar cuaca, jaringan seluler 5G |
| Sinar gamma | < 0,000 000 000 01 | > 30 000 000 000 000 000 000 | Peluruhan radioaktif | Terapi kanker, sterilisasi alat kedokteran |

Rumus: \`c = λ × f = 299792458 m/s\`. Kecepatan ~10 m/s lalu ~20 m/s.

| Istilah | Penjelasan |
| --- | --- |
| Hamburan Rayleigh | Hamburan cahaya oleh partikel yang jauh lebih kecil dari panjang gelombangnya, sehingga cahaya dengan panjang gelombang pendek seperti biru dan ungu dihamburkan jauh lebih kuat daripada cahaya merah, dan itulah sebabnya langit tampak biru pada siang hari. |

 Satuan panjang gelombang yang sangat panjang: Pneumonoultramicroscopicsilicovolcanoconiosis.

${"Paragraf panjang tentang interferensi dan difraksi. ".repeat(40)}
`;

// A PNG header and 2.4 MB of zeros: enough for the type check and a realistic size.
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const file = (name: string) =>
	new File([new Uint8Array([...PNG_HEADER, ...new Uint8Array(2_400_000)])], name, {
		type: "image/png",
	});

async function main() {
	// People. Names are realistic Indonesian names at the 80-character limit, plus the short ones.
	const guru = await user(
		"kusumawardhani.prawiro",
		"Raden Ajeng Siti Nurhaliza Kusumawardhani Prawirodirdjo, S.Pd., M.Pd.",
	);
	const guru2 = await user("pak_budi", "Budi");
	const students = [
		[
			"muhammadrizkyanandapratama_12",
			"Muhammad Rizky Ananda Pratama Putra Wijayakusuma Hadiningrat Suryadiningrat",
		],
		["jo_", "Jo"],
		["niluh.putu.ayu", "Ni Luh Putu Ayu Sri Rahayu Dewi Kusumaningsih"],
		["dana", "dana"],
		["ang.wei", "王秀英"],
		["anggi.fox", "🦊 Anggi"],
		["dang.thi.ngoc", "Đặng Thị Ngọc Hân"],
		["sean.obrien", "Seán O'Brien-Ó Súilleabháin"],
	] as const;
	const ids: UserId[] = [];
	for (const [username, name] of students) ids.push(await user(username, name));
	for (let i = 1; i <= 36; i++) {
		const n = String(i).padStart(2, "0");
		ids.push(await user(`siswa_${n}`, `Siswa Nomor ${n} Kelas Dua Belas MIPA Tiga`));
	}
	const allStudents = [
		...students.map(([u]) => u),
		...Array.from({ length: 36 }, (_, i) => `siswa_${String(i + 1).padStart(2, "0")}`),
	];
	// Someone with no class at all, for the welcome page.
	await user(
		"baru.daftar",
		"Muhammad Rizky Ananda Pratama Putra Wijayakusuma Hadiningrat Suryadiningrat",
	);

	// Classes. The main one at the title and subject limits, then enough short ones to fill the rail.
	const { class: kelas } = await createClass(
		guru,
		CreateClassInput.assert({
			title:
				"Fisika Peminatan Kelas XII MIPA 3 — Semester Genap Tahun Ajaran 2026/2027 (Program Akselerasi)",
			subject: "Fisika Peminatan Matematika dan Ilmu Pengetahuan Alam (MIPA)",
		}),
	);
	const classId = kelas.id;
	for (const [i, title] of [
		"X",
		"IPA Terpadu VII-B",
		"Kimia Organik Lanjutan untuk Olimpiade Sains Nasional Tingkat Provinsi",
		"Bahasa Indonesia",
		"Matematika Wajib XII MIPA 1",
		"Fisika X-2",
		"Fisika X-3",
		"Fisika X-4",
		"Fisika X-5",
		"Fisika X-6",
		"Fisika XI-1",
		"Fisika XI-2",
		"Fisika XI-3",
		"Fisika XI-4",
		"Fisika XI-5",
		"Fisika XI-6",
		"Fisika XI-7",
		"Fisika XI-8",
		"Fisika XII-1",
		"Fisika XII-2",
	].entries()) {
		const { class: c } = await createClass(
			guru,
			CreateClassInput.assert({ title, subject: i === 0 ? "IPA" : "Fisika" }),
		);
		if (i === 2) await join(guru, c.id, ids[0], allStudents[0]);
	}
	await join(guru, classId, guru2, "pak_budi", "teacher");
	// Every student joins except the last three, who stay invited.
	for (const [i, username] of allStudents.entries()) {
		if (i >= allStudents.length - 3) {
			ok(await invite(guru, classId, InviteInput.assert({ username })), `invite ${username}`);
		} else await join(guru, classId, ids[i], username);
	}
	// A pending invite to a second class, for the invite banner.
	const { class: lain } = await createClass(
		guru2,
		CreateClassInput.assert({
			title: "Kimia Organik Lanjutan untuk Olimpiade Sains Nasional Tingkat Provinsi 2027",
			subject: "Kimia",
		}),
	);
	ok(
		await invite(guru2, lain.id, InviteInput.assert({ username: allStudents[0] })),
		"invite to second class",
	);

	await db.update(classTable).set({ aiTutorEnabled: true }).where(eq(classTable.id, classId));

	// Announcements: one at the 10 000 limit-ish, one with an unbreakable URL, one short.
	const announce = (body: string) =>
		createAnnouncement(guru, classId, AnnouncementInput.assert({ body }));
	await announce(
		`Ujian tengah semester dipindah ke hari Senin. Materi: bab 1–3. ${"Bawa kalkulator ilmiah dan penggaris. ".repeat(80)}`,
	);
	await announce(`Tautan pengumpulan tugas tambahan: ${LONG_URL}`);
	await announce("Libur.");

	// Modules: a long title with dates, an empty one, one that is not open yet, and enough to scroll.
	const mod = async (title: string, opens: number | null = null, due: number | null = null) =>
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
			`module ${title}`,
		).module.id as ModuleId;
	const m1 = await mod(
		"Bab 3: Gelombang Elektromagnetik, Spektrum, Polarisasi, Interferensi Celah Ganda Young, dan Penerapannya dalam Teknologi Komunikasi Modern",
		-30,
		-2,
	);
	await mod("Bab 4", null, null);
	await mod("Bab 5: Listrik Statis dan Hukum Coulomb", 400, 430);
	for (let i = 6; i <= 15; i++) await mod(`Bab ${i}: Materi pengayaan nomor ${i}`, -10, 20);

	const step = async (moduleId: ModuleId, kind: string, title: string, content: unknown) =>
		ok(
			await createStep(guru, moduleId, StepInput.assert({ kind, title, content })),
			`step ${title}`,
		).step.id as StepId;

	const longTitle =
		"Membaca: Spektrum gelombang elektromagnetik dari gelombang radio sampai sinar gamma beserta contoh penerapannya dalam kehidupan sehari-hari dan teknologi komunikasi modern";
	await step(m1, "reading", longTitle, { body: LONG_READING });
	await step(m1, "embed", "Video", {
		url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		instructions: `Tonton sampai habis. Catatan: ${LONG_URL}`,
	});
	const quiz = await step(
		m1,
		"quiz",
		"Kuis: Spektrum dan sifat-sifat gelombang elektromagnetik (pilihan ganda, isian, dan hitungan)",
		{
			maxAttempts: 10,
			passScore: 100,
		},
	);
	const q = (input: unknown) => createQuestion(guru, quiz, QuestionInput.assert(input));
	const single = ok(
		await q({
			kind: "single_choice",
			prompt: `Sebuah pemancar radio FM memancarkan gelombang pada frekuensi 102,4 MHz. Jika cepat rambat gelombang elektromagnetik di udara dianggap sama dengan di ruang hampa, yaitu 3 × 10⁸ m/s, berapakah panjang gelombang yang dipancarkan? Lihat juga ${LONG_URL}`,
			choices: [
				{ id: "a", text: "2,93 m" },
				{ id: "b", text: "29,3 m" },
				{ id: "c", text: "0,293 m" },
				{
					id: "d",
					text: "Panjang gelombangnya tidak dapat ditentukan karena informasi tentang amplitudo gelombang dan daya pemancar tidak diberikan dalam soal, sehingga perlu data tambahan dari stasiun radio tersebut",
				},
				{ id: "e", text: "λ" },
			],
			correct: "a",
			feedback: "Gunakan λ = c / f.",
			solution: "λ = 3 × 10⁸ / 102,4 × 10⁶ = 2,93 m.",
		}),
		"single",
	).question.id;
	await q({
		kind: "multiple_choice",
		prompt: "Pilih semua yang termasuk gelombang elektromagnetik.",
		choices: [
			"Cahaya tampak",
			"Bunyi",
			"Sinar-X",
			"Gelombang air laut",
			"Gelombang mikro",
			"Sinar gamma",
			"Gelombang seismik",
			"Sinar ultraviolet",
			"Gelombang tali",
			"Inframerah",
		].map((text, i) => ({ id: String.fromCharCode(97 + i), text })),
		correct: ["a", "c", "e", "f", "h", "j"],
	});
	await q({
		kind: "number",
		prompt: "Berapa frekuensi (Hz) gelombang dengan λ = 0,5 m?",
		correct: { value: 600000000, tolerance: 1000 },
	});
	await q({
		kind: "short_text",
		prompt:
			"Sebutkan nama ilmuwan yang pertama kali membuktikan keberadaan gelombang elektromagnetik.",
		correct: "Heinrich Rudolf Hertz",
	});

	const assignment = await step(
		m1,
		"assignment",
		"Tugas: Laporan praktikum interferensi celah ganda Young dengan laser pointer",
		{
			prompt: "Tulis laporan praktikum lengkap dan unggah foto hasil pengamatan.",
			accepts: { text: true, files: true },
			rubric: [
				{
					id: "c1",
					title:
						"Kelengkapan data pengamatan, termasuk tabel jarak pita terang, jarak celah ke layar, dan lebar celah",
					maxPoints: 40,
				},
				{ id: "c2", title: "Analisis", maxPoints: 30 },
				{
					id: "c3",
					title: "Kesimpulan yang menjawab tujuan praktikum dan membandingkan hasil dengan teori",
					description: "Bandingkan panjang gelombang laser yang dihitung dengan nilai di kemasan.",
					maxPoints: 30,
				},
			],
		},
	);
	const reflection = await step(m1, "reflection", "Refleksi", {
		prompt: "Apa yang paling sulit minggu ini?",
	});
	const discussion = await step(
		m1,
		"discussion",
		"Diskusi: Mengapa langit berwarna biru tetapi matahari terbenam berwarna jingga kemerahan?",
		{
			prompt: "Jelaskan dengan konsep hamburan Rayleigh. Balas minimal satu teman.",
			requiredPosts: 1,
			requiredReplies: 1,
		},
	);
	for (let i = 1; i <= 20; i++) {
		await step(m1, "reading", `Bacaan tambahan ${i}`, { body: "Singkat." });
	}

	// Quiz attempts: the long-named student runs out, others pass or try once.
	const wrong = { [single]: "b" };
	for (let i = 0; i < 10; i++) await submitAttempt(ids[0], quiz, wrong);
	await submitAttempt(ids[1], quiz, wrong);
	await db
		.update(classMember)
		.set({ aiConsentAt: new Date() })
		.where(eq(classMember.userId, ids[0]));

	// Tutor chat, long both ways, for the student sheet and the teacher tab.
	const [thread] = await db
		.insert(tutorThread)
		.values({ classId, studentId: ids[0], questionId: single })
		.returning();
	const long = `Saya masih bingung kenapa jawabannya bukan 29,3 m padahal saya sudah membagi 3 × 10⁸ dengan 102,4. ${LONG_URL}`;
	for (let i = 0; i < 8; i++) {
		await db.insert(tutorMessage).values([
			{ threadId: thread.id, role: "student", text: i === 0 ? long : "ok" },
			{
				threadId: thread.id,
				role: "tutor",
				text: "Coba periksa satuan frekuensinya. MHz itu berapa Hz?",
				inputTokens: 1234,
				outputTokens: 56,
			},
		]);
	}

	// Submissions in every state, with awkward file names.
	const states = ["graded", "returned", "submitted", "submitted", "draft", "graded"] as const;
	for (const [i, state] of states.entries()) {
		const who = ids[i];
		ok(
			await saveDraft(
				who,
				assignment,
				DraftInput.assert({ text: i === 0 ? LONG_READING : `Laporan ${i}. ${LONG_URL}` }),
			),
			"draft",
		);
		if (i === 0) {
			ok(
				await uploadFile(
					who,
					assignment,
					file("IMG_20261209_183022_HDR_portrait_edited_edited_final_revisi_3.PNG"),
				),
				"upload",
			);
			ok(
				await uploadFile(
					who,
					assignment,
					file(
						"Laporan Praktikum Interferensi Celah Ganda Young — FINAL (revisi 3) [sudah dicek].png",
					),
				),
				"upload",
			);
			ok(await uploadFile(who, assignment, file("a.png")), "upload");
		}
		if (state === "draft") continue;
		ok(await submit(who, assignment), "submit");
	}
	const subs = await listSubmissions(guru, assignment);
	if (!subs.ok) throw new Error("list");
	const byStudent = new Map(
		subs.students.flatMap((s) => (s.submission ? [[s.userId, s.submission.id]] : [])),
	);
	const sub = (i: number) => {
		const id = byStudent.get(ids[i]);
		if (!id) throw new Error(`no submission for student ${i}`);
		return id;
	};
	ok(
		await grade(
			guru,
			sub(0),
			GradeInput.assert({
				points: { c1: 40, c2: 0, c3: 17 },
				comment: `Bagus. ${"Perbaiki bagian analisis dan tambahkan grafik. ".repeat(30)}`,
			}),
		),
		"grade",
	);
	ok(
		await returnSubmission(
			guru,
			sub(1),
			ReturnInput.assert({ comment: `Lengkapi tabel. ${LONG_URL}` }),
		),
		"return",
	);
	ok(await grade(guru, sub(5), GradeInput.assert({ points: { c1: 1, c2: 1, c3: 1 } })), "grade");
	ok(await saveDraft(ids[0], reflection, DraftInput.assert({ text: "Semua." })), "reflection");
	ok(await submit(ids[0], reflection), "reflection submit");

	// Discussion: a long post with an unbreakable URL, a one-word post, and a long reply chain.
	const first = ok(
		await createPost(
			ids[0],
			discussion,
			PostInput.assert({
				body: `Menurut saya karena hamburan Rayleigh. ${LONG_URL} ${"Cahaya biru dihamburkan lebih kuat. ".repeat(25)}`,
			}),
		),
		"post",
	).postId;
	await createPost(ids[1], discussion, PostInput.assert({ body: "Setuju." }));
	// Students post before they may reply, so each replier posts first.
	for (let i = 2; i < 14; i++) {
		ok(await createPost(ids[i], discussion, PostInput.assert({ body: `Pendapat ${i}.` })), "post");
		ok(
			await reply(
				ids[i],
				first,
				PostInput.assert({
					body:
						i % 2
							? "Ya."
							: `Tambahan dari saya: panjang gelombang biru sekitar 450 nm. ${"Lebih pendek dari merah. ".repeat(6)}`,
				}),
			),
			"reply",
		);
	}

	process.stdout.write(
		`Seeded. Teacher: kusumawardhani.prawiro / ${PASSWORD}. Long student: muhammadrizkyanandapratama_12. New user: baru.daftar.\n`,
	);
	await db.$client.end();
}

await main();

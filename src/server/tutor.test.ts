// Owns: tests for who may chat with the AI tutor, what the model input holds and never holds, the daily reply cap, and the stored threads, against the test database with a fake model. Not here: the prompt text (src/server/tutor-prompt.ts) or the real API call (src/server/tutor-model.ts).

import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { classMember } from "#/db/class-schema";
import { db } from "#/db/client";
import type { ClassId, QuestionId, StepId, UserId } from "#/db/ids";
import { tutorMessage, tutorThread } from "#/db/tutor-schema";
import { acceptInvite, removeMember } from "#/server/classes";
import { ModuleInput, StepInput, createModule, createStep } from "#/server/modules";
import { QuestionInput, createQuestion, submitAttempt } from "#/server/quizzes";
import {
	type TutorInput,
	type TutorModel,
	TUTOR_DAILY_REPLY_CAP,
	TUTOR_HISTORY_TURNS,
	buildTutorInput,
	classTutorThreads,
	sendTutorMessage,
	setTutorConsent,
	setTutorEnabled,
	tutorChat,
	tutorFallback,
	tutorStatus,
	tutorThreadMessages,
} from "#/server/tutor";
import { inviteOk, makeClass, makeUser } from "#/test/fixtures";

// A name and a username that no prompt or question text would ever contain by accident.
const STUDENT_NAME = "Zahra Putriya Namaunik";
const STUDENT_USERNAME = "namaunikzzz";

const KEY = "medan magnet";
const FEEDBACK = "Umpanbalikunik: periksa satuannya.";
const SOLUTION = "Pembahasanunik: langkah satu, lalu langkah dua.";

const choices = [
	{ id: "a", text: "1 N" },
	{ id: "b", text: "2 N" },
];

const pilihan = () =>
	QuestionInput.assert({
		kind: "single_choice",
		prompt: "Berapa gayanya?",
		choices,
		correct: "b",
		feedback: FEEDBACK,
		solution: SOLUTION,
	});

const teks = () =>
	QuestionInput.assert({
		kind: "short_text",
		prompt: "Apa penyebabnya?",
		correct: KEY,
		feedback: FEEDBACK,
		solution: SOLUTION,
	});

const brokenModel: TutorModel = async () => {
	throw new Error("network down");
};

function fakeModel(text = "Mari kita periksa satu langkah dulu.") {
	const calls: TutorInput[] = [];
	const model: TutorModel = async (input) => {
		calls.push(input);
		return { text, inputTokens: 1234, outputTokens: 56 };
	};
	return { model, calls };
}

async function quizWithQuestions(teacher: UserId, classId: ClassId, maxAttempts = 3) {
	const mod = await createModule(teacher, classId, ModuleInput.assert({ title: "Bab 1" }));
	if (!mod.ok) throw new Error(`createModule failed: ${mod.reason}`);
	const created = await createStep(
		teacher,
		mod.module.id,
		StepInput.assert({ kind: "quiz", title: "Kuis 1", content: { maxAttempts } }),
	);
	if (!created.ok) throw new Error(`createStep failed: ${created.reason}`);
	// One after the other: a question takes its position from how many the step already has.
	const first = await createQuestion(teacher, created.step.id, pilihan());
	const second = await createQuestion(teacher, created.step.id, teks());
	if (!first.ok || !second.ok) throw new Error("createQuestion failed");
	return {
		stepId: created.step.id,
		pilihanId: first.question.id,
		teksId: second.question.id,
	};
}

// Both questions answered wrong, so the tutor is open on each of them.
async function answerWrong(student: UserId, stepId: StepId, ids: QuestionId[]) {
	const result = await submitAttempt(
		student,
		stepId,
		Object.fromEntries(ids.map((id) => [id, "a"])),
	);
	if (!result.ok) throw new Error(`submitAttempt failed: ${result.reason}`);
}

// A class with the tutor on, a student who consented, and a quiz they got wrong.
async function tutorReady(maxAttempts = 3) {
	const guru = await makeUser("guru", "Pak Guru");
	const siswa = await makeUser(STUDENT_USERNAME, STUDENT_NAME);
	const lain = await makeUser("siswalain", "Siswa Lain");
	const orang = await makeUser("orang", "Orang Luar");
	const classId = await makeClass(guru, "Fisika X-1");
	await acceptInvite(siswa, await inviteOk(guru, classId, STUDENT_USERNAME));
	await acceptInvite(lain, await inviteOk(guru, classId, "siswalain"));
	const quiz = await quizWithQuestions(guru, classId, maxAttempts);
	await answerWrong(siswa, quiz.stepId, [quiz.pilihanId, quiz.teksId]);
	await setTutorEnabled(guru, classId, true);
	await setTutorConsent(siswa, classId, true);
	return { guru, siswa, lain, orang, classId, ...quiz };
}

async function sendOk(
	student: UserId,
	questionId: QuestionId,
	model: TutorModel,
	text = "Bingung",
) {
	const result = await sendTutorMessage(student, questionId, text, model);
	if (!result.ok) throw new Error(`sendTutorMessage failed: ${result.reason}`);
	return result;
}

// Tutor replies already used today, written straight into the table so a test needn't call the model.
async function seedReplies(
	classId: ClassId,
	studentId: UserId,
	questionId: QuestionId,
	count: number,
	at: Date,
) {
	const [thread] = await db
		.insert(tutorThread)
		.values({ classId, studentId, questionId })
		.onConflictDoNothing()
		.returning({ id: tutorThread.id });
	if (!thread) throw new Error("Seeding a thread returned no row");
	await db.insert(tutorMessage).values(
		Array.from({ length: count }, () => ({
			threadId: thread.id,
			role: "tutor" as const,
			text: "Sudah dijawab.",
			inputTokens: 10,
			outputTokens: 5,
			createdAt: at,
		})),
	);
}

describe("who may chat with the tutor", () => {
	it("refuses until the teacher turns the tutor on", async () => {
		const { guru, siswa, classId, pilihanId } = await tutorReady();
		await setTutorEnabled(guru, classId, false);
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ ok: false, reason: "tutor_off" });
	});

	it("refuses until the student consents, and again after they withdraw", async () => {
		const { siswa, classId, pilihanId } = await tutorReady();
		await setTutorConsent(siswa, classId, false);
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ ok: false, reason: "no_consent" });
		await setTutorConsent(siswa, classId, true);
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ ok: true });
	});

	it("tells someone outside the class nothing", async () => {
		const { orang, pilihanId } = await tutorReady();
		expect(await tutorChat(orang, pilihanId)).toMatchObject({ ok: false, reason: "not_found" });
	});

	it("is for students, not teachers", async () => {
		const { guru, pilihanId } = await tutorReady();
		expect(await tutorChat(guru, pilihanId)).toMatchObject({ ok: false, reason: "forbidden" });
	});

	it("refuses a question the student never got wrong", async () => {
		const { siswa, lain, stepId, pilihanId, teksId, classId } = await tutorReady();
		await setTutorConsent(lain, classId, true);
		// A student with no attempt at all.
		expect(await tutorChat(lain, pilihanId)).toMatchObject({ ok: false, reason: "not_wrong" });
		// A second attempt that got the choice question right closes the tutor on it, but not on the
		// short-text question, which is still wrong.
		const retry = await submitAttempt(siswa, stepId, { [pilihanId]: "b", [teksId]: "salah" });
		expect(retry.ok).toBe(true);
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ ok: false, reason: "not_wrong" });
		expect(await tutorChat(siswa, teksId)).toMatchObject({ ok: true });
	});

	it("reports itself unavailable when there is no API key, but only to a student who may chat", async () => {
		const { siswa, orang, pilihanId } = await tutorReady();
		expect(await sendTutorMessage(siswa, pilihanId, "Bingung", null)).toMatchObject({
			ok: false,
			reason: "tutor_unavailable",
		});
		// An outsider learns nothing about the model, only that there is nothing here.
		expect(await sendTutorMessage(orang, pilihanId, "Bingung", null)).toMatchObject({
			ok: false,
			reason: "not_found",
		});
	});
});

describe("what the model is told", () => {
	it("never carries the student's name or username", async () => {
		const { siswa, pilihanId } = await tutorReady();
		const { model, calls } = fakeModel();
		await sendOk(siswa, pilihanId, model, "Kenapa jawabanku salah?");
		const sent = JSON.stringify(calls);
		expect(sent).not.toContain(STUDENT_NAME);
		expect(sent).not.toContain(STUDENT_USERNAME);
		expect(sent).not.toContain("Namaunik");
		expect(sent).not.toContain(siswa);
	});

	it("holds the question, the choices, the student's answer, attempts left, and the subject", async () => {
		const { siswa, pilihanId } = await tutorReady();
		const { model, calls } = fakeModel();
		await sendOk(siswa, pilihanId, model);
		const [input] = calls;
		if (!input) throw new Error("The model was not called");
		expect(input.data).toContain("Berapa gayanya?");
		expect(input.data).toContain("b. 2 N");
		expect(input.data).toContain("Jawaban terakhir siswa: a. 1 N");
		expect(input.data).toContain("Sisa percobaan: 2");
		expect(input.data).toContain("Mata pelajaran: Fisika");
		expect(input.history).toEqual([{ role: "student", text: "Bingung" }]);
	});

	it("writes a question the student left blank as unanswered", async () => {
		const { siswa, stepId, pilihanId, teksId } = await tutorReady();
		// A second attempt that answers nothing: every question counts as wrong.
		const blank = await submitAttempt(siswa, stepId, {});
		expect(blank.ok).toBe(true);
		const { model, calls } = fakeModel();
		await sendOk(siswa, teksId, model);
		expect(calls[0]?.data).toContain("Jawaban terakhir siswa: (tidak dijawab)");
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ ok: true });
	});

	it("keeps the key, the feedback, and the solution out while attempts remain", async () => {
		const { siswa, teksId } = await tutorReady();
		const { model, calls } = fakeModel();
		await sendOk(siswa, teksId, model);
		const sent = JSON.stringify(calls);
		expect(sent).not.toContain(KEY);
		expect(sent).not.toContain(FEEDBACK);
		expect(sent).not.toContain(SOLUTION);
	});

	it("sends the key, the feedback, and the solution once the attempts run out", async () => {
		const { siswa, teksId } = await tutorReady(1);
		const { model, calls } = fakeModel();
		await sendOk(siswa, teksId, model);
		const [input] = calls;
		if (!input) throw new Error("The model was not called");
		expect(input.data).toContain("Sisa percobaan: 0");
		expect(input.data).toContain(KEY);
		expect(input.data).toContain(FEEDBACK);
		expect(input.data).toContain(SOLUTION);
	});

	it("sends the chat so far, in the order it happened", async () => {
		const { siswa, pilihanId } = await tutorReady();
		const { model, calls } = fakeModel("Satu langkah dulu.");
		await sendOk(siswa, pilihanId, model, "Pertanyaan pertama");
		await sendOk(siswa, pilihanId, model, "Pertanyaan kedua");
		expect(calls[1]?.history).toEqual([
			{ role: "student", text: "Pertanyaan pertama" },
			{ role: "tutor", text: "Satu langkah dulu." },
			{ role: "student", text: "Pertanyaan kedua" },
		]);
	});

	it("sends only the latest turns of a long chat, starting with the student", () => {
		const turns = Array.from({ length: 41 }, (_, i) => ({
			role: i % 2 === 0 ? ("student" as const) : ("tutor" as const),
			text: `giliran ${i}`,
		}));
		const { history } = buildTutorInput(
			{
				kind: "short_text",
				choices: null,
				answer: "x",
				attemptsLeft: 1,
				subject: "Fisika",
				prompt: "Soal",
				reveal: null,
			},
			turns,
		);
		expect(history.length).toBeLessThanOrEqual(TUTOR_HISTORY_TURNS);
		expect(history[0]?.role).toBe("student");
		expect(history.at(-1)?.text).toBe("giliran 40");
	});
});

describe("storing a chat", () => {
	it("stores both turns with the token counts the model reported", async () => {
		const { siswa, pilihanId } = await tutorReady();
		const { model } = fakeModel("Coba periksa tandanya.");
		const sent = await sendOk(siswa, pilihanId, model, "Aku bingung");
		const chat = await tutorChat(siswa, pilihanId);
		if (!chat.ok) throw new Error(`tutorChat failed: ${chat.reason}`);
		expect(chat.threadId).toBe(sent.threadId);
		expect(chat.messages.map((m) => [m.role, m.text])).toEqual([
			["student", "Aku bingung"],
			["tutor", "Coba periksa tandanya."],
		]);
		const rows = await db
			.select({
				role: tutorMessage.role,
				inputTokens: tutorMessage.inputTokens,
				outputTokens: tutorMessage.outputTokens,
			})
			.from(tutorMessage)
			.where(eq(tutorMessage.threadId, sent.threadId));
		expect(rows).toEqual(
			expect.arrayContaining([
				{ role: "student", inputTokens: 0, outputTokens: 0 },
				{ role: "tutor", inputTokens: 1234, outputTokens: 56 },
			]),
		);
	});

	it("keeps one thread per student per question, and none until the first message", async () => {
		const { siswa, pilihanId, teksId } = await tutorReady();
		const { model } = fakeModel();
		const empty = await tutorChat(siswa, pilihanId);
		expect(empty).toMatchObject({ ok: true, threadId: null, messages: [] });
		const first = await sendOk(siswa, pilihanId, model);
		const second = await sendOk(siswa, pilihanId, model);
		expect(second.threadId).toBe(first.threadId);
		const other = await sendOk(siswa, teksId, model);
		expect(other.threadId).not.toBe(first.threadId);
		const threads = await db
			.select({ id: tutorThread.id })
			.from(tutorThread)
			.where(eq(tutorThread.studentId, siswa));
		expect(threads).toHaveLength(2);
	});

	it("stores nothing when the model call fails", async () => {
		const { siswa, pilihanId } = await tutorReady();
		await expect(sendTutorMessage(siswa, pilihanId, "Bingung", brokenModel)).rejects.toThrow(
			"network down",
		);
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ threadId: null, messages: [] });
	});
});

describe("the daily reply cap", () => {
	// 00.30 WIB on 11 December. UTC still says 10 December, so a cap counted from UTC midnight
	// would clear every reply sent during the school day before.
	const now = new Date("2026-12-11T00:30:00+07:00");
	const earlierToday = new Date("2026-12-11T00:10:00+07:00");
	const lastNight = new Date("2026-12-10T23:59:00+07:00");

	it("refuses the send that would pass the cap, before any model call", async () => {
		const { siswa, classId, pilihanId, teksId } = await tutorReady();
		// Across two threads: the cap is per student, not per chat.
		await seedReplies(classId, siswa, pilihanId, 15, earlierToday);
		await seedReplies(classId, siswa, teksId, TUTOR_DAILY_REPLY_CAP - 15, earlierToday);
		const { model, calls } = fakeModel();
		expect(await sendTutorMessage(siswa, pilihanId, "Bingung", model, now)).toMatchObject({
			ok: false,
			reason: "daily_cap",
		});
		expect(calls).toHaveLength(0);
	});

	it("buys one model call when sends race at the last reply under the cap", async () => {
		const { siswa, classId, pilihanId } = await tutorReady();
		await seedReplies(classId, siswa, pilihanId, TUTOR_DAILY_REPLY_CAP - 1, earlierToday);
		const { model, calls } = fakeModel();
		// Slow, like the real API, so all three sends are in flight together.
		const slow: TutorModel = async (input) => {
			await new Promise((resolve) => setTimeout(resolve, 100));
			return model(input);
		};
		const sent = await Promise.all(
			[1, 2, 3].map(() => sendTutorMessage(siswa, pilihanId, "Bingung", slow, now)),
		);
		expect(calls).toHaveLength(1);
		expect(sent.filter((r) => r.ok)).toHaveLength(1);
	});

	it("lets the last reply under the cap through, and counts down", async () => {
		const { siswa, classId, pilihanId } = await tutorReady();
		await seedReplies(classId, siswa, pilihanId, TUTOR_DAILY_REPLY_CAP - 1, earlierToday);
		const { model } = fakeModel();
		const sent = await sendTutorMessage(siswa, pilihanId, "Bingung", model, now);
		expect(sent).toMatchObject({ ok: true, repliesLeft: 0 });
	});

	it("starts a new day at midnight in WIB, not in UTC", async () => {
		const { siswa, classId, pilihanId } = await tutorReady();
		await seedReplies(classId, siswa, pilihanId, TUTOR_DAILY_REPLY_CAP, lastNight);
		const { model, calls } = fakeModel();
		expect(await sendTutorMessage(siswa, pilihanId, "Bingung", model, now)).toMatchObject({
			ok: true,
		});
		expect(calls).toHaveLength(1);
	});

	it("counts only this student's replies", async () => {
		const { siswa, lain, classId, pilihanId, teksId } = await tutorReady();
		await seedReplies(classId, lain, pilihanId, TUTOR_DAILY_REPLY_CAP, earlierToday);
		const { model } = fakeModel();
		expect(await sendTutorMessage(siswa, teksId, "Bingung", model, now)).toMatchObject({
			ok: true,
		});
	});
});

describe("reading chats", () => {
	it("lets a teacher list the class's chats and read one", async () => {
		const { guru, siswa, classId, pilihanId } = await tutorReady();
		const { model } = fakeModel("Periksa satuannya.");
		const sent = await sendOk(siswa, pilihanId, model, "Bingung");
		const list = await classTutorThreads(guru, classId);
		if (!list.ok) throw new Error(`classTutorThreads failed: ${list.reason}`);
		expect(list.threads).toHaveLength(1);
		expect(list.threads[0]).toMatchObject({
			threadId: sent.threadId,
			username: STUDENT_USERNAME,
			name: STUDENT_NAME,
			questionId: pilihanId,
			messages: 2,
		});
		const read = await tutorThreadMessages(guru, sent.threadId);
		if (!read.ok) throw new Error(`tutorThreadMessages failed: ${read.reason}`);
		expect(read.messages.map((m) => m.text)).toEqual(["Bingung", "Periksa satuannya."]);
	});

	it("keeps a chat from every student but its own and the teachers", async () => {
		const { siswa, lain, orang, classId, pilihanId } = await tutorReady();
		const { model } = fakeModel();
		const sent = await sendOk(siswa, pilihanId, model);
		expect(await tutorThreadMessages(lain, sent.threadId)).toMatchObject({ reason: "not_found" });
		expect(await tutorThreadMessages(orang, sent.threadId)).toMatchObject({ reason: "not_found" });
		expect(await classTutorThreads(siswa, classId)).toMatchObject({ reason: "forbidden" });
		expect(await classTutorThreads(orang, classId)).toMatchObject({ reason: "not_found" });
		expect(await tutorThreadMessages(siswa, sent.threadId)).toMatchObject({ ok: true });
	});

	it("closes a chat to a student who was removed from the class", async () => {
		const { guru, siswa, classId, pilihanId } = await tutorReady();
		const { model } = fakeModel();
		const sent = await sendOk(siswa, pilihanId, model);
		expect(await removeMember(guru, classId, siswa)).toMatchObject({ ok: true });
		// The thread outlives the membership, so holding its id must not be enough.
		expect(await tutorThreadMessages(siswa, sent.threadId)).toMatchObject({ reason: "not_found" });
		expect(await tutorThreadMessages(guru, sent.threadId)).toMatchObject({ ok: true });
	});

	it("still shows a stored chat after the tutor is turned off", async () => {
		const { guru, siswa, classId, pilihanId } = await tutorReady();
		const { model } = fakeModel();
		const sent = await sendOk(siswa, pilihanId, model);
		await setTutorEnabled(guru, classId, false);
		expect(await tutorThreadMessages(siswa, sent.threadId)).toMatchObject({ ok: true });
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ reason: "tutor_off" });
	});
});

describe("the fallback when the tutor can't answer", () => {
	it("keeps the pembahasan back while attempts remain", async () => {
		const { siswa, pilihanId } = await tutorReady();
		const result = await tutorFallback(siswa, pilihanId, false);
		expect(result).toEqual({ ok: true, attemptsLeft: 2, pembahasan: null });
	});

	it("shows the answer, the solution, and the feedback once the attempts run out", async () => {
		const { siswa, pilihanId } = await tutorReady(1);
		expect(await tutorFallback(siswa, pilihanId, false)).toEqual({
			ok: true,
			attemptsLeft: 0,
			pembahasan: { correct: "b. 2 N", feedback: FEEDBACK, solution: SOLUTION },
		});
	});

	it("needs no consent, since nothing goes to Anthropic", async () => {
		const { siswa, classId, pilihanId } = await tutorReady(1);
		await setTutorConsent(siswa, classId, false);
		expect(await tutorFallback(siswa, pilihanId, false)).toMatchObject({
			ok: true,
			attemptsLeft: 0,
		});
	});

	it("is refused while the tutor works, until two replies in a row fail", async () => {
		const { siswa, pilihanId } = await tutorReady(1);
		const working = fakeModel();
		expect(await tutorFallback(siswa, pilihanId, true)).toMatchObject({
			ok: false,
			reason: "tutor_working",
		});
		await expect(sendTutorMessage(siswa, pilihanId, "Bingung", brokenModel)).rejects.toThrow();
		expect(await tutorFallback(siswa, pilihanId, true)).toMatchObject({ ok: false });
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ ok: true, failing: false });
		await expect(sendTutorMessage(siswa, pilihanId, "Bingung lagi", brokenModel)).rejects.toThrow();
		expect(await tutorChat(siswa, pilihanId)).toMatchObject({ ok: true, failing: true });
		expect(await tutorFallback(siswa, pilihanId, true)).toMatchObject({ ok: true });
		// A reply that lands closes it again.
		await sendOk(siswa, pilihanId, working.model);
		expect(await tutorFallback(siswa, pilihanId, true)).toMatchObject({
			ok: false,
			reason: "tutor_working",
		});
	});

	it("always gives the next steps while attempts remain, since they reveal nothing", async () => {
		const { siswa, pilihanId } = await tutorReady();
		expect(await tutorFallback(siswa, pilihanId, true)).toEqual({
			ok: true,
			attemptsLeft: 2,
			pembahasan: null,
		});
	});

	it("forgets failures after a while", async () => {
		const { siswa, pilihanId } = await tutorReady(1);
		const then = new Date("2026-12-11T03:00:00Z");
		const later = new Date(then.getTime() + 16 * 60_000);
		await expect(sendTutorMessage(siswa, pilihanId, "Satu", brokenModel, then)).rejects.toThrow();
		await expect(sendTutorMessage(siswa, pilihanId, "Dua", brokenModel, then)).rejects.toThrow();
		expect(await tutorFallback(siswa, pilihanId, true, then)).toMatchObject({ ok: true });
		expect(await tutorFallback(siswa, pilihanId, true, later)).toMatchObject({ ok: false });
	});

	it("follows the same access rules as the chat", async () => {
		const { guru, siswa, orang, lain, classId, pilihanId } = await tutorReady(1);
		expect(await tutorFallback(orang, pilihanId, false)).toMatchObject({
			ok: false,
			reason: "not_found",
		});
		expect(await tutorFallback(guru, pilihanId, false)).toMatchObject({
			ok: false,
			reason: "forbidden",
		});
		expect(await tutorFallback(lain, pilihanId, false)).toMatchObject({
			ok: false,
			reason: "not_wrong",
		});
		await setTutorEnabled(guru, classId, false);
		expect(await tutorFallback(siswa, pilihanId, false)).toMatchObject({
			ok: false,
			reason: "tutor_off",
		});
	});
});

describe("the class switch and consent", () => {
	it("reads both for the acting user, and nothing for an outsider", async () => {
		const { guru, siswa, orang, classId } = await tutorReady();
		expect(await tutorStatus(siswa, classId, true)).toMatchObject({
			ok: true,
			role: "student",
			enabled: true,
			modelAvailable: true,
			dailyCap: TUTOR_DAILY_REPLY_CAP,
			repliesLeft: TUTOR_DAILY_REPLY_CAP,
		});
		const student = await tutorStatus(siswa, classId, true);
		expect(student.ok && student.consentAt).toBeInstanceOf(Date);
		expect(await tutorStatus(guru, classId, false)).toMatchObject({
			ok: true,
			role: "teacher",
			consentAt: null,
			modelAvailable: false,
			repliesLeft: null,
		});
		expect(await tutorStatus(orang, classId, true)).toMatchObject({ reason: "not_found" });
	});

	it("lets only a teacher flip the switch and only a student consent", async () => {
		const { guru, siswa, orang, classId } = await tutorReady();
		expect(await setTutorEnabled(siswa, classId, false)).toMatchObject({ reason: "forbidden" });
		expect(await setTutorEnabled(orang, classId, false)).toMatchObject({ reason: "not_found" });
		expect(await setTutorConsent(guru, classId, true)).toMatchObject({ reason: "forbidden" });
		expect(await setTutorConsent(orang, classId, true)).toMatchObject({ reason: "not_found" });
	});

	it("withdrawing consent clears the timestamp", async () => {
		const { siswa, classId } = await tutorReady();
		expect(await setTutorConsent(siswa, classId, false)).toMatchObject({ ok: true });
		const [member] = await db
			.select()
			.from(classMember)
			.where(and(eq(classMember.classId, classId), eq(classMember.userId, siswa)));
		expect(member?.aiConsentAt).toBeNull();
	});
});

// Owns: who may chat with the AI tutor, what the model is told about a question, the daily reply cap, the stored threads and messages, the class tutor switch and student consent, and the pembahasan shown when the tutor can't answer, with the failed model calls that open it. The second app module that reads question_key, and it reads it only when the student has no attempts left. Not here: the system prompt (src/server/tutor-prompt.ts), the API call (src/server/tutor-model.ts), or session wiring (src/server/tutor-fns.ts).

import { type } from "arktype";
import { and, asc, count, desc, eq, gte, max, sql } from "drizzle-orm";
import { user } from "#/db/auth-schema.gen";
import { byName } from "#/db/name-order";
import { classMember, classTable } from "#/db/class-schema";
import { db } from "#/db/client";
import type { ClassId, QuestionId, TutorThreadId, UserId } from "#/db/ids";
import { questionKey } from "#/db/question-key-schema";
import { type QuestionKind, question, quizAttempt } from "#/db/quiz-schema";
import { type TutorRole, tutorMessage, tutorThread } from "#/db/tutor-schema";
import { formatDecimal } from "#/lib/decimal";
import { startOfWibDay } from "#/lib/wib";
import { type Conn, NOT_FOUND, OK, type Tx, fail, roleIn } from "#/server/class-access";
import { contentOf, stepFor } from "#/server/modules";
import { type Choice, QUESTION_KINDS, StoredAnswers, parseChoices } from "#/server/question-kinds";
import { quizProgress } from "#/server/step-kinds";
import { DATA_LABELS, TUTOR_SYSTEM_PROMPT } from "#/server/tutor-prompt";

// Replies per student per WIB day, across every thread. A guard on Afief's Anthropic bill, not a
// teaching rule, so it is one number for the whole app rather than a class setting.
export const TUTOR_DAILY_REPLY_CAP = 30;

export const TutorMessageInput = type("string")
	.pipe((text) => text.trim())
	.to("1 <= string <= 2000");
export type TutorMessageInput = typeof TutorMessageInput.infer;

export type TutorTurn = { role: TutorRole; text: string };

// Everything sent to the model: the system prompt, one data block, and the chat so far.
export type TutorInput = { system: string; data: string; history: TutorTurn[] };
export type TutorReply = { text: string; inputTokens: number; outputTokens: number };
// The one seam the real API sits behind, so tests inject a fake and never reach the network.
export type TutorModel = (input: TutorInput) => Promise<TutorReply>;

// What the model may know about the question. No user row ever reaches here: no name, no username,
// no id. The reveal is read from question_key, and only the student's own work describes them.
type TutorFacts = {
	subject: string;
	prompt: string;
	choices: readonly Choice[] | null;
	kind: QuestionKind;
	// The student's answer in their latest attempt. Undefined when they left it blank.
	answer: StoredAnswer | undefined;
	attemptsLeft: number;
	// Correct answer, feedback, and solution. Left out of the data block while attempts remain.
	reveal: { correct: unknown; feedback: string; solution: string } | null;
};

type StoredAnswer = (typeof StoredAnswers.infer)[string];

const choiceText = (choices: readonly Choice[] | null, id: string) => {
	const found = choices?.find((choice) => choice.id === id);
	return found ? `${found.id}. ${found.text}` : id;
};

// An answer or a key as a line of text. Choice ids are spelled out with their text, so the model
// never has to guess what "b" meant.
function describeAnswer(
	kind: QuestionKind,
	choices: readonly Choice[] | null,
	value: StoredAnswer | undefined,
): string {
	if (value === undefined) return DATA_LABELS.unanswered;
	if (typeof value === "number") return String(value);
	if (typeof value === "string")
		return kind === "single_choice" ? choiceText(choices, value) : value;
	return value.map((id) => choiceText(choices, id)).join(", ");
}

// The model gets dot decimals, as the tested a6 prompt did. Students read commas ("3,6").
function describeKey(
	kind: QuestionKind,
	choices: readonly Choice[] | null,
	stored: unknown,
	number: (value: number) => string = String,
): string {
	const key = QUESTION_KINDS[kind].readKey(stored);
	if (typeof key === "object" && !Array.isArray(key)) {
		return key.tolerance === 0
			? number(key.value)
			: `${number(key.value)} ± ${number(key.tolerance)}`;
	}
	return describeAnswer(kind, choices, key);
}

// Only the latest turns go to the model, so a long chat doesn't multiply the cost of every reply.
// The tutor guides one step at a time, so older turns matter little. The window starts on a
// student turn, because the API wants the first message to come from the user.
export const TUTOR_HISTORY_TURNS = 12;

function recentTurns(history: readonly TutorTurn[]) {
	const recent = history.slice(-TUTOR_HISTORY_TURNS);
	return recent[0]?.role === "tutor" ? recent.slice(1) : recent;
}

// The one data block, built fresh for every send. The reveal is dropped whenever attempts remain,
// whatever the caller passed, so an eligibility bug can't leak a key through here.
export function buildTutorInput(facts: TutorFacts, history: readonly TutorTurn[]): TutorInput {
	const lines = [
		DATA_LABELS.heading,
		`${DATA_LABELS.subject}: ${facts.subject}`,
		`${DATA_LABELS.attemptsLeft}: ${facts.attemptsLeft}`,
		"",
		`${DATA_LABELS.prompt}:`,
		facts.prompt,
	];
	if (facts.choices) {
		lines.push("", `${DATA_LABELS.choices}:`);
		for (const choice of facts.choices) lines.push(`${choice.id}. ${choice.text}`);
	}
	lines.push(
		"",
		`${DATA_LABELS.answer}: ${describeAnswer(facts.kind, facts.choices, facts.answer)}`,
	);
	const reveal = facts.attemptsLeft === 0 ? facts.reveal : null;
	if (reveal) {
		lines.push(
			"",
			`${DATA_LABELS.correct}: ${describeKey(facts.kind, facts.choices, reveal.correct)}`,
			`${DATA_LABELS.feedback}: ${reveal.feedback}`,
			"",
			`${DATA_LABELS.solution}:`,
			reveal.solution,
		);
	}
	return { system: TUTOR_SYSTEM_PROMPT, data: lines.join("\n"), history: recentTurns(history) };
}

// Whether each question was right, as graded at submit time. Attempts from before that column hold {}.
const StoredResults = type("Record<string, boolean>");

// Stored choices were checked on the way in, so a bad one is a bug, not bad input.
function choicesOf(row: Pick<typeof question.$inferSelect, "id" | "choices">) {
	if (row.choices === null) return null;
	const choices = parseChoices(row.choices);
	if (choices instanceof type.errors) {
		throw new Error(`Question ${row.id} has invalid choices: ${choices.summary}`);
	}
	return choices;
}

// The student's own view of one tutor question: may they chat about it, and what the model is told.
// Rebuilt on every call, because a later attempt can make the question right or close the quiz.
// The fallback skips consent: it sends nothing to Anthropic.
async function tutorQuestionFor(
	conn: Conn,
	actor: UserId,
	questionId: QuestionId,
	{ needsConsent = true } = {},
) {
	const [found] = await conn
		.select({ stepId: question.stepId, row: question })
		.from(question)
		.where(eq(question.id, questionId));
	if (!found) return NOT_FOUND;
	const access = await stepFor(conn, actor, found.stepId);
	if (!access) return NOT_FOUND;
	const parsed = contentOf(access.step);
	if (parsed.kind !== "quiz") return NOT_FOUND;
	if (access.role !== "student") return fail("forbidden");

	const [settings] = await conn
		.select({ subject: classTable.subject, enabled: classTable.aiTutorEnabled })
		.from(classTable)
		.where(eq(classTable.id, access.classId));
	if (!settings) return NOT_FOUND;
	if (!settings.enabled) return fail("tutor_off");
	const [member] = await conn
		.select({ consentAt: classMember.aiConsentAt })
		.from(classMember)
		.where(and(eq(classMember.classId, access.classId), eq(classMember.userId, actor)));
	if (needsConsent && !member?.consentAt) return fail("no_consent");

	const attempts = await conn
		.select({
			score: quizAttempt.score,
			answers: quizAttempt.answers,
			results: quizAttempt.results,
		})
		.from(quizAttempt)
		.where(and(eq(quizAttempt.stepId, found.stepId), eq(quizAttempt.studentId, actor)))
		.orderBy(asc(quizAttempt.attemptNumber));
	const latest = attempts.at(-1);
	if (!latest) return fail("not_wrong");
	// Missing means the attempt was graded before results were stored: unknown, so not "wrong".
	const results = StoredResults.assert(latest.results);
	if (!Object.hasOwn(results, questionId) || results[questionId]) return fail("not_wrong");

	const { attemptsLeft } = quizProgress(
		parsed.content,
		attempts.map((attempt) => attempt.score),
	);
	const choices = choicesOf(found.row);
	return {
		ok: true,
		classId: access.classId,
		facts: {
			subject: settings.subject,
			prompt: found.row.prompt,
			kind: found.row.kind,
			choices,
			answer: StoredAnswers.assert(latest.answers)[questionId],
			attemptsLeft,
			// Only now, with no attempts left, is the key read. A later attempt is only possible if
			// the teacher raises maxAttempts, and they should expect this student to have seen the
			// solution (docs/data-model.md).
			reveal: attemptsLeft === 0 ? await revealOf(conn, questionId) : null,
		},
	} as const;
}

async function revealOf(conn: Conn, questionId: QuestionId) {
	const [key] = await conn
		.select({
			correct: questionKey.correct,
			feedback: questionKey.feedback,
			solution: questionKey.solution,
		})
		.from(questionKey)
		.where(eq(questionKey.questionId, questionId));
	return key ?? null;
}

const turnsOf = (conn: Conn, threadId: TutorThreadId) =>
	conn
		.select({
			id: tutorMessage.id,
			role: tutorMessage.role,
			text: tutorMessage.text,
			createdAt: tutorMessage.createdAt,
		})
		.from(tutorMessage)
		.where(eq(tutorMessage.threadId, threadId))
		// One transaction stores a turn pair, so both rows share created_at. The enum puts "student"
		// first, which is the order they happened in.
		.orderBy(asc(tutorMessage.createdAt), asc(tutorMessage.role));

// Tutor replies this student has already used today, counted in WIB.
async function repliesToday(conn: Conn, studentId: UserId, now: Date) {
	const [row] = await conn
		.select({ used: count() })
		.from(tutorMessage)
		.innerJoin(tutorThread, eq(tutorThread.id, tutorMessage.threadId))
		.where(
			and(
				eq(tutorThread.studentId, studentId),
				eq(tutorMessage.role, "tutor"),
				gte(tutorMessage.createdAt, startOfWibDay(now)),
			),
		);
	return row?.used ?? 0;
}

// The student's chat about one question, with what they may still do. An empty chat is not stored
// yet, so threadId is null until their first message goes through.
export async function tutorChat(actor: UserId, questionId: QuestionId, now = new Date()) {
	const access = await tutorQuestionFor(db, actor, questionId);
	if (!access.ok) return access;
	const [thread] = await db
		.select({ id: tutorThread.id })
		.from(tutorThread)
		.where(and(eq(tutorThread.studentId, actor), eq(tutorThread.questionId, questionId)));
	return {
		ok: true,
		threadId: thread?.id ?? null,
		messages: thread ? await turnsOf(db, thread.id) : [],
		attemptsLeft: access.facts.attemptsLeft,
		repliesLeft: Math.max(0, TUTOR_DAILY_REPLY_CAP - (await repliesToday(db, actor, now))),
		// The sheet opens the fallback from this, so a reopened sheet keeps it.
		failing: tutorKeepsFailing(actor, questionId, now),
	} as const;
}

// Model calls that failed in a row, per student and question. A working tutor should walk the
// student through the solution, so the fallback opens only after this many. Kept in memory for the
// same reason as sendsInFlight: one server process. A restart forgets them, which only means
// failing twice more.
const FAILURES_FOR_FALLBACK = 2;
const FAILURE_WINDOW_MS = 15 * 60_000;
const failedSends = new Map<string, { times: number; last: number }>();
const failureKey = (actor: UserId, questionId: QuestionId) => `${actor}:${questionId}`;
const isStale = (failed: { last: number }, now: Date) =>
	now.getTime() - failed.last >= FAILURE_WINDOW_MS;

function recordFailure(key: string, now: Date) {
	for (const [other, failed] of failedSends) if (isStale(failed, now)) failedSends.delete(other);
	const before = failedSends.get(key);
	failedSends.set(key, { times: (before?.times ?? 0) + 1, last: now.getTime() });
}

function tutorKeepsFailing(actor: UserId, questionId: QuestionId, now: Date) {
	const failed = failedSends.get(failureKey(actor, questionId));
	return failed !== undefined && !isStale(failed, now) && failed.times >= FAILURES_FOR_FALLBACK;
}

// What the sheet shows when the tutor can't answer: no API key, or replies that keep failing. With
// attempts left that is only the count, so the student knows to try again. With none left it is the
// official pembahasan, the same reveal the tutor would walk through (docs/data-model.md). While the
// tutor works the pembahasan is refused, so it isn't one click away from a student who should be
// talking it through. The next steps reveal nothing, so they are never refused.
export async function tutorFallback(
	actor: UserId,
	questionId: QuestionId,
	modelAvailable: boolean,
	now = new Date(),
) {
	const access = await tutorQuestionFor(db, actor, questionId, { needsConsent: false });
	if (!access.ok) return access;
	const { kind, choices, attemptsLeft, reveal } = access.facts;
	if (modelAvailable && attemptsLeft === 0 && !tutorKeepsFailing(actor, questionId, now)) {
		return fail("tutor_working");
	}
	return {
		ok: true,
		attemptsLeft,
		pembahasan: reveal
			? {
					correct: describeKey(kind, choices, reveal.correct, formatDecimal),
					feedback: reveal.feedback,
					solution: reveal.solution,
				}
			: null,
	} as const;
}

// Sends from one student run one after another, so five tabs at 29 replies buy one model call, not
// five. Kept in memory because the app runs as a single server process (docs/deploy.md); the
// advisory lock below stays as the backstop if that ever changes.
const sendsInFlight = new Map<UserId, Promise<unknown>>();

function oneSendAtATime<T>(actor: UserId, run: () => Promise<T>): Promise<T> {
	const ahead = sendsInFlight.get(actor) ?? Promise.resolve();
	const mine = ahead.then(run, run);
	sendsInFlight.set(actor, mine);
	const forget = () => {
		if (sendsInFlight.get(actor) === mine) sendsInFlight.delete(actor);
	};
	mine.then(forget, forget);
	return mine;
}

// One student turn and the tutor's reply. Checks access first, so a non-member learns nothing, not
// even whether the tutor is configured. Then the cap, so a refused send never calls the model.
// Nothing is stored unless the model answers: a failed call leaves no half conversation behind.
export function sendTutorMessage(
	actor: UserId,
	questionId: QuestionId,
	text: TutorMessageInput,
	model: TutorModel | null,
	now = new Date(),
) {
	return oneSendAtATime(actor, () => sendNow(actor, questionId, text, model, now));
}

async function sendNow(
	actor: UserId,
	questionId: QuestionId,
	text: TutorMessageInput,
	model: TutorModel | null,
	now = new Date(),
) {
	const access = await tutorQuestionFor(db, actor, questionId);
	if (!access.ok) return access;
	if (!model) return fail("tutor_unavailable");
	if ((await repliesToday(db, actor, now)) >= TUTOR_DAILY_REPLY_CAP) return fail("daily_cap");

	const [existing] = await db
		.select({ id: tutorThread.id })
		.from(tutorThread)
		.where(and(eq(tutorThread.studentId, actor), eq(tutorThread.questionId, questionId)));
	const history = existing ? await turnsOf(db, existing.id) : [];
	const key = failureKey(actor, questionId);
	let reply: TutorReply;
	try {
		reply = await model(
			buildTutorInput(access.facts, [
				...history.map((turn) => ({ role: turn.role, text: turn.text })),
				{ role: "student", text },
			]),
		);
	} catch (error) {
		recordFailure(key, now);
		throw error;
	}
	failedSends.delete(key);

	return db.transaction(async (tx) => {
		// One student at a time, so two sends at 29 replies can't both pass the cap.
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${actor}))`);
		if ((await repliesToday(tx, actor, now)) >= TUTOR_DAILY_REPLY_CAP) return fail("daily_cap");
		const threadId = existing?.id ?? (await openThread(tx, access.classId, actor, questionId));
		await tx.insert(tutorMessage).values([
			{ threadId, role: "student", text },
			{
				threadId,
				role: "tutor",
				text: reply.text,
				inputTokens: reply.inputTokens,
				outputTokens: reply.outputTokens,
			},
		]);
		return {
			ok: true,
			threadId,
			reply: reply.text,
			repliesLeft: Math.max(0, TUTOR_DAILY_REPLY_CAP - (await repliesToday(tx, actor, now))),
		} as const;
	});
}

// Created on the first message, so a student who opens the chat and leaves adds nothing to the
// teacher's list. The unique index makes a repeat harmless.
async function openThread(tx: Tx, classId: ClassId, studentId: UserId, questionId: QuestionId) {
	const [created] = await tx
		.insert(tutorThread)
		.values({ classId, studentId, questionId })
		.onConflictDoNothing()
		.returning({ id: tutorThread.id });
	if (created) return created.id;
	const [found] = await tx
		.select({ id: tutorThread.id })
		.from(tutorThread)
		.where(and(eq(tutorThread.studentId, studentId), eq(tutorThread.questionId, questionId)));
	if (!found) throw new Error("A tutor thread was neither inserted nor found");
	return found.id;
}

// Every tutor chat in the class, for the teacher, by student then by question. Someone who left
// the class drops out, as they do from quizAttempts. Names are shown here and nowhere near the
// model input.
export async function classTutorThreads(actor: UserId, classId: ClassId) {
	const [found] = await db
		.select({ id: classTable.id })
		.from(classTable)
		.where(eq(classTable.id, classId));
	const [member] = await db
		.select({ role: classMember.role })
		.from(classMember)
		.where(and(eq(classMember.classId, classId), eq(classMember.userId, actor)));
	if (!found || !member) return NOT_FOUND;
	if (member.role !== "teacher") return fail("forbidden");
	const threads = await db
		.select({
			threadId: tutorThread.id,
			studentId: tutorThread.studentId,
			username: user.username,
			name: user.name,
			questionId: tutorThread.questionId,
			stepId: question.stepId,
			prompt: question.prompt,
			messages: count(tutorMessage.id),
			lastMessageAt: max(tutorMessage.createdAt),
		})
		.from(tutorThread)
		.innerJoin(user, eq(user.id, tutorThread.studentId))
		.innerJoin(question, eq(question.id, tutorThread.questionId))
		.innerJoin(
			classMember,
			and(
				eq(classMember.userId, tutorThread.studentId),
				eq(classMember.classId, classId),
				eq(classMember.role, "student"),
			),
		)
		.leftJoin(tutorMessage, eq(tutorMessage.threadId, tutorThread.id))
		.where(eq(tutorThread.classId, classId))
		.groupBy(tutorThread.id, user.username, user.name, question.stepId, question.prompt)
		.orderBy(...byName, desc(max(tutorMessage.createdAt)));
	return { ok: true, threads } as const;
}

// One chat's messages: the student who owns it, or any teacher of its class. Anyone else, a student
// asking for someone else's chat, and a student who was removed from the class, all get the same
// not-found as a chat that doesn't exist. Membership is checked first, like every other class read:
// a thread outlives a removed member, so holding an old id must not be enough.
export async function tutorThreadMessages(actor: UserId, threadId: TutorThreadId) {
	const [thread] = await db
		.select({
			classId: tutorThread.classId,
			studentId: tutorThread.studentId,
			questionId: tutorThread.questionId,
		})
		.from(tutorThread)
		.where(eq(tutorThread.id, threadId));
	if (!thread) return NOT_FOUND;
	const role = await roleIn(db, thread.classId, actor);
	if (!role) return NOT_FOUND;
	if (role !== "teacher" && thread.studentId !== actor) return NOT_FOUND;
	return {
		ok: true,
		questionId: thread.questionId,
		studentId: thread.studentId,
		messages: await turnsOf(db, threadId),
	} as const;
}

// Whether the tutor is on for this class and whether the acting user has agreed, for the screens
// that offer the switch and the consent box. Non-members get not-found.
export async function tutorStatus(
	actor: UserId,
	classId: ClassId,
	modelAvailable: boolean,
	now = new Date(),
) {
	const [row] = await db
		.select({
			enabled: classTable.aiTutorEnabled,
			role: classMember.role,
			consentAt: classMember.aiConsentAt,
		})
		.from(classMember)
		.innerJoin(classTable, eq(classTable.id, classMember.classId))
		.where(and(eq(classMember.classId, classId), eq(classMember.userId, actor)));
	if (!row) return NOT_FOUND;
	return {
		ok: true,
		role: row.role,
		enabled: row.enabled,
		consentAt: row.consentAt,
		modelAvailable,
		dailyCap: TUTOR_DAILY_REPLY_CAP,
		repliesLeft:
			row.role === "student"
				? Math.max(0, TUTOR_DAILY_REPLY_CAP - (await repliesToday(db, actor, now)))
				: null,
	} as const;
}

// The teacher's switch for the whole class. Turning it off stops new chats; stored ones stay readable.
export async function setTutorEnabled(actor: UserId, classId: ClassId, enabled: boolean) {
	const [member] = await db
		.select({ role: classMember.role })
		.from(classMember)
		.where(and(eq(classMember.classId, classId), eq(classMember.userId, actor)));
	if (!member) return NOT_FOUND;
	if (member.role !== "teacher") return fail("forbidden");
	await db.update(classTable).set({ aiTutorEnabled: enabled }).where(eq(classTable.id, classId));
	return OK;
}

// The student's own consent, and withdrawing it. Agreeing again just moves the timestamp.
export async function setTutorConsent(actor: UserId, classId: ClassId, consent: boolean) {
	const [member] = await db
		.select({ role: classMember.role })
		.from(classMember)
		.where(and(eq(classMember.classId, classId), eq(classMember.userId, actor)));
	if (!member) return NOT_FOUND;
	if (member.role !== "student") return fail("forbidden");
	await db
		.update(classMember)
		.set({ aiConsentAt: consent ? new Date() : null })
		.where(and(eq(classMember.classId, classId), eq(classMember.userId, actor)));
	return OK;
}

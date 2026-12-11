// Owns: the server functions the AI tutor screens call, which find the signed-in user, parse input, and hand in the real model, and the queries that cache them in the browser. Not here: the tutor rules themselves (src/server/tutor.ts) or the API call (src/server/tutor-model.ts).

import { queryOptions } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { type } from "arktype";
import { ClassId, QuestionId, TutorThreadId } from "#/db/ids";
import { requireActor } from "#/server/class-fns";
import { retry } from "#/server/module-fns";
import {
	TutorMessageInput,
	classTutorThreads,
	sendTutorMessage,
	setTutorConsent,
	setTutorEnabled,
	tutorChat,
	tutorFallback,
	tutorStatus,
	tutorThreadMessages,
} from "#/server/tutor";
import { claudeTutor } from "#/server/tutor-model";

const InClass = type({ classId: ClassId });
const ForQuestion = type({ questionId: QuestionId });

export const tutorStatusFn = createServerFn()
	.validator(InClass)
	.handler(async ({ data }) =>
		tutorStatus(await requireActor(), data.classId, claudeTutor() !== null),
	);

export const setTutorEnabledFn = createServerFn({ method: "POST" })
	.validator(InClass.merge({ enabled: "boolean" }))
	.handler(async ({ data }) => setTutorEnabled(await requireActor(), data.classId, data.enabled));

export const setTutorConsentFn = createServerFn({ method: "POST" })
	.validator(InClass.merge({ consent: "boolean" }))
	.handler(async ({ data }) => setTutorConsent(await requireActor(), data.classId, data.consent));

export const tutorChatFn = createServerFn()
	.validator(ForQuestion)
	.handler(async ({ data }) => tutorChat(await requireActor(), data.questionId));

export const tutorFallbackFn = createServerFn()
	.validator(ForQuestion)
	.handler(async ({ data }) =>
		tutorFallback(await requireActor(), data.questionId, claudeTutor() !== null),
	);

// `text` sits under its own key, because TutorMessageInput trims (a morph) and ArkType's merge only takes plain objects.
export const sendTutorMessageFn = createServerFn({ method: "POST" })
	.validator(ForQuestion.merge({ text: TutorMessageInput }))
	.handler(async ({ data }) =>
		sendTutorMessage(await requireActor(), data.questionId, data.text, claudeTutor()),
	);

export const classTutorThreadsFn = createServerFn()
	.validator(InClass)
	.handler(async ({ data }) => classTutorThreads(await requireActor(), data.classId));

export const tutorThreadMessagesFn = createServerFn()
	.validator(type({ threadId: TutorThreadId }))
	.handler(async ({ data }) => tutorThreadMessages(await requireActor(), data.threadId));

// Keyed by user, like every other query here. Invalidate with the bare prefix ["tutor"] after a send.
export const tutorStatusQuery = (userId: string, classId: ClassId) =>
	queryOptions({
		queryKey: ["tutor", userId, classId, "status"],
		retry,
		queryFn: async () => {
			const result = await tutorStatusFn({ data: { classId } });
			if (!result.ok) throw notFound();
			return result;
		},
	});
export type TutorStatus = Extract<Awaited<ReturnType<typeof tutorStatus>>, { ok: true }>;

// Students only. A refusal here is a reason the chat can't open, not a missing page, so the screen
// reads `ok` itself instead of hitting the not-found pane.
export const tutorChatQuery = (userId: string, questionId: QuestionId, enabled: boolean) =>
	queryOptions({
		queryKey: ["tutor", userId, questionId, "chat"],
		retry,
		queryFn: () => tutorChatFn({ data: { questionId } }),
		enabled,
	});
export type TutorChat = Extract<Awaited<ReturnType<typeof tutorChat>>, { ok: true }>;
export type TutorChatMessage = TutorChat["messages"][number];

// Students only, like the chat. A refusal is read by the sheet, as with tutorChatQuery.
export const tutorFallbackQuery = (userId: string, questionId: QuestionId) =>
	queryOptions({
		queryKey: ["tutor", userId, questionId, "fallback"],
		retry,
		queryFn: () => tutorFallbackFn({ data: { questionId } }),
	});

// Teachers only. Students get "forbidden", so the screens enable this for teachers.
export const classTutorThreadsQuery = (userId: string, classId: ClassId, enabled: boolean) =>
	queryOptions({
		queryKey: ["tutor", userId, classId, "threads"],
		retry,
		queryFn: async () => {
			const result = await classTutorThreadsFn({ data: { classId } });
			if (!result.ok) throw notFound();
			return result.threads;
		},
		enabled,
	});
export type ClassTutorThread = Extract<
	Awaited<ReturnType<typeof classTutorThreads>>,
	{ ok: true }
>["threads"][number];

export const tutorThreadMessagesQuery = (userId: string, threadId: TutorThreadId) =>
	queryOptions({
		queryKey: ["tutor", userId, threadId, "messages"],
		retry,
		queryFn: async () => {
			const result = await tutorThreadMessagesFn({ data: { threadId } });
			if (!result.ok) throw notFound();
			return result;
		},
	});

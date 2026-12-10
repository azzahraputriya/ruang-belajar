// Owns: the tutor_thread and tutor_message tables, meaning one AI tutor chat per student per question and every turn in it with its token counts. Not here: who may open a chat and what is sent to the model (src/server/tutor.ts).

import {
	index,
	integer,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { user } from "#/db/auth-schema.gen";
import { classTable } from "#/db/class-schema";
import type { ClassId, QuestionId, TutorMessageId, TutorThreadId, UserId } from "#/db/ids";
import { question } from "#/db/quiz-schema";

// "student" comes first, so sorting a turn pair by (created_at, role) puts the question before the reply.
export const tutorRole = pgEnum("tutor_role", ["student", "tutor"]);
export type TutorRole = (typeof tutorRole.enumValues)[number];

// One thread per student per question: a student who comes back continues the same chat.
// classId is stored, not joined through the question, so the teacher's list is one index away.
export const tutorThread = pgTable(
	"tutor_thread",
	{
		id: uuid("id").primaryKey().defaultRandom().$type<TutorThreadId>(),
		classId: uuid("class_id")
			.notNull()
			.references(() => classTable.id, { onDelete: "cascade" })
			.$type<ClassId>(),
		studentId: text("student_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" })
			.$type<UserId>(),
		questionId: uuid("question_id")
			.notNull()
			.references(() => question.id, { onDelete: "cascade" })
			.$type<QuestionId>(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(t) => [
		uniqueIndex("tutor_thread_student_question_idx").on(t.studentId, t.questionId),
		index("tutor_thread_class_id_idx").on(t.classId),
	],
);

// Token counts come from the API's usage field. A student's own row has none, so both are 0.
export const tutorMessage = pgTable(
	"tutor_message",
	{
		id: uuid("id").primaryKey().defaultRandom().$type<TutorMessageId>(),
		threadId: uuid("thread_id")
			.notNull()
			.references(() => tutorThread.id, { onDelete: "cascade" })
			.$type<TutorThreadId>(),
		role: tutorRole("role").notNull(),
		text: text("text").notNull(),
		inputTokens: integer("input_tokens").default(0).notNull(),
		outputTokens: integer("output_tokens").default(0).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(t) => [index("tutor_message_thread_id_idx").on(t.threadId)],
);

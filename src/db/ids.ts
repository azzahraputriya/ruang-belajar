// Owns: branded ID types and their parsers, so a class id can't be passed where a user id belongs. Not here: table definitions (src/db/class-schema.ts).

import { type } from "arktype";

export const ClassId = type("string.uuid").brand("ClassId");
export type ClassId = typeof ClassId.infer;

export const InviteId = type("string.uuid").brand("InviteId");
export type InviteId = typeof InviteId.infer;

export const ModuleId = type("string.uuid").brand("ModuleId");
export type ModuleId = typeof ModuleId.infer;

export const StepId = type("string.uuid").brand("StepId");
export type StepId = typeof StepId.infer;

// better-auth makes its own ids, which are not uuids.
export const UserId = type("string > 0").brand("UserId");
export type UserId = typeof UserId.infer;

export const QuestionId = type("string.uuid").brand("QuestionId");
export type QuestionId = typeof QuestionId.infer;

export const SubmissionId = type("string.uuid").brand("SubmissionId");
export type SubmissionId = typeof SubmissionId.infer;

export const SubmissionFileId = type("string.uuid").brand("SubmissionFileId");
export type SubmissionFileId = typeof SubmissionFileId.infer;

// Where an upload's bytes live in file storage. Always a uuid we made, never a path from a user.
export const StorageKey = type("string.uuid").brand("StorageKey");
export type StorageKey = typeof StorageKey.infer;

export const PostId = type("string.uuid").brand("PostId");
export type PostId = typeof PostId.infer;

export const AnnouncementId = type("string.uuid").brand("AnnouncementId");
export type AnnouncementId = typeof AnnouncementId.infer;

export const TutorThreadId = type("string.uuid").brand("TutorThreadId");
export type TutorThreadId = typeof TutorThreadId.infer;

export const TutorMessageId = type("string.uuid").brand("TutorMessageId");
export type TutorMessageId = typeof TutorMessageId.infer;

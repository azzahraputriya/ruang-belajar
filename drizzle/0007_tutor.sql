CREATE TYPE "public"."tutor_role" AS ENUM('student', 'tutor');--> statement-breakpoint
CREATE TABLE "tutor_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"role" "tutor_role" NOT NULL,
	"text" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tutor_thread" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"class_id" uuid NOT NULL,
	"student_id" text NOT NULL,
	"question_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tutor_message" ADD CONSTRAINT "tutor_message_thread_id_tutor_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."tutor_thread"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tutor_thread" ADD CONSTRAINT "tutor_thread_class_id_class_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."class"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tutor_thread" ADD CONSTRAINT "tutor_thread_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tutor_thread" ADD CONSTRAINT "tutor_thread_question_id_question_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."question"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tutor_message_thread_id_idx" ON "tutor_message" USING btree ("thread_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tutor_thread_student_question_idx" ON "tutor_thread" USING btree ("student_id","question_id");--> statement-breakpoint
CREATE INDEX "tutor_thread_class_id_idx" ON "tutor_thread" USING btree ("class_id");
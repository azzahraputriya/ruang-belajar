// Owns: the step pane at /kelas/$classId/langkah/$stepId, which is the reader for students and the editor for teachers, its "which tutor chat is open" search param, and its not-found message. Not here: the reader (src/components/step-reader.tsx) or the editor (src/components/step-form.tsx).

import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, getRouteApi, notFound } from "@tanstack/react-router";
import { type } from "arktype";
import { PaneMessage } from "#/components/pane-message";
import { StepEditor } from "#/components/step-form";
import { takesSubmissions } from "#/components/step-kinds-ui";
import { StepReader } from "#/components/step-reader";
import { ClassId, StepId } from "#/db/ids";
import { postsQuery } from "#/server/discussion-fns";
import { modulesQuery, progressQuery, stepQuery } from "#/server/module-fns";
import { quizQuery, teacherQuizQuery } from "#/server/quiz-fns";
import { mySubmissionQuery } from "#/server/submission-fns";
import { tutorStatusQuery } from "#/server/tutor-fns";

const classRoute = getRouteApi("/_app/kelas/$classId");

export const Route = createFileRoute("/_app/kelas/$classId/langkah/$stepId")({
	// Only picks which tutor chat the teacher has open. Anything that isn't a known thread opens none,
	// so the value is never refused: the router would show an error screen for a failed check.
	validateSearch: type({ "chat?": "unknown" }),
	// A step from another of your classes is not found here too, so the syllabus beside it always matches.
	loader: async ({ params, parentMatchPromise, context: { queryClient, user } }) => {
		const classId = ClassId(params.classId);
		const stepId = StepId(params.stepId);
		if (classId instanceof type.errors || stepId instanceof type.errors) throw notFound();
		const [step, modules] = await Promise.all([
			queryClient.ensureQueryData(stepQuery(user.id, stepId)),
			queryClient.ensureQueryData(modulesQuery(user.id, classId)),
		]);
		if (!modules.some((m) => m.id === step.moduleId)) throw notFound();
		// A quiz's questions come from their own query: without keys for a student, with them for a teacher.
		// A student's own submission and a discussion's threads do too.
		const { loaderData } = await parentMatchPromise;
		const role = loaderData?.cls.myRole;
		if (step.kind === "quiz") {
			if (role === "student") await queryClient.ensureQueryData(quizQuery(user.id, stepId));
			if (role === "teacher") await queryClient.ensureQueryData(teacherQuizQuery(user.id, stepId));
			// Prefetched, not ensured: the tutor is an extra on this pane, so a failed status must not
			// turn the whole quiz into a not-found.
			await queryClient.prefetchQuery(tutorStatusQuery(user.id, classId));
		}
		if (takesSubmissions(step) && role === "student") {
			await queryClient.ensureQueryData(mySubmissionQuery(user.id, stepId));
		}
		// The student's page and the teacher's tab count both read the threads.
		if (step.kind === "discussion") await queryClient.ensureQueryData(postsQuery(user.id, stepId));
		return { classId, stepId };
	},
	component: StepPane,
	notFoundComponent: () => <PaneMessage title="Langkah tidak ditemukan." />,
});

function StepPane() {
	const { classId, stepId } = Route.useLoaderData();
	const { user } = Route.useRouteContext();
	const { cls } = classRoute.useLoaderData();
	const student = cls.myRole === "student";
	const { data: step } = useSuspenseQuery(stepQuery(user.id, stepId));
	const { data: modules } = useSuspenseQuery(modulesQuery(user.id, classId));
	const { data: statusById } = useQuery({ ...progressQuery(user.id, classId), enabled: student });

	const module = modules.find((m) => m.id === step.moduleId);
	// Gone after a refetch, e.g. deleted in another tab. Background refetches don't throw, so say it here.
	if (!module) return <PaneMessage title="Langkah tidak ditemukan." />;
	if (student) {
		return (
			<StepReader
				key={step.id}
				userId={user.id}
				classId={classId}
				step={step}
				modules={modules}
				statusById={statusById ?? new Map()}
			/>
		);
	}
	return (
		<StepEditor key={step.id} userId={user.id} classId={classId} step={step} module={module} />
	);
}

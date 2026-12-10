// Owns: opening a class, which resumes at the student's first unfinished step or the teacher's first step, and the empty pane when there are no steps. Not here: the class layout (src/routes/_app/kelas/$classId.tsx) or the resume rule (src/lib/reading-order.ts).

import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { type } from "arktype";
import { Plus, Users } from "lucide-react";
import { useOpenInvite } from "#/components/members-panel";
import { PaneMessage } from "#/components/pane-message";
import { StepKindLinks } from "#/components/step-kind-links";
import { Button, buttonVariants } from "#/components/ui/button";
import { ClassId, type StepId } from "#/db/ids";
import { resumeStep } from "#/lib/reading-order";
import { modulesQuery, progressQuery } from "#/server/module-fns";
import type { StepStatus } from "#/server/step-kinds";

export const Route = createFileRoute("/_app/kelas/$classId/")({
	// Only reads, so a hover preload is harmless. `replace` keeps Back from bouncing here again.
	// fetchQuery, not ensureQueryData: progress cached from an earlier visit could resume at a step
	// already finished elsewhere.
	loader: async ({ params, parentMatchPromise, context: { queryClient, user } }) => {
		const classId = ClassId(params.classId);
		const { loaderData } = await parentMatchPromise;
		if (classId instanceof type.errors || !loaderData) throw notFound();
		const student = loaderData.cls.myRole === "student";
		const [modules, statusById] = await Promise.all([
			queryClient.fetchQuery(modulesQuery(user.id, classId)),
			student
				? queryClient.fetchQuery(progressQuery(user.id, classId))
				: new Map<StepId, StepStatus>(),
		]);
		const step = resumeStep(modules, statusById);
		if (step) {
			throw redirect({
				to: "/kelas/$classId/langkah/$stepId",
				params: { classId, stepId: step.id },
				replace: true,
			});
		}
		// The first module with no steps is where a teacher adds one next.
		const empty = modules.find((m) => m.steps.length === 0) ?? modules[0];
		return { classId, teacher: !student, emptyModuleId: empty?.id };
	},
	component: NoSteps,
});

function NoSteps() {
	const { classId, teacher, emptyModuleId } = Route.useLoaderData();
	const openInvite = useOpenInvite();

	if (!teacher) {
		return (
			<PaneMessage
				title="Kelas ini masih kosong."
				description="Gurumu belum menambahkan langkah yang bisa kamu buka. Coba lagi nanti."
			/>
		);
	}
	if (!emptyModuleId) {
		return (
			<PaneMessage
				title="Belum ada modul."
				description="Siswa belum melihat apa pun di kelas ini. Modul adalah bab; di dalamnya kamu menaruh langkah yang dikerjakan siswa."
			>
				<div className="flex flex-wrap gap-2">
					<Link to="/kelas/$classId/modul-baru" params={{ classId }} className={buttonVariants()}>
						<Plus /> Modul
					</Link>
					<Button variant="outline" onClick={openInvite}>
						<Users /> Undang siswa
					</Button>
				</div>
			</PaneMessage>
		);
	}
	return (
		<PaneMessage title="Belum ada langkah." description="Pilih jenis langkah pertama.">
			<StepKindLinks classId={classId} moduleId={emptyModuleId} />
		</PaneMessage>
	);
}

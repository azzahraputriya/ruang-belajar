// Owns: the row of step kinds a teacher picks from on an empty module, each opening the new-step pane for that kind. Not here: how a kind looks (src/components/step-kinds-ui.tsx) or the syllabus's own add menu (src/components/syllabus.tsx).

import { Link } from "@tanstack/react-router";
import { KindIcon, STEP_KIND_LIST, STEP_KIND_UI } from "#/components/step-kinds-ui";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import type { ClassId, ModuleId } from "#/db/ids";

// The syllabus hides these behind a dropdown, which a first-time teacher doesn't think to open.
export function StepKindLinks({ classId, moduleId }: { classId: ClassId; moduleId: ModuleId }) {
	return (
		<div className="flex flex-wrap gap-1.5">
			{STEP_KIND_LIST.map((kind) => (
				<Link
					key={kind}
					to="/kelas/$classId/langkah-baru"
					params={{ classId }}
					search={{ modul: moduleId, jenis: kind }}
					// cn, not the raw variants: it drops the base "border-transparent" the outline border loses to.
					className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
				>
					<KindIcon kind={kind} className="size-3.5" />
					{STEP_KIND_UI[kind].label}
				</Link>
			))}
		</div>
	);
}

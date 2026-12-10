// Owns: the teacher's Tutor tab in the quiz editor: the class switch and what it means, and the list of students' stored tutor chats with the one they opened, read only. Not here: the student's own chat (src/components/tutor-sheet.tsx), the editor around this tab (src/components/quiz-editor.tsx), or tutor rules (src/server/tutor.ts).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, getRouteApi } from "@tanstack/react-router";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "#/components/ui/sheet";
import { Button } from "#/components/ui/button";
import { Switch } from "#/components/ui/switch";
import type { ClassId, QuestionId, StepId, TutorThreadId } from "#/db/ids";
import { formatDayTime } from "#/lib/wib";
import { orThrow } from "#/server/module-fns";
import {
	type ClassTutorThread,
	classTutorThreadsQuery,
	setTutorEnabledFn,
	tutorStatusQuery,
	tutorThreadMessagesQuery,
} from "#/server/tutor-fns";

const stepRoute = getRouteApi("/_app/kelas/$classId/langkah/$stepId");
const classRoute = getRouteApi("/_app/kelas/$classId");

const PANEL = "data-[side=right]:w-full data-[side=right]:sm:max-w-md";

type TabProps = {
	userId: string;
	classId: ClassId;
	stepId: StepId;
	// The quiz's title, for the sheet headers, which have no header of their own above them.
	stepTitle: string;
	// This quiz's questions in order, so a chat can be labelled "soal 2" the way students see it.
	questionIds: readonly QuestionId[];
};

// Threads are stored per class. This tab shows only the ones about this quiz's questions.
const threadsHere = (threads: readonly ClassTutorThread[] | undefined, stepId: StepId) =>
	threads?.filter((thread) => thread.stepId === stepId) ?? [];

export function TutorTab({ userId, classId, stepId, stepTitle, questionIds }: TabProps) {
	const status = useQuery(tutorStatusQuery(userId, classId));
	const threads = useQuery(classTutorThreadsQuery(userId, classId, true));
	const { chat } = stepRoute.useSearch();
	const here = threadsHere(threads.data, stepId);
	const students = new Set(here.map((thread) => thread.studentId)).size;
	const numberOf = (questionId: QuestionId) => questionIds.indexOf(questionId) + 1;
	const open = here.find((thread) => thread.threadId === chat);

	return (
		<section className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8">
			<div className="flex items-baseline justify-between gap-3">
				<h2 className="text-sm font-medium">
					Percakapan tutor{students > 0 ? ` · ${students} siswa` : ""}
				</h2>
				<Settings userId={userId} classId={classId} stored={here.length} />
			</div>

			{threads.isPending ? <p className="mt-2 text-sm text-muted-foreground">Memuat…</p> : null}
			{threads.isError ? (
				<p className="mt-2 text-sm text-destructive">Daftar percakapan tidak bisa dimuat.</p>
			) : null}
			{!threads.isPending && !threads.isError && here.length === 0 ? (
				<p className="mt-2 text-sm text-muted-foreground">Belum ada percakapan di kuis ini.</p>
			) : null}

			{here.length > 0 ? (
				<ol className="mt-2 border-t">
					{here.map((thread) => {
						const active = thread.threadId === open?.threadId;
						return (
							<li key={thread.threadId}>
								<Link
									to="/kelas/$classId/langkah/$stepId"
									params={{ classId, stepId }}
									search={{ chat: thread.threadId }}
									aria-current={active ? "page" : undefined}
									className={`flex items-baseline gap-3 border-b px-2 py-2 text-sm hover:bg-muted ${active ? "bg-primary/10 font-medium hover:bg-primary/10" : ""}`}
								>
									<span className="min-w-0 flex-1 truncate">{thread.name}</span>
									<span className="shrink-0 text-xs text-muted-foreground">
										Soal {numberOf(thread.questionId)}
									</span>
									<span className="shrink-0 text-xs text-muted-foreground tabular-nums">
										{thread.messages} pesan
									</span>
									<span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
										{thread.lastMessageAt ? formatDayTime(thread.lastMessageAt) : null}
									</span>
								</Link>
							</li>
						);
					})}
				</ol>
			) : null}

			<p className="mt-2 text-xs text-muted-foreground">
				{status.data?.enabled ? "Tutor aktif untuk kelas ini" : "Tutor mati untuk kelas ini"}
				{status.data ? ` · batas ${status.data.dailyCap} balasan per siswa per hari.` : "."}
			</p>

			<ThreadSheet
				userId={userId}
				classId={classId}
				stepId={stepId}
				stepTitle={stepTitle}
				thread={open}
				number={open ? numberOf(open.questionId) : 0}
			/>
		</section>
	);
}

function Settings({
	userId,
	classId,
	stored,
}: {
	userId: string;
	classId: ClassId;
	stored: number;
}) {
	const { cls } = classRoute.useLoaderData();
	const queryClient = useQueryClient();
	const status = useQuery(tutorStatusQuery(userId, classId));
	// The switch takes effect when it is flipped, so there is nothing to save and nothing to lose.
	const setEnabled = useMutation({
		mutationFn: async (enabled: boolean) =>
			orThrow(await setTutorEnabledFn({ data: { classId, enabled } })),
		onSettled: () => queryClient.invalidateQueries({ queryKey: ["tutor"] }),
	});

	return (
		<Sheet>
			<SheetTrigger asChild>
				<Button type="button" variant="ghost" size="xs" className="text-primary">
					Setelan tutor
				</Button>
			</SheetTrigger>
			<SheetContent side="right" className={PANEL} aria-describedby={undefined}>
				<SheetHeader className="border-b">
					<SheetTitle>Setelan tutor</SheetTitle>
					<SheetDescription>{cls.title}</SheetDescription>
				</SheetHeader>
				<div className="grid gap-4 px-4 pb-4">
					<label htmlFor="tutor-enabled" className="flex items-start gap-3">
						<Switch
							id="tutor-enabled"
							className="mt-1"
							checked={status.data?.enabled ?? false}
							disabled={!status.data || setEnabled.isPending}
							onCheckedChange={(next) => setEnabled.mutate(next)}
						/>
						<span className="grid gap-0.5">
							<span className="text-sm font-medium">Tutor AI aktif untuk kelas ini</span>
							<span className="text-xs text-muted-foreground">
								Siswa bisa menanyakan soal kuis yang salah. Tutor tidak memberi jawaban selama
								percobaan masih ada.
							</span>
						</span>
					</label>
					<p role="alert" className="text-sm text-destructive empty:hidden">
						{setEnabled.isError ? "Tidak bisa mengubah setelan. Coba lagi." : ""}
					</p>
					{status.data?.modelAvailable === false ? (
						<p className="text-sm text-muted-foreground">
							Tutor belum tersedia, jadi siswa belum bisa mengirim pesan.
						</p>
					) : null}
					<div className="grid gap-1.5 border-t pt-3 text-sm">
						<div className="flex items-baseline gap-3">
							<span className="w-36 shrink-0 text-xs text-muted-foreground">Batas per siswa</span>
							<span className="tabular-nums">
								{status.data ? `${status.data.dailyCap} balasan per hari` : "—"}
							</span>
						</div>
						<div className="flex items-baseline gap-3">
							<span className="w-36 shrink-0 text-xs text-muted-foreground">
								Percakapan tersimpan
							</span>
							<span>{stored === 0 ? "Belum ada" : `${stored}, bisa kamu baca`}</span>
						</div>
					</div>
					<p className="text-xs text-muted-foreground">
						Setiap siswa menyetujui pengiriman datanya sekali, sebelum pesan pertama. Mematikan
						tutor menghentikan chat baru; yang tersimpan tetap bisa dibaca.
					</p>
				</div>
			</SheetContent>
		</Sheet>
	);
}

// The chat a teacher opened, as stored. Closing it clears the search param, so the back button works.
function ThreadSheet({
	userId,
	classId,
	stepId,
	stepTitle,
	thread,
	number,
}: {
	userId: string;
	classId: ClassId;
	stepId: StepId;
	stepTitle: string;
	thread: ClassTutorThread | undefined;
	number: number;
}) {
	const navigate = stepRoute.useNavigate();
	return (
		<Sheet
			open={thread !== undefined}
			onOpenChange={(next) => {
				if (!next) {
					void navigate({
						to: "/kelas/$classId/langkah/$stepId",
						params: { classId, stepId },
						search: {},
						replace: true,
					});
				}
			}}
		>
			<SheetContent side="right" className={PANEL} aria-describedby={undefined}>
				{thread ? (
					<>
						<SheetHeader className="border-b">
							<SheetTitle>Percakapan {thread.name}</SheetTitle>
							<SheetDescription>
								Soal {number} · {stepTitle}
							</SheetDescription>
						</SheetHeader>
						{/* The turns scroll, the "read only" line stays put, as in the student's sheet. */}
						<div className="flex min-h-0 flex-1 flex-col">
							<div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
								<div className="grid gap-1 border-b pb-3">
									<p className="text-sm font-medium">
										{thread.name} · soal {number}
									</p>
									<p className="text-xs text-muted-foreground">
										@{thread.username} · {thread.messages} pesan
										{thread.lastMessageAt
											? ` · terakhir ${formatDayTime(thread.lastMessageAt)}`
											: ""}
									</p>
									<p className="mt-1 text-sm text-pretty">{thread.prompt}</p>
								</div>
								<Turns userId={userId} threadId={thread.threadId} />
							</div>
							<p className="border-t px-4 pt-3 pb-4 text-xs text-muted-foreground">
								Hanya bisa dibaca.
							</p>
						</div>
					</>
				) : null}
			</SheetContent>
		</Sheet>
	);
}

function Turns({ userId, threadId }: { userId: string; threadId: TutorThreadId }) {
	const messages = useQuery(tutorThreadMessagesQuery(userId, threadId));
	if (messages.isPending) return <p className="text-sm text-muted-foreground">Memuat…</p>;
	if (messages.isError || !messages.data) {
		return <p className="text-sm text-destructive">Percakapan tidak bisa dibuka.</p>;
	}
	return (
		<ol className="grid gap-3.5">
			{messages.data.messages.map((message) => (
				<li key={message.id} className="grid grid-cols-[4.5rem_1fr] gap-x-3 text-sm">
					<span
						className={`pt-px text-xs ${message.role === "tutor" ? "font-medium text-primary" : "text-muted-foreground"}`}
					>
						{message.role === "tutor" ? "Tutor" : "Siswa"}
					</span>
					<span className="min-w-0 text-pretty">{message.text}</span>
				</li>
			))}
		</ol>
	);
}

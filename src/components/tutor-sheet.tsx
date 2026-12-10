// Owns: the student's AI tutor side sheet: the "Tanya tutor" entry on a wrong result row, the consent step, the chat with its composer, the pending, error, daily-limit and unavailable states, and withdrawing consent. Not here: the result list that opens it (src/components/quiz-taker.tsx), the teacher's switch and reading (src/components/tutor-tab.tsx), or tutor rules (src/server/tutor.ts).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "#/components/ui/alert-dialog";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import {
	Sheet,
	SheetClose,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "#/components/ui/sheet";
import type { ClassId, QuestionId } from "#/db/ids";
import { type RefusalOf, refusalMessage } from "#/lib/refused";
import { orThrow } from "#/server/module-fns";
import {
	type TutorChatMessage,
	type tutorChatFn,
	sendTutorMessageFn,
	setTutorConsentFn,
	tutorChatQuery,
	tutorStatusQuery,
} from "#/server/tutor-fns";

// A multiple-choice answer may name ten choices of 2,000 characters each, which would bury the chat,
// so the recap shortens it. The row behind the sheet still carries the whole answer.
const ANSWER_MAX = 160;
const short = (answer: string) =>
	answer.length > ANSWER_MAX ? `${answer.slice(0, ANSWER_MAX).trimEnd()}…` : answer;

// Longest message the server takes (TutorMessageInput in src/server/tutor.ts).
const MAX_CHARS = 2000;

type ChatRefusal = RefusalOf<typeof tutorChatFn>;
const CHAT_REFUSED: Record<ChatRefusal, string> = {
	not_found: "Soal ini sudah tidak ada.",
	forbidden: "Hanya siswa yang bisa bertanya ke tutor.",
	tutor_off: "Gurumu mematikan tutor untuk kelas ini.",
	// Answered by the consent step, never shown as a message.
	no_consent: "",
	not_wrong: "Soal ini sudah benar, jadi tidak perlu ditanyakan.",
};

const SEND_REFUSED: Record<ChatRefusal | RefusalOf<typeof sendTutorMessageFn>, string> = {
	...CHAT_REFUSED,
	no_consent: "Kamu belum menyetujui pengiriman data. Buka lagi tutornya.",
	tutor_unavailable: "Tutor belum tersedia.",
	daily_cap: "Batas harian tercapai.",
};

type EntryProps = {
	userId: string;
	classId: ClassId;
	questionId: QuestionId;
	// The question's place in the result list, which is what the student sees, not its id.
	number: number;
	prompt: string;
	answer: string;
	// "percobaan 2/3", for the line that keeps the stakes in view.
	attemptLabel: string;
	stepTitle: string;
};

// The button under a wrong row. The chat loads when it opens, not with the result list.
export function TutorEntry(props: EntryProps) {
	return (
		<Sheet>
			<SheetTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="xs"
					className="-ml-2 mt-0.5 justify-self-start text-primary"
				>
					<MessageCircle /> Tanya tutor
				</Button>
			</SheetTrigger>
			<SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:sm:max-w-md">
				<SheetHeader className="border-b">
					<SheetTitle>Tutor AI</SheetTitle>
					<SheetDescription>
						Soal {props.number} · {props.stepTitle}
					</SheetDescription>
				</SheetHeader>
				{/* Mounted only while open, so the typed message and any error start fresh each time. */}
				<TutorBody {...props} />
			</SheetContent>
		</Sheet>
	);
}

function TutorBody({
	userId,
	classId,
	questionId,
	number,
	prompt,
	answer,
	attemptLabel,
}: EntryProps) {
	const queryClient = useQueryClient();
	const status = useQuery(tutorStatusQuery(userId, classId));
	const chat = useQuery(tutorChatQuery(userId, questionId, true));
	const [text, setText] = useState("");
	// The student's turn while the model is answering. Nothing is stored until the reply lands.
	const [sending, setSending] = useState<string | null>(null);
	const scroll = useRef<HTMLDivElement>(null);

	const refresh = () => queryClient.invalidateQueries({ queryKey: ["tutor"] });

	const send = useMutation({
		mutationFn: async (value: string) =>
			orThrow(await sendTutorMessageFn({ data: { questionId, text: value } })),
		onMutate: (value: string) => {
			setSending(value);
			setText("");
		},
		// The send stored nothing, so the message goes back in the box for another try.
		onError: (_error, value) => {
			setSending(null);
			setText(value);
		},
		// Also after a refusal: "daily_cap" or "tutor_off" means this chat is out of date, and the
		// refetch is what moves the composer to the state that says so.
		// The pending turn is cleared only once the stored turns have arrived, or it would blink out
		// and back in for the length of one refetch.
		onSettled: async () => {
			await refresh();
			setSending(null);
		},
	});

	const withdraw = useMutation({
		mutationFn: async () => orThrow(await setTutorConsentFn({ data: { classId, consent: false } })),
		onSuccess: refresh,
	});

	const agree = useMutation({
		mutationFn: async () => orThrow(await setTutorConsentFn({ data: { classId, consent: true } })),
		onSuccess: refresh,
	});

	const turns = chat.data?.ok ? chat.data.messages.length : 0;
	// The newest turn is the one worth reading, so a reopened chat and a fresh reply both land at it.
	useEffect(() => {
		const box = scroll.current;
		if (box) box.scrollTop = box.scrollHeight;
		// oxlint-disable-next-line react/exhaustive-effect-dependencies -- Both are triggers, not values the effect reads: a new turn or a send is exactly when the thread should jump to the bottom.
	}, [turns, sending]);

	const recap = <QuestionRecap prompt={prompt} answer={answer} />;

	if (chat.isPending) {
		return (
			<Body>
				<p className="text-sm text-muted-foreground">Memuat…</p>
			</Body>
		);
	}
	if (chat.isError || !chat.data) {
		return (
			<Body>
				{recap}
				<p className="text-sm text-destructive">Tutor tidak bisa dibuka. Coba lagi.</p>
			</Body>
		);
	}
	if (!chat.data.ok && chat.data.reason === "no_consent") {
		return (
			<Body
				footer={
					<ConsentActions
						onAgree={() => agree.mutate()}
						pending={agree.isPending}
						error={agree.isError ? "Tidak bisa menyimpan persetujuan. Coba lagi." : ""}
					/>
				}
			>
				{recap}
				<Consent />
			</Body>
		);
	}
	if (!chat.data.ok) {
		return (
			<Body>
				{recap}
				<p className="text-sm">{CHAT_REFUSED[chat.data.reason]}</p>
			</Body>
		);
	}

	const { messages, attemptsLeft, repliesLeft } = chat.data;
	const cap = status.data?.dailyCap;
	const trimmed = text.trim();
	// One slot below the thread, so "can't send" is always said in the same place and only once.
	// Unknown status is treated as available: the chat loaded, so the tutor is on for this class.
	let slot: "ready" | "unavailable" | "daily_cap" = "ready";
	if (status.data?.modelAvailable === false) slot = "unavailable";
	else if (repliesLeft === 0) slot = "daily_cap";

	return (
		<Body
			scrollRef={scroll}
			footer={
				<>
					{slot === "unavailable" ? (
						<>
							<p className="text-sm text-muted-foreground">Tutor belum tersedia.</p>
							<Input disabled placeholder="Tulis pertanyaanmu" />
						</>
					) : null}
					{slot === "daily_cap" ? (
						<>
							<p className="text-sm">
								<span className="font-medium text-amber-700">Batas harian tercapai.</span>{" "}
								{cap ? `${cap} balasan tutor terpakai hari ini.` : null} Bisa lanjut besok pukul
								00.00 WIB. Hubungi guru tentang soal ini kalau tidak bisa menunggu.
							</p>
							<Input disabled placeholder="Tutor tidak bisa dibalas hari ini" />
						</>
					) : null}
					{slot === "ready" ? (
						<form
							className="flex gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (trimmed) send.mutate(trimmed);
							}}
						>
							<Input
								className="flex-1"
								placeholder="Tulis pertanyaanmu"
								maxLength={MAX_CHARS}
								aria-label="Pertanyaanmu"
								value={text}
								disabled={send.isPending}
								onChange={(event) => setText(event.target.value)}
							/>
							<Button
								type="submit"
								size="icon"
								aria-label="Kirim"
								disabled={!trimmed || send.isPending}
							>
								<Send />
							</Button>
						</form>
					) : null}
					<p role="alert" className="text-sm text-destructive empty:hidden">
						{refusalMessage(send.error, SEND_REFUSED, "Tutor tidak menjawab. Coba kirim lagi.")}
					</p>
					<WithdrawConsent
						onConfirm={() => withdraw.mutate()}
						pending={withdraw.isPending}
						error={withdraw.isError ? "Tidak bisa berhenti sekarang. Coba lagi." : ""}
					/>
				</>
			}
		>
			{recap}
			<p className="text-xs text-muted-foreground">
				Soal {number} · {attemptLabel}, sisa {attemptsLeft} ·{" "}
				{cap === undefined ? "" : `balasan tutor hari ini ${cap - repliesLeft}/${cap} · `}
				{attemptsLeft > 0 ? "tutor tidak memberi jawaban" : "tutor boleh membahas jawabannya"}
			</p>

			<Thread messages={messages} pending={sending} />
		</Body>
	);
}

function Body({
	children,
	footer,
	scrollRef,
}: {
	children: React.ReactNode;
	footer?: React.ReactNode;
	scrollRef?: React.Ref<HTMLDivElement>;
}) {
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
				{children}
			</div>
			{footer ? <div className="grid gap-2 border-t px-4 pt-3 pb-4">{footer}</div> : null}
		</div>
	);
}

function QuestionRecap({ prompt, answer }: { prompt: string; answer: string }) {
	return (
		<div className="grid min-w-0 gap-1 border-b pb-3">
			{/* A teacher may paste a very long question, and a formula or a link in it has nowhere to
			    break, so the text is told it may break anywhere. */}
			<p className="text-sm wrap-anywhere text-pretty">{prompt}</p>
			<p className="text-xs wrap-anywhere text-muted-foreground">
				Jawabanmu:{" "}
				<span className="text-destructive" title={answer.length > ANSWER_MAX ? answer : undefined}>
					{short(answer)}
				</span>{" "}
				· salah
			</p>
		</div>
	);
}

// Speaker label beside the text, no bubbles, so a long reply stays easy to read on a phone.
function Thread({
	messages,
	pending,
}: {
	messages: readonly TutorChatMessage[];
	pending: string | null;
}) {
	if (messages.length === 0 && !pending) {
		return (
			<p className="text-sm text-muted-foreground">
				Tulis apa yang membuatmu bingung. Tutor akan menuntunmu, bukan memberi jawabannya.
			</p>
		);
	}
	return (
		<ol className="grid gap-3.5">
			{messages.map((message) => (
				<Turn key={message.id} tutor={message.role === "tutor"} text={message.text} />
			))}
			{pending ? (
				<>
					<Turn tutor={false} text={pending} />
					<Turn tutor text="Menjawab…" muted />
				</>
			) : null}
		</ol>
	);
}

function Turn({ tutor, text, muted }: { tutor: boolean; text: string; muted?: boolean }) {
	return (
		<li className="grid grid-cols-[3rem_1fr] gap-x-3 text-sm sm:grid-cols-[4.5rem_1fr]">
			<span
				className={`pt-px text-xs ${tutor ? "font-medium text-primary" : "text-muted-foreground"}`}
			>
				{tutor ? "Tutor" : "Kamu"}
			</span>
			<span className={`min-w-0 wrap-anywhere text-pretty ${muted ? "text-muted-foreground" : ""}`}>
				{text}
			</span>
		</li>
	);
}

// Draft wording: PLAN.md lists it under open decisions until Afief approves it (UU PDP).
function Consent() {
	return (
		<>
			<p className="text-sm font-medium">Pakai tutor AI?</p>
			<p className="-mt-2 text-sm text-muted-foreground">
				Tutor AI membantumu memahami soal yang salah, tanpa memberi jawabannya.
			</p>
			<ul className="grid gap-1.5 text-sm text-muted-foreground">
				<li>
					<span className="font-medium text-foreground">Yang dikirim:</span> teks soal dan
					pilihannya, mata pelajaran kelas, jawabanmu, sisa percobaan, dan percakapanmu dengan
					tutor. Namamu tidak dikirim. Jika percobaanmu habis, pembahasan soal juga dikirim agar
					tutor bisa membahasnya bersamamu.
				</li>
				<li>
					<span className="font-medium text-foreground">Dikirim ke:</span> Anthropic, perusahaan
					pembuat AI Claude, di luar Indonesia.
				</li>
				<li>
					<span className="font-medium text-foreground">Untuk apa:</span> hanya untuk membalas
					pesanmu. Gurumu bisa membaca percakapanmu dengan tutor.
				</li>
				<li>Kamu bisa berhenti kapan saja.</li>
			</ul>
		</>
	);
}

function ConsentActions({
	onAgree,
	pending,
	error,
}: {
	onAgree: () => void;
	pending: boolean;
	error: string;
}) {
	return (
		<>
			<p role="alert" className="text-sm text-destructive empty:hidden">
				{error}
			</p>
			<div className="flex gap-2">
				<Button type="button" disabled={pending} onClick={onAgree}>
					Setuju dan mulai
				</Button>
				<SheetClose asChild>
					<Button type="button" variant="ghost">
						Nanti saja
					</Button>
				</SheetClose>
			</div>
		</>
	);
}

function WithdrawConsent({
	onConfirm,
	pending,
	error,
}: {
	onConfirm: () => void;
	pending: boolean;
	error: string;
}) {
	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="xs"
					disabled={pending}
					className="justify-self-start text-muted-foreground"
				>
					Berhenti pakai tutor
				</Button>
			</AlertDialogTrigger>
			<p role="alert" className="text-sm text-destructive empty:hidden">
				{error}
			</p>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Berhenti pakai tutor AI?</AlertDialogTitle>
					<AlertDialogDescription>
						Tidak ada lagi yang dikirim ke tutor. Percakapanmu yang tersimpan tetap ada dan tetap
						bisa dibaca gurumu. Kamu bisa menyetujuinya lagi kapan saja.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Batal</AlertDialogCancel>
					<AlertDialogAction onClick={onConfirm}>Berhenti</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

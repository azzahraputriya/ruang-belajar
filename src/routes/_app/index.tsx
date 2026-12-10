// Owns: "/" for a signed-in user, which opens the last or first class, or welcomes a user with none and offers the teaching and learning paths. Not here: the shell and guard (src/routes/_app.tsx).

import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { Check, Copy, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { CreateClassDialog } from "#/components/create-class-dialog";
import { InviteBanner } from "#/components/invite-banner";
import { Button } from "#/components/ui/button";
import { getLastClassFn, myClassesQuery, myInvitesQuery } from "#/server/class-fns";

export const Route = createFileRoute("/_app/")({
	beforeLoad: async ({ context }) => {
		const [last, classes] = await Promise.all([
			getLastClassFn(),
			context.queryClient.fetchQuery(myClassesQuery(context.user.id)),
		]);
		const classId = last?.id ?? classes[0]?.id;
		if (classId) throw redirect({ to: "/kelas/$classId", params: { classId } });
	},
	component: Welcome,
});

// A user with no class has exactly one decision to make, so the page is that decision.
function Welcome() {
	const { user } = Route.useRouteContext();
	const { data: invites } = useSuspenseQuery(myInvitesQuery(user.id));
	const invited = invites.length > 0;
	return (
		<div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
			<h1 className="text-xl font-semibold tracking-tight">Halo, {firstName(user)}.</h1>
			<p className="pt-1 text-sm text-pretty text-muted-foreground">
				Kelas di Ruang Belajar hanya bisa dimasuki lewat undangan. Pilih jalurmu.
			</p>
			<InviteBanner className="mt-6" />
			<div className="mt-8 grid gap-8 sm:grid-cols-2 sm:gap-0">
				<div className="sm:pr-8">
					<h2 className="font-medium">Saya mengajar</h2>
					<p className="pt-1 pb-4 text-sm text-pretty text-muted-foreground">
						Buat kelas, isi dengan modul dan langkah, lalu undang siswa lewat nama pengguna mereka.
					</p>
					<CreateClassDialog
						trigger={
							<Button>
								<Plus /> Buat kelas
							</Button>
						}
					/>
				</div>
				<div className="border-t pt-8 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-8">
					<h2 className="font-medium">Saya belajar</h2>
					<p className="pt-1 pb-4 text-sm text-pretty text-muted-foreground">
						{studentText(invited, Boolean(user.username))}
					</p>
					{user.username ? <CopyUsername username={user.username} /> : null}
				</div>
			</div>
		</div>
	);
}

// Without a username there is nothing to hand a teacher, so that line is dropped instead of
// pointing at a name the page can't show.
function studentText(invited: boolean, hasUsername: boolean) {
	if (!hasUsername) return "Undangan dari gurumu akan muncul di halaman ini.";
	return invited
		? "Undangan di atas memasukkanmu ke kelas. Nama penggunamu, untuk undangan berikutnya:"
		: "Berikan nama pengguna ini ke gurumu. Undangannya akan muncul di halaman ini.";
}

// The name is required at sign-up, but an old or imported account could still have none.
function firstName(user: { name: string; username?: string | null }) {
	return user.name.trim().split(/\s+/)[0] || user.username || "kamu";
}

// The one thing a student has to hand their teacher, so it stays selectable even if copying fails.
function CopyUsername({ username }: { username: string }) {
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return undefined;
		const timer = setTimeout(() => setCopied(false), 2000);
		return () => clearTimeout(timer);
	}, [copied]);

	return (
		<div className="flex items-center gap-2">
			<code className="rounded border bg-muted/50 px-2 py-1 font-mono text-sm">@{username}</code>
			<Button
				size="sm"
				variant="ghost"
				onClick={() => {
					// Over plain http there is no clipboard at all, and even with one the browser can
					// refuse. The name stays selectable either way.
					navigator.clipboard?.writeText(username).then(
						() => setCopied(true),
						() => setCopied(false),
					);
				}}
			>
				{copied ? <Check /> : <Copy />}
				{copied ? "Disalin" : "Salin"}
			</Button>
		</div>
	);
}

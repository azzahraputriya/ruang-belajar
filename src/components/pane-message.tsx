// Owns: the short message a class pane shows when it has nothing else, such as no modules or a missing step. Not here: the panes themselves (src/routes/_app/kelas/$classId/).

export function PaneMessage({
	title,
	description,
	children,
}: {
	title: string;
	description?: string;
	children?: React.ReactNode;
}) {
	return (
		<div className="grid justify-items-start gap-3 px-4 py-8 md:px-8">
			<p className="font-medium">{title}</p>
			{description ? (
				<p className="max-w-prose text-sm text-pretty text-muted-foreground">{description}</p>
			) : null}
			{children}
		</div>
	);
}

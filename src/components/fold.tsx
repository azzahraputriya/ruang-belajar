// Owns: folding long text people wrote (announcements, posts, comments) to a few lines with a "Selengkapnya" toggle. Not here: the text's own styling (each caller), or long text people are writing (the forms).

import { useEffect, useId, useRef, useState } from "react";
import type * as React from "react";
import { cn } from "#/lib/utils";

// Height, not a line count: the text may be several markdown paragraphs, and line-clamp only
// counts lines inside one block. Clip, not hidden: a hidden box scrolls itself when a link below
// the fold takes focus, and the top of the text would slide away.
const FOLDED = "max-h-48 overflow-clip";

export function Fold({ children, className }: { children: React.ReactNode; className?: string }) {
	const id = useId();
	const box = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [long, setLong] = useState(false);

	// Measured, not guessed from length: a short text can still run long on a narrow phone. The
	// inner box is watched too, because the text can grow while the outer box stays folded.
	useEffect(() => {
		const el = box.current;
		const inner = el?.firstElementChild;
		if (!el || !inner) return undefined;
		const observer = new ResizeObserver(() => setLong(el.scrollHeight > el.clientHeight + 1));
		observer.observe(el);
		observer.observe(inner);
		return () => observer.disconnect();
	}, []);

	const toggle = () => {
		setOpen(!open);
		// Folding a post the reader scrolled through would leave them far below it.
		if (open) box.current?.scrollIntoView({ block: "nearest" });
	};

	return (
		<div className="grid grid-cols-1 justify-items-start gap-1">
			<div
				id={id}
				ref={box}
				className={cn("w-full", !open && FOLDED, !open && long && "mask-b-from-60%", className)}
				onFocus={() => {
					if (long) setOpen(true);
				}}
			>
				<div>{children}</div>
			</div>
			{long || open ? (
				<button
					type="button"
					aria-expanded={open}
					aria-controls={id}
					onClick={toggle}
					className="text-xs font-medium text-primary underline-offset-4 hover:underline"
				>
					{open ? "Ringkas" : "Selengkapnya"}
				</button>
			) : null}
		</div>
	);
}

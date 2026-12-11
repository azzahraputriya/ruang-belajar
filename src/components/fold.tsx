// Owns: folding long text people wrote (announcements, posts, comments) to a few lines with a "Selengkapnya" toggle. Not here: the text's own styling (each caller), or long text people are writing (the forms).

import { useEffect, useId, useRef, useState } from "react";
import type * as React from "react";
import { cn } from "#/lib/utils";

// Height, not a line count: the text may be several markdown paragraphs, and line-clamp only
// counts lines inside one block.
const FOLDED = "max-h-48 overflow-hidden";

export function Fold({ children, className }: { children: React.ReactNode; className?: string }) {
	const id = useId();
	const box = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [long, setLong] = useState(false);

	// Measured, not guessed from length: a short text can still run long on a narrow phone. The
	// text is watched too, because it can grow while the box stays at its folded height.
	useEffect(() => {
		const el = box.current;
		const observer = new ResizeObserver(() => {
			if (el) setLong(el.scrollHeight > el.clientHeight + 1);
		});
		if (el) {
			observer.observe(el);
			for (const child of el.children) observer.observe(child);
		}
		return () => observer.disconnect();
	}, []);

	return (
		<div className="grid grid-cols-1 justify-items-start gap-1">
			<div
				id={id}
				ref={box}
				className={cn("w-full", !open && FOLDED, !open && long && "mask-b-from-60%", className)}
			>
				{children}
			</div>
			{long || open ? (
				<button
					type="button"
					aria-expanded={open}
					aria-controls={id}
					onClick={() => setOpen(!open)}
					className="text-xs font-medium text-primary underline-offset-4 hover:underline"
				>
					{open ? "Ringkas" : "Selengkapnya"}
				</button>
			) : null}
		</div>
	);
}

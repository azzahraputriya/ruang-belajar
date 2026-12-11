// Owns: one labelled form input or textarea with its hint and error, wired for screen readers, and the one-line textarea that titles and quiz choices use. Not here: form state or validation (the page that uses it).

import { useLayoutEffect, useRef } from "react";
import type * as React from "react";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { cn } from "#/lib/utils";

type Labelled = { id: string; label: string; hint?: string; error?: string };

// The error replaces the hint, so the field never grows by two lines at once.
const noteOf = ({ hint, error }: Labelled) => error ?? hint;

const controlProps = (field: Labelled) => ({
	id: field.id,
	name: field.id,
	"aria-invalid": field.error ? true : undefined,
	"aria-describedby": noteOf(field) ? `${field.id}-note` : undefined,
});

function Field({ field, children }: { field: Labelled; children: React.ReactNode }) {
	const note = noteOf(field);
	return (
		<div className="grid gap-1.5">
			<Label htmlFor={field.id}>{field.label}</Label>
			{children}
			{note ? (
				<p
					id={`${field.id}-note`}
					className={field.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
				>
					{note}
				</p>
			) : null}
		</div>
	);
}

export function FormField({
	id,
	label,
	hint,
	error,
	...inputProps
}: React.ComponentProps<typeof Input> & Labelled) {
	const field = { id, label, hint, error };
	return (
		<Field field={field}>
			<Input {...controlProps(field)} {...inputProps} />
		</Field>
	);
}

export function TextareaField({
	id,
	label,
	hint,
	error,
	...textareaProps
}: React.ComponentProps<typeof Textarea> & Labelled) {
	const field = { id, label, hint, error };
	return (
		<Field field={field}>
			<Textarea {...controlProps(field)} {...textareaProps} />
		</Field>
	);
}

type LineProps = Omit<
	React.ComponentProps<typeof Textarea>,
	"onChange" | "onKeyDown" | "rows" | "ref"
> & {
	onValueChange: (value: string) => void;
};

// Enter in the middle of IME typing (Chinese, Japanese) picks a word. Safari reports it as
// keyCode 229 with isComposing false, so both are checked.
const isComposing = (e: React.KeyboardEvent) =>
	e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;

// One line of text that wraps instead of scrolling sideways, so a long title stays readable while
// it's edited. Enter saves the form as it would in an input, and pasted line breaks become spaces.
// Browsers without field-sizing (older Firefox and Safari) get their height set by hand.
export function LineTextarea({ onValueChange, className, value, ...props }: LineProps) {
	const ref = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el || CSS.supports("field-sizing", "content")) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight + 2}px`;
		// oxlint-disable-next-line react/exhaustive-effect-dependencies -- value is the trigger: new text is when the height must follow.
	}, [value]);
	return (
		<Textarea
			ref={ref}
			rows={1}
			value={value}
			{...props}
			onChange={(e) => onValueChange(e.target.value.replace(/\r?\n/g, " "))}
			onKeyDown={(e) => {
				if (e.key !== "Enter" || isComposing(e)) return;
				e.preventDefault();
				// An input's own Enter does nothing while the save button is disabled. Match that, so
				// a second Enter can't start a second save.
				const form = e.currentTarget.form;
				if (form && !form.querySelector("[type=submit]:disabled")) form.requestSubmit();
			}}
			className={cn("min-h-8 resize-none py-1", className)}
		/>
	);
}

export function LineField({ id, label, hint, error, ...lineProps }: LineProps & Labelled) {
	const field = { id, label, hint, error };
	return (
		<Field field={field}>
			<LineTextarea {...controlProps(field)} {...lineProps} />
		</Field>
	);
}

import type { ComponentProps } from "react";
import type { LinkProps } from "react-router-dom";
import { Link } from "react-router-dom";
import { classNames } from "./classNames";

type ButtonVariant = "primary" | "secondary" | "danger" | "text";

function buttonClassName(
	variant: ButtonVariant,
	block?: boolean,
	className?: string,
) {
	return classNames(
		"button",
		`button-${variant}`,
		block && "button-block",
		className,
	);
}

type ButtonProps = ComponentProps<"button"> & {
	variant?: ButtonVariant;
	/** Stretch to the full width of the container. */
	block?: boolean;
};

export function Button({
	variant = "primary",
	block,
	className,
	type = "button",
	...props
}: ButtonProps) {
	return (
		<button
			type={type}
			className={buttonClassName(variant, block, className)}
			{...props}
		/>
	);
}

/** A router link that looks like a Button. */
export function ButtonLink({
	variant = "text",
	className,
	...props
}: LinkProps & { variant?: ButtonVariant }) {
	return (
		<Link className={buttonClassName(variant, false, className)} {...props} />
	);
}

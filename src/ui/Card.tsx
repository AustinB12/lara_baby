import type { HTMLAttributes, ReactNode } from "react";
import { classNames } from "./classNames";

type CardProps = HTMLAttributes<HTMLElement> & {
	as?: "div" | "section" | "article";
	/** `tinted` is the green surface used for timers and other live controls. */
	tone?: "plain" | "tinted";
	/** Small uppercase caption shown above the content. */
	label?: ReactNode;
};

export function Card({
	as: Tag = "div",
	tone = "plain",
	label,
	className,
	children,
	...props
}: CardProps) {
	return (
		<Tag
			className={classNames(
				"card",
				tone === "tinted" && "card-tinted",
				className,
			)}
			{...props}
		>
			{label && <span className="card-label">{label}</span>}
			{children}
		</Tag>
	);
}

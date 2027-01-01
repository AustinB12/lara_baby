import type { Database, Json } from "../types/database";

type EventRow = Database["public"]["Tables"]["events"]["Row"];
export type BreastSide = "left" | "right";

export function sleepKind(details: Json) {
	return details &&
		typeof details === "object" &&
		!Array.isArray(details) &&
		details.kind === "night"
		? "Night sleep"
		: "Nap";
}

export function timerElapsedMs(event: EventRow, now: number) {
	const end = event.ended_at ? Date.parse(event.ended_at) : now;
	if (event.type !== "feeding")
		return Math.max(0, end - Date.parse(event.occurred_at));

	const details = event.details;
	if (
		!details ||
		typeof details !== "object" ||
		Array.isArray(details) ||
		!Array.isArray(details.segments)
	)
		return NaN;

	return details.segments.reduce<number>((total, segment) => {
		if (
			!segment ||
			typeof segment !== "object" ||
			Array.isArray(segment) ||
			typeof segment.started_at !== "string"
		)
			return NaN;

		const segmentEnd =
			typeof segment.ended_at === "string" ? Date.parse(segment.ended_at) : end;
		return total + Math.max(0, segmentEnd - Date.parse(segment.started_at));
	}, 0);
}

export function feedingSideTotalsMs(event: EventRow, now: number) {
	const totals: Record<BreastSide, number> = { left: 0, right: 0 };
	const details = event.details;
	if (
		!details ||
		typeof details !== "object" ||
		Array.isArray(details) ||
		!Array.isArray(details.segments)
	)
		return totals;

	const end = event.ended_at ? Date.parse(event.ended_at) : now;
	for (const segment of details.segments) {
		if (
			!segment ||
			typeof segment !== "object" ||
			Array.isArray(segment) ||
			(segment.side !== "left" && segment.side !== "right") ||
			typeof segment.started_at !== "string"
		)
			continue;
		const segmentEnd =
			typeof segment.ended_at === "string" ? Date.parse(segment.ended_at) : end;
		totals[segment.side] += Math.max(
			0,
			segmentEnd - Date.parse(segment.started_at),
		);
	}
	return totals;
}

export function lastBreastSide(event: EventRow): BreastSide | null {
	const details = event.details;
	if (
		details &&
		typeof details === "object" &&
		!Array.isArray(details) &&
		Array.isArray(details.segments)
	) {
		for (let index = details.segments.length - 1; index >= 0; index -= 1) {
			const segment = details.segments[index];
			if (
				segment &&
				typeof segment === "object" &&
				!Array.isArray(segment) &&
				(segment.side === "left" || segment.side === "right")
			)
				return segment.side;
		}
	}
	if (
		details &&
		typeof details === "object" &&
		!Array.isArray(details) &&
		(details.side === "left" || details.side === "right")
	)
		return details.side;
	return null;
}

export function formatTimerDuration(milliseconds: number) {
	if (!Number.isFinite(milliseconds)) return "Elapsed time unavailable";

	const seconds = Math.floor(milliseconds / 1000);
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor(seconds / 60) % 60;
	return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m ${seconds % 60}s`;
}

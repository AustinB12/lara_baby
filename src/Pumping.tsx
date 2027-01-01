import type { SubmitEvent } from "react";
import {
	useCallback,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from "react";
import { elapsedSince } from "./lib/dates";
import type { BottleUnit } from "./lib/preferences";
import {
	convertVolumeToMl,
	formatVolumeMl,
	ML_PER_OUNCE,
	readBottleUnit,
} from "./lib/preferences";
import { supabase } from "./lib/supabase";
import { formatTimerDuration } from "./lib/timers";
import type { Database, PumpSide } from "./types/database";
import { ActivityCard } from "./ui/ActivityCard";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { Field } from "./ui/Field";
import { SectionHeading } from "./ui/SectionHeading";

type PumpingSide = Database["public"]["Tables"]["pumping_sides"]["Row"];
type StartSide = PumpSide | "both";
type WriteResult = { message: string; error?: boolean };

const SIDES = ["left", "right"] as const;
const HISTORY_PAGE_SIZE = 8;
const TOTAL_PAGE_SIZE = 500;
const sideLabel = { left: "Left", right: "Right" };
const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const formatDay = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
});
const formatDayWithYear = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
});

function localDayBounds() {
	const start = new Date();
	start.setHours(0, 0, 0, 0);
	const end = new Date(start);
	end.setDate(end.getDate() + 1);
	return { start, end };
}

function formatEnd(timestamp: string) {
	const date = new Date(timestamp);
	const day = new Date(date);
	day.setHours(0, 0, 0, 0);
	const today = localDayBounds().start;
	// Rounding absorbs the 23- and 25-hour days around daylight saving changes.
	const daysAgo = Math.round((today.getTime() - day.getTime()) / 86_400_000);
	const time = formatTime.format(date);
	if (daysAgo === 0) return `Today ${time}`;
	if (daysAgo === 1) return `Yesterday ${time}`;
	const sameYear = date.getFullYear() === today.getFullYear();
	return `${(sameYear ? formatDay : formatDayWithYear).format(date)}, ${time}`;
}

function AmountForm({
	row,
	disabled,
	onSave,
}: {
	row: PumpingSide;
	disabled: boolean;
	onSave: (amount?: number) => void;
}) {
	const stopping = row.ended_at === null;
	const [unit] = useState<BottleUnit>(() => readBottleUnit());
	const [input, setInput] = useState(
		row.amount_ml === null
			? ""
			: String(
					Number(
						(unit === "oz"
							? row.amount_ml / ML_PER_OUNCE
							: row.amount_ml
						).toFixed(1),
					),
				),
	);
	const [error, setError] = useState("");

	function submit(event: SubmitEvent) {
		event.preventDefault();
		const enteredAmount = input === "" ? undefined : Number(input);
		const amount =
			enteredAmount === undefined
				? undefined
				: convertVolumeToMl(enteredAmount, unit);
		if (
			(amount === undefined && !stopping) ||
			(amount !== undefined && (!Number.isFinite(amount) || amount < 0))
		) {
			setError(`Enter an amount of 0 ${unit} or more.`);
			return;
		}
		setError("");
		onSave(amount);
	}

	return (
		<form className="pumping-amount" onSubmit={submit}>
			<Field
				label={`${sideLabel[row.side]} amount (${unit})${stopping ? ", optional" : ""}`}
			>
				<input
					type="number"
					min="0"
					step="any"
					inputMode="decimal"
					required={!stopping}
					value={input}
					disabled={disabled}
					onChange={(event) => {
						setInput(event.target.value);
						setError("");
					}}
				/>
			</Field>
			<Button type="submit" disabled={disabled}>
				{stopping ? `Stop ${row.side}` : "Save amount"}
			</Button>
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
		</form>
	);
}

export default function Pumping({
	parentId,
	variant = "card",
	now: clockNow = 0,
}: {
	parentId: string;
	variant?: "card" | "page";
	/** The app's minute clock, which keeps "ago" text current while nothing is running. */
	now?: number;
}) {
	const [controlsOpen, setControlsOpen] = useState(false);
	const [snapshot, setSnapshot] = useState<{
		active: PumpingSide[];
		history: (PumpingSide & { ended_at: string })[];
		totalMl: number;
		hasOlder: boolean;
		page: number;
	} | null>(null);
	const [page, setPage] = useState(0);
	const [readError, setReadError] = useState("");
	const [feedback, setFeedback] = useState<WriteResult | null>(null);
	const [pending, setPending] = useState(false);
	const [now, setNow] = useState(Date.now);
	const request = useRef(0);
	const writing = useRef(false);
	const startAttempt = useRef<{ id: string; side: StartSide } | null>(null);

	const refresh = useCallback(
		async (historyPage: number) => {
			if (!supabase) return;
			const client = supabase;
			const version = ++request.current;
			const { start, end } = localDayBounds();

			async function readTotal() {
				let totalMl = 0;
				for (let offset = 0; ; offset += TOTAL_PAGE_SIZE) {
					const { data, error } = await client
						.from("pumping_sides")
						.select("amount_ml")
						.eq("parent_id", parentId)
						.gte("ended_at", start.toISOString())
						.lt("ended_at", end.toISOString())
						.order("ended_at")
						.order("session_id")
						.order("side")
						.range(offset, offset + TOTAL_PAGE_SIZE - 1);
					if (error) return { error, totalMl: null };
					for (const row of data) totalMl += row.amount_ml ?? 0;
					if (data.length < TOTAL_PAGE_SIZE) return { error: null, totalMl };
				}
			}

			const [active, history, total] = await Promise.all([
				client
					.from("pumping_sides")
					.select("*")
					.eq("parent_id", parentId)
					.is("ended_at", null),
				client
					.from("pumping_sides")
					.select("*")
					.eq("parent_id", parentId)
					.not("ended_at", "is", null)
					.order("ended_at", { ascending: false })
					.order("session_id")
					.order("side")
					.range(
						historyPage * HISTORY_PAGE_SIZE,
						(historyPage + 1) * HISTORY_PAGE_SIZE,
					),
				readTotal(),
			]);
			if (version !== request.current) return;

			if (active.error || history.error || total.error) {
				setReadError(
					(active.error ?? history.error ?? total.error)?.message ??
						"Could not load pumping sessions.",
				);
				return;
			}

			const attempt = startAttempt.current;
			if (attempt) {
				const requested = attempt.side === "both" ? SIDES : [attempt.side];
				const confirmed = requested.every(
					(side) =>
						active.data.some((row) => row.side === side) ||
						history.data.some(
							(row) => row.side === side && row.session_id === attempt.id,
						),
				);
				if (confirmed) startAttempt.current = null;
			}

			setNow(Date.now());
			setReadError("");
			setSnapshot({
				active: active.data,
				history: history.data
					.slice(0, HISTORY_PAGE_SIZE)
					.filter(
						(row): row is PumpingSide & { ended_at: string } =>
							row.ended_at !== null,
					),
				totalMl: total.totalMl,
				hasOlder: history.data.length > HISTORY_PAGE_SIZE,
				page: historyPage,
			});
		},
		[parentId],
	);

	const syncCurrentPage = useEffectEvent(() => void refresh(page));
	useEffect(() => {
		void refresh(page);
	}, [page, refresh]);

	useEffect(() => {
		if (!supabase) return;
		const client = supabase;
		let active = true;
		let midnight: number;
		const sync = () => {
			if (active) syncCurrentPage();
		};
		function scheduleMidnight() {
			window.clearTimeout(midnight);
			midnight = window.setTimeout(() => {
				scheduleMidnight();
			}, localDayBounds().end.getTime() - Date.now());
		}
		function foreground() {
			if (document.visibilityState === "visible") {
				sync();
				scheduleMidnight();
			}
		}

		sync();
		scheduleMidnight();
		const channel = client
			.channel(`pumping:${parentId}`)
			.on(
				"postgres_changes",
				{
					event: "*",
					schema: "public",
					table: "pumping_sides",
					filter: `parent_id=eq.${parentId}`,
				},
				sync,
			)
			.subscribe((status) => {
				if (status === "SUBSCRIBED") sync();
			});
		window.addEventListener("online", sync);
		document.addEventListener("visibilitychange", foreground);
		return () => {
			active = false;
			request.current += 1;
			window.clearTimeout(midnight);
			window.removeEventListener("online", sync);
			document.removeEventListener("visibilitychange", foreground);
			void client.removeChannel(channel);
		};
	}, [parentId]);

	const ticking = Boolean(snapshot?.active.length);
	useEffect(() => {
		if (!ticking) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [ticking]);

	async function write(
		action: (client: NonNullable<typeof supabase>) => Promise<WriteResult>,
	) {
		if (!supabase || writing.current) return;
		writing.current = true;
		setPending(true);
		setFeedback(null);
		try {
			setFeedback(await action(supabase));
			await refresh(page);
		} finally {
			writing.current = false;
			setPending(false);
		}
	}

	function start(side: StartSide) {
		// Keep the controls in place once these timers stop.
		setControlsOpen(true);
		void write(async (client) => {
			const attempt =
				startAttempt.current?.side === side
					? startAttempt.current
					: { id: crypto.randomUUID(), side };
			startAttempt.current = attempt;
			const { data, error } = await client.rpc("start_pumping", {
				p_session_id: attempt.id,
				p_side: side,
			});
			if (error)
				return {
					message: `Could not confirm pumping started: ${error.message}`,
					error: true,
				};
			startAttempt.current = null;
			return data.length === (side === "both" ? 2 : 1)
				? {
						message: data.every((row) => row.ended_at === null)
							? "Pumping timers are running."
							: "The saved pumping session already ended.",
					}
				: {
						message:
							"A pumping timer changed on another device. Check the current timers.",
					};
		});
	}

	function stop(row: PumpingSide, amount?: number) {
		void write(async (client) => {
			const { error } = await client
				.rpc("stop_pumping_side", {
					p_session_id: row.session_id,
					p_side: row.side,
					...(amount !== undefined && { p_amount_ml: amount }),
				})
				.single<PumpingSide>();
			if (error?.code === "40001")
				return { message: `${sideLabel[row.side]} is no longer pumping.` };
			if (error)
				return {
					message: `Could not confirm ${row.side} stopped: ${error.message}`,
					error: true,
				};
			return { message: `${sideLabel[row.side]} stopped.` };
		});
	}

	function saveAmount(row: PumpingSide, amount: number) {
		void write(async (client) => {
			const update = client
				.from("pumping_sides")
				.update({ amount_ml: amount })
				.eq("parent_id", parentId)
				.eq("session_id", row.session_id)
				.eq("side", row.side)
				.not("ended_at", "is", null);
			const { error } = await (row.amount_ml === null
				? update.is("amount_ml", null)
				: update.eq("amount_ml", row.amount_ml)
			)
				.select("amount_ml")
				.single();
			if (error?.code === "PGRST116")
				return {
					message:
						"This amount changed. Check the saved value before editing again.",
					error: true,
				};
			if (error)
				return {
					message: `Could not confirm the amount was saved: ${error.message}`,
					error: true,
				};
			return { message: "Amount saved." };
		});
	}

	const missing = SIDES.filter(
		(side) => !snapshot?.active.some((row) => row.side === side),
	);
	const blocked = pending || Boolean(readError) || snapshot?.page !== page;

	const isPage = variant === "page";
	const totalVolume = formatVolumeMl(snapshot?.totalMl ?? 0);
	const todayTotal =
		snapshot && !readError
			? `${totalVolume.amount} ${totalVolume.unit} today`
			: null;
	const running = SIDES.flatMap((side) => {
		const row = snapshot?.active.find((item) => item.side === side);
		return row
			? [
					`${sideLabel[side]} ${formatTimerDuration(Math.max(0, now - Date.parse(row.started_at)))}`,
				]
			: [];
	});

	const messages = (
		<>
			{isPage && !snapshot && !readError && (
				<p className="muted" role="status">
					Loading pumping sessions...
				</p>
			)}
			{readError && (
				<p className="error" role="alert">
					Could not refresh pumping: {readError}{" "}
					<Button
						variant="text"
						disabled={pending}
						onClick={() => void refresh(page)}
					>
						Retry
					</Button>
				</p>
			)}
			{pending && (
				<p className="muted" role="status">
					Saving pumping update...
				</p>
			)}
			{feedback && (
				<p
					role={feedback.error ? "alert" : "status"}
					className={feedback.error ? "error" : "muted"}
				>
					{feedback.message}
				</p>
			)}
		</>
	);
	const controls = snapshot && (
		<>
			{SIDES.map((side) => {
				const row = snapshot.active.find((item) => item.side === side);
				return (
					<Card tone="tinted" className="timer-banner" key={side}>
						<div>
							<strong>{sideLabel[side]}</strong>
							<span className="timer-duration">
								{row
									? formatTimerDuration(
											Math.max(0, now - Date.parse(row.started_at)),
										)
									: "Not pumping"}
							</span>
						</div>
						{row ? (
							<AmountForm
								key={row.session_id}
								row={row}
								disabled={blocked}
								onSave={(amount) => stop(row, amount)}
							/>
						) : (
							<Button disabled={blocked} onClick={() => start(side)}>
								Start {side}
							</Button>
						)}
					</Card>
				);
			})}
			<Button
				className="pumping-both"
				disabled={blocked || missing.length === 0}
				onClick={() => {
					if (missing.length) start(missing.length === 2 ? "both" : missing[0]);
				}}
			>
				Start both
			</Button>
			{isPage && snapshot.history.length === 0 && page === 0 && (
				<p className="muted">No finished pumping sessions yet.</p>
			)}
			{isPage && snapshot.history.length > 0 && (
				<section aria-labelledby="pumping-history-heading">
					<h2 id="pumping-history-heading">History</h2>
					<ul className="timeline">
						{snapshot.history.map((row) => (
							<li
								key={`${row.session_id}:${row.side}`}
								className="pumping-history-row"
							>
								<details>
									<summary>
										{sideLabel[row.side]} · {formatEnd(row.ended_at)} ·{" "}
										{row.amount_ml === null
											? "Add amount"
											: (() => {
													const volume = formatVolumeMl(row.amount_ml);
													return `${volume.amount} ${volume.unit}`;
												})()}
									</summary>
									<AmountForm
										key={row.amount_ml}
										row={row}
										disabled={blocked}
										onSave={(amount) => {
											if (amount !== undefined) saveAmount(row, amount);
										}}
									/>
								</details>
							</li>
						))}
					</ul>
					{(page > 0 || snapshot.hasOlder) && (
						<nav aria-label="Pumping history pages" className="pumping-pages">
							<Button
								variant="text"
								disabled={blocked || page === 0}
								onClick={() => setPage(page - 1)}
							>
								Newer
							</Button>
							<Button
								variant="text"
								disabled={blocked || !snapshot.hasOlder}
								onClick={() => setPage(page + 1)}
							>
								Older
							</Button>
						</nav>
					)}
				</section>
			)}
		</>
	);

	if (isPage) {
		return (
			<section
				className="timer-panel pumping-panel"
				aria-labelledby="pumping-heading"
			>
				<SectionHeading
					id="pumping-heading"
					title="Pumping"
					detail={todayTotal}
					level={1}
				/>
				{messages}
				{controls}
			</section>
		);
	}

	const lastEnded = snapshot?.history[0]?.ended_at;
	const showControls = running.length > 0 || controlsOpen;
	const hasMessages = Boolean(readError || pending || feedback);
	return (
		<ActivityCard
			type="pumping"
			title="Pump"
			loading={!snapshot && !readError}
			status={
				running.length > 0
					? { title: "Pumping", detail: running.join(" · ") }
					: lastEnded
						? {
								title: "Last pumped",
								detail: elapsedSince(lastEnded, Math.max(now, clockNow)),
							}
						: { title: snapshot ? "No pumping yet" : "Not available" }
			}
			value={
				snapshot && snapshot.totalMl > 0
					? { amount: totalVolume.amount, unit: `${totalVolume.unit} today` }
					: null
			}
			// While a side is running the controls are already showing.
			add={
				running.length > 0
					? undefined
					: {
							label: "Pumping timers",
							onClick: () => setControlsOpen(!controlsOpen),
							expanded: showControls,
						}
			}
			more={{ label: "pumping", to: "/pumping" }}
		>
			{(showControls || hasMessages) && (
				<div className="timer-panel pumping-panel">
					{messages}
					{showControls && controls}
				</div>
			)}
		</ActivityCard>
	);
}

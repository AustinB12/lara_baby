import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

export function EventPhotos({
	paths,
	className = "",
}: {
	paths: string[];
	className?: string;
}) {
	const [photos, setPhotos] = useState<Record<string, string>>({});
	const [failed, setFailed] = useState<string[]>([]);

	useEffect(() => {
		let active = true;
		async function loadPhotos() {
			if (!supabase) return;
			const storage = supabase.storage.from("event-photos");
			const entries = await Promise.all(
				paths.map(async (path) => {
					const { data, error } = await storage.createSignedUrl(path, 300);
					return {
						path,
						url: data?.signedUrl ?? "",
						failed: Boolean(error || !data?.signedUrl),
					};
				}),
			);
			if (!active) return;
			setPhotos(
				Object.fromEntries(
					entries
						.filter((entry) => entry.url)
						.map((entry) => [entry.path, entry.url]),
				),
			);
			setFailed(
				entries.filter((entry) => entry.failed).map((entry) => entry.path),
			);
		}
		setPhotos({});
		setFailed([]);
		if (paths.length > 0) void loadPhotos();
		return () => {
			active = false;
		};
	}, [paths]);

	if (paths.length === 0) return null;
	return (
		<div className={`event-photos ${className}`}>
			{paths.map((path) =>
				photos[path] ? (
					<a key={path} href={photos[path]} target="_blank" rel="noreferrer">
						<img src={photos[path]} alt="Diaper record attachment" />
					</a>
				) : failed.includes(path) ? (
					<span className="muted" key={path}>
						Photo unavailable
					</span>
				) : (
					<span
						className="skeleton event-photo-skeleton"
						key={path}
						aria-hidden="true"
					/>
				),
			)}
		</div>
	);
}

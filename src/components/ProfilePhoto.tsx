import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";

const BUCKET = "avatars";
const FORMATS = ["image/jpeg", "image/png", "image/webp"];
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const PHOTO_SIZE = 512;

async function preparePhoto(file: File) {
	if (!FORMATS.includes(file.type))
		throw new Error("Choose a JPEG, PNG, or WebP photo.");
	if (file.size > MAX_SOURCE_BYTES)
		throw new Error("Choose a photo no larger than 20 MB.");

	const image = await createImageBitmap(file).catch(() => {
		throw new Error(
			"This photo could not be opened. Try another JPEG, PNG, or WebP.",
		);
	});
	try {
		const canvas = document.createElement("canvas");
		const crop = Math.min(image.width, image.height);
		canvas.width = canvas.height = Math.min(crop, PHOTO_SIZE);
		const context = canvas.getContext("2d");
		if (!context)
			throw new Error("Could not prepare the photo on this device.");
		context.fillStyle = "#fff";
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(
			image,
			(image.width - crop) / 2,
			(image.height - crop) / 2,
			crop,
			crop,
			0,
			0,
			canvas.width,
			canvas.height,
		);
		return await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob(
				(blob) => {
					if (blob?.type === "image/jpeg") resolve(blob);
					else reject(new Error("Could not save this photo as a JPEG."));
				},
				"image/jpeg",
				0.88,
			);
		});
	} finally {
		image.close();
	}
}

export function ProfilePhoto({
	userId,
	displayName,
	initialPath,
}: {
	userId: string;
	displayName: string;
	initialPath: string | null;
}) {
	const [path, setPath] = useState(initialPath);
	const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
	const [signedPhoto, setSignedPhoto] = useState<{
		path: string;
		url: string;
	} | null>(null);
	const [loadErrorPath, setLoadErrorPath] = useState<string | null>(null);
	const [failedUrl, setFailedUrl] = useState<string | null>(null);
	const [busy, setBusy] = useState("");
	const [feedback, setFeedback] = useState<{
		message: string;
		error?: boolean;
	} | null>(null);
	const working = useRef(false);
	const previewUrl = useRef<string | null>(null);
	const mounted = useRef(false);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
		};
	}, []);

	useEffect(() => {
		if (!path || !supabase) return;
		const storage = supabase.storage.from(BUCKET);
		let active = true;
		void storage
			.createSignedUrl(path, 300)
			.then(({ data, error }) => {
				if (!active) return;
				if (error || !data?.signedUrl) setLoadErrorPath(path);
				else setSignedPhoto({ path, url: data.signedUrl });
			})
			.catch((cause) => {
				console.error("Could not load the profile photo.", cause);
				if (active) setLoadErrorPath(path);
			});
		return () => {
			active = false;
		};
	}, [path]);

	function clearPreview() {
		if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
		previewUrl.current = null;
		setPhoto(null);
	}

	async function selectPhoto(file: File) {
		if (working.current) return;
		working.current = true;
		clearPreview();
		setFeedback(null);
		setBusy("Preparing photo...");
		try {
			const blob = await preparePhoto(file);
			if (mounted.current) {
				const url = URL.createObjectURL(blob);
				previewUrl.current = url;
				setPhoto({ blob, url });
			}
		} catch (cause) {
			setFeedback({
				error: true,
				message:
					cause instanceof Error
						? cause.message
						: "Could not prepare this photo.",
			});
		} finally {
			working.current = false;
			setBusy("");
		}
	}

	async function changePhoto(blob: Blob | null) {
		if (working.current) return;
		if (!supabase) {
			setFeedback({
				error: true,
				message: "The app is not connected to Supabase.",
			});
			return;
		}

		working.current = true;
		setFeedback(null);
		setBusy(blob ? "Saving photo..." : "Removing photo...");
		const storage = supabase.storage.from(BUCKET);
		let uncertain = false;
		try {
			const nextPath = blob ? `${userId}/${crypto.randomUUID()}.jpg` : null;
			if (blob && nextPath) {
				const { error } = await storage.upload(nextPath, blob, {
					contentType: blob.type,
				});
				if (error)
					throw new Error(`Could not upload the photo: ${error.message}`);
			}

			const update = supabase
				.from("profiles")
				.update({ avatar_path: nextPath })
				.eq("id", userId);
			// Avoid replacing or deleting a photo that another device has just changed.
			uncertain = true;
			const result = await (path
				? update.eq("avatar_path", path)
				: update.is("avatar_path", null)
			)
				.select("avatar_path")
				.maybeSingle();
			uncertain = Boolean(
				result.error && (result.status === 0 || result.status >= 500),
			);
			if (result.error || !result.data) {
				const problem = result.error
					? `Could not save the photo change: ${result.error.message}`
					: "Your profile photo changed elsewhere. Reopen Profile before trying again.";
				if (!uncertain && nextPath) {
					const cleanup = await storage.remove([nextPath]);
					if (cleanup.error)
						throw new Error(
							`${problem} The unused upload could not be deleted.`,
						);
				}
				throw new Error(problem);
			}

			setPath(result.data.avatar_path);
			clearPreview();
			const success = blob ? "Profile photo saved." : "Profile photo removed.";
			if (path) {
				try {
					const cleanup = await storage.remove([path]);
					if (cleanup.error) throw cleanup.error;
				} catch (cause) {
					console.error("Could not delete the previous profile photo.", cause);
					setFeedback({
						error: true,
						message: `${success} The previous file could not be deleted from Storage.`,
					});
					return;
				}
			}
			setFeedback({ message: success });
		} catch (cause) {
			setFeedback({
				error: true,
				message: uncertain
					? "Could not confirm the photo change. Reopen Profile before trying again."
					: cause instanceof Error
						? cause.message
						: "Could not change your profile photo.",
			});
		} finally {
			working.current = false;
			setBusy("");
		}
	}

	const url =
		photo?.url ?? (signedPhoto?.path === path ? signedPhoto?.url : null);
	const initials = displayName
		.trim()
		.split(/\s+/)
		.slice(0, 2)
		.map((word) => Array.from(word)[0] ?? "")
		.join("")
		.toLocaleUpperCase();

	return (
		<div className="profile-photo">
			{url && url !== failedUrl ? (
				<img
					className="profile-avatar"
					src={url}
					alt={photo ? "Profile photo preview" : "Your profile photo"}
					onError={() => setFailedUrl(url)}
				/>
			) : (
				<div className="profile-avatar" aria-hidden="true">
					{initials}
				</div>
			)}
			{!photo &&
				path &&
				(loadErrorPath === path || (url && url === failedUrl)) && (
					<p className="muted" role="status">
						Your photo could not be loaded.
					</p>
				)}
			<Field label="Choose a profile photo">
				<input
					type="file"
					accept={FORMATS.join(",")}
					disabled={Boolean(busy)}
					onChange={(event) => {
						const file = event.currentTarget.files?.[0];
						event.currentTarget.value = "";
						if (file) void selectPhoto(file);
					}}
				/>
			</Field>
			<div className="profile-photo-actions">
				{photo && (
					<>
						<Button
							disabled={Boolean(busy)}
							onClick={() => void changePhoto(photo.blob)}
						>
							Save photo
						</Button>
						<Button
							variant="secondary"
							disabled={Boolean(busy)}
							onClick={() => {
								clearPreview();
								setFeedback(null);
							}}
						>
							Cancel preview
						</Button>
					</>
				)}
				{path && !photo && (
					<Button
						variant="secondary"
						disabled={Boolean(busy)}
						onClick={() => void changePhoto(null)}
					>
						Remove photo
					</Button>
				)}
			</div>
			<p className="muted" role="status">
				{busy || (!feedback?.error && feedback?.message)}
			</p>
			{feedback?.error && (
				<p className="error" role="alert">
					{feedback.message}
				</p>
			)}
		</div>
	);
}

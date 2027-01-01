import { useEffect, useState } from "react";
import { ChangePassword } from "../ChangePassword";
import { ProfilePhoto } from "../components/ProfilePhoto";
import { supabase } from "../lib/supabase";
import type { Database } from "../types/database";
import { ButtonLink } from "../ui/Button";
import { Card } from "../ui/Card";

export function Profile({ userId, email }: { userId: string; email?: string }) {
	const [profile, setProfile] = useState<Pick<
		Database["public"]["Tables"]["profiles"]["Row"],
		"display_name" | "avatar_path"
	> | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	useEffect(() => {
		let active = true;
		async function loadProfile() {
			if (!supabase) return;
			const { data, error: profileError } = await supabase
				.from("profiles")
				.select("display_name, avatar_path")
				.eq("id", userId)
				.maybeSingle();
			if (!active) return;
			if (profileError) setError(profileError.message);
			else if (data) setProfile(data);
			else setError("Your profile is not available.");
			setLoading(false);
		}
		void loadProfile();
		return () => {
			active = false;
		};
	}, [userId]);

	return (
		<main className="app-shell">
			<header className="app-header">
				<ButtonLink to="/">Back to dashboard</ButtonLink>
			</header>
			<h1>Profile</h1>
			<Card as="section" className="profile-card" aria-label="Profile details">
				<span>Name</span>
				{loading && (
					<p className="muted" role="status">
						Loading profile...
					</p>
				)}
				{!loading && error && (
					<p className="error" role="alert">
						{error}
					</p>
				)}
				{profile && (
					<>
						<strong>{profile.display_name}</strong>
						<ProfilePhoto
							userId={userId}
							displayName={profile.display_name}
							initialPath={profile.avatar_path}
						/>
					</>
				)}
			</Card>
			{email && <ChangePassword email={email} />}
		</main>
	);
}

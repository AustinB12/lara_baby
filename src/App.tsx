import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { pumpingEnabled } from "./lib/features";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import { Dashboard, TABS } from "./pages/Dashboard";
import { Login } from "./pages/Login";
import { Profile } from "./pages/Profile";
import { PumpingPage } from "./pages/PumpingPage";
import { Settings } from "./pages/Settings";
import { BottomNav } from "./ui/BottomNav";

function ConfigurationError() {
	return (
		<main className="auth-shell">
			<section className="auth-card">
				<p className="eyebrow">Setup required</p>
				<h1>Connect Supabase</h1>
				<p className="muted">
					Add <code>VITE_SUPABASE_URL</code> and{" "}
					<code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to <code>.env.local</code>.
				</p>
				<p className="error">
					Never add the service role key to this frontend.
				</p>
			</section>
		</main>
	);
}

export default function App() {
	const [session, setSession] = useState<Session | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		if (!supabase) {
			setLoading(false);
			return;
		}
		supabase.auth.getSession().then(({ data }) => {
			setSession(data.session);
			setLoading(false);
		});
		const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
			setSession(nextSession);
			setLoading(false);
		});
		return () => data.subscription.unsubscribe();
	}, []);

	if (!isSupabaseConfigured) return <ConfigurationError />;
	if (loading)
		return (
			<main className="auth-shell">
				<p role="status">Loading...</p>
			</main>
		);

	return (
		<>
			<Routes>
				<Route
					path="/login"
					element={session ? <Navigate to="/" replace /> : <Login />}
				/>
				<Route
					element={
						session ? (
							<Dashboard key={session.user.id} session={session} />
						) : (
							<Navigate to="/login" replace />
						)
					}
				>
					{Object.keys(TABS).map((path) => (
						<Route key={path} path={path} element={null} />
					))}
				</Route>
				<Route
					path="/settings"
					element={
						session ? (
							<Settings key={session.user.id} userId={session.user.id} />
						) : (
							<Navigate to="/login" replace />
						)
					}
				/>
				<Route
					path="/profile"
					element={
						session ? (
							<Profile
								key={session.user.id}
								userId={session.user.id}
								email={session.user.email}
							/>
						) : (
							<Navigate to="/login" replace />
						)
					}
				/>
				<Route
					path="/pumping"
					element={
						!session ? (
							<Navigate to="/login" replace />
						) : pumpingEnabled ? (
							<PumpingPage userId={session.user.id} />
						) : (
							<Navigate to="/" replace />
						)
					}
				/>
				<Route
					path="*"
					element={<Navigate to={session ? "/" : "/login"} replace />}
				/>
			</Routes>
			{session && <BottomNav />}
		</>
	);
}

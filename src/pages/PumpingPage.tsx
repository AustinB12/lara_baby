import { lazy, Suspense } from "react";
import { ButtonLink } from "../ui/Button";

const Pumping = lazy(() => import("../Pumping"));

export function PumpingPage({ userId }: { userId: string }) {
	return (
		<main className="app-shell">
			<header className="app-header">
				<ButtonLink to="/">Back to dashboard</ButtonLink>
			</header>
			<Suspense
				fallback={
					<p className="muted" role="status">
						Loading pumping...
					</p>
				}
			>
				<Pumping key={userId} parentId={userId} variant="page" />
			</Suspense>
		</main>
	);
}

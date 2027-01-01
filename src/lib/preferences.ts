export type BottleUnit = "mL" | "oz";
export type ActivityCardId =
	"sleep" | "feeding" | "pumping" | "diaper" | "medication" | "solid";

export type ActivityVisibility = Record<ActivityCardId, boolean>;

export const ACTIVITY_CARD_IDS: ActivityCardId[] = [
	"sleep",
	"feeding",
	"pumping",
	"diaper",
	"medication",
	"solid",
];

export const ML_PER_OUNCE = 29.5735;

export function readBottleUnit(): BottleUnit {
	try {
		return localStorage.getItem("bottle-unit") === "oz" ? "oz" : "mL";
	} catch {
		return "mL";
	}
}

export function saveBottleUnit(unit: BottleUnit) {
	localStorage.setItem("bottle-unit", unit);
}

export function formatVolumeMl(amountMl: number, unit = readBottleUnit()) {
	const amount = unit === "oz" ? amountMl / ML_PER_OUNCE : amountMl;
	return {
		amount: new Intl.NumberFormat(undefined, {
			maximumFractionDigits: 1,
		}).format(amount),
		unit,
	};
}

export function convertVolumeToMl(amount: number, unit: BottleUnit) {
	return unit === "oz" ? amount * ML_PER_OUNCE : amount;
}

function visibilityKey(userId: string) {
	return `activity-visibility:${userId}`;
}

export function readActivityVisibility(userId: string): ActivityVisibility {
	const defaults = Object.fromEntries(
		ACTIVITY_CARD_IDS.map((id) => [id, true]),
	) as ActivityVisibility;
	try {
		const oldPumpingPreference = localStorage.getItem(`show-pumping:${userId}`);
		if (oldPumpingPreference === "false") defaults.pumping = false;
		const saved = JSON.parse(
			localStorage.getItem(visibilityKey(userId)) ?? "{}",
		) as Partial<ActivityVisibility>;
		for (const id of ACTIVITY_CARD_IDS) {
			if (typeof saved[id] === "boolean") defaults[id] = saved[id];
		}
	} catch (error) {
		console.warn("Could not read dashboard visibility preferences.", error);
	}
	return defaults;
}

export function saveActivityVisibility(
	userId: string,
	visibility: ActivityVisibility,
) {
	localStorage.setItem(visibilityKey(userId), JSON.stringify(visibility));
}

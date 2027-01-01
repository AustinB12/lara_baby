const env = import.meta.env;

export const sleepTrackingEnabled = env.VITE_ENABLE_SLEEP_TIMERS === "true";
export const sleepTimersEnabled =
	sleepTrackingEnabled || env.VITE_ENABLE_SHARED_TIMERS === "true";
export const pumpingEnabled = env.VITE_ENABLE_PUMPING === "true";
export const solidFoodsEnabled = env.VITE_ENABLE_SOLID_FOODS === "true";

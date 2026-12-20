/** 45 → "45 min"; 90 → "1 h 30 min"; 1440 → "1 dia". */
export function serviceDuration(minutes: number | null | undefined): string | null {
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1) return null;
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60), rest = minutes % 60;
  return [days ? `${days} ${days === 1 ? "dia" : "dias"}` : "", hours ? `${hours} h` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ");
}

import { localDay } from './activity.mjs';

export const MAX_SESSIONS = 8; // the screen lists a few; the rest still counts as "waiting for you"

// Body posted to the Home Assistant webhook. `state` becomes the sensor state: sessions working now.
export function buildPayload({ label, version, sessions, today, status, now = new Date() }) {
  const list = sessions.slice(0, MAX_SESSIONS);
  return {
    state: list.filter((s) => s.state === 'working').length,
    machine: label,
    version,
    sessions: list,
    today: { ...today, day: localDay(now) },
    status,
  };
}

// What the page does for the web app (nsh.json's `web.host`): the browser calls behind `web/nsh-extra.ts`. Each answers
// `{ value }`, or `{ code, message }` with the code `nsh-extra` gives that failure.

const UNAVAILABLE = "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM";
const failure = (code, error) => ({ code, message: String(error?.message ?? error) });

/** Whether the browser can show its share sheet for `data` here. */
function shares(data) {
  if (typeof globalThis.navigator?.share !== "function") return false;
  return typeof navigator.canShare !== "function" || navigator.canShare(data);
}

async function share({ title, text, url }) {
  const data = Object.fromEntries(Object.entries({ title, text, url }).filter(([, value]) => value));
  if (!shares(data)) return failure(UNAVAILABLE, "This browser has no share sheet for this page.");
  try {
    await navigator.share(data);
    return { value: { action: "shared", target: null } };
  } catch (error) {
    if (error?.name === "AbortError") return { value: { action: "dismissed", target: null } };
    // Not allowed here, or an earlier share's sheet is still open.
    const refused = error?.name === "NotAllowedError" || error?.name === "InvalidStateError";
    return failure(refused ? UNAVAILABLE : "ERR_SHARE_FAILED", error);
  }
}

/** `GeolocationPositionError.code` as `nsh-extra` names it. */
const POSITION_ERRORS = { 1: "EACCES", 2: "ERR_POSITION_UNAVAILABLE", 3: "ETIMEDOUT" };

function locate({ accuracy, timeout }) {
  const geolocation = globalThis.navigator?.geolocation;
  if (!geolocation) return failure(UNAVAILABLE, "This browser gives no position.");
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      ({ coords, timestamp }) => {
        const { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } = coords;
        resolve({ value: { coords: { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed }, timestamp } });
      },
      (error) => resolve(failure(POSITION_ERRORS[error.code] ?? "ERR_POSITION_UNAVAILABLE", error)),
      { enableHighAccuracy: accuracy === "best" || accuracy === "high", ...(timeout ? { timeout } : {}) },
    );
  });
}

// By their exact names: nothing else the app asks for is answered.
const functions = new Map([
  ["memos.canShare", () => ({ value: shares({ text: "share" }) })],
  ["memos.share", share],
  ["memos.canLocate", () => ({ value: !!globalThis.navigator?.geolocation })],
  ["memos.locate", locate],
]);

export function createHost() {
  return {
    call(name, data) {
      const run = functions.get(name);
      if (!run) throw new Error(`The page has no ${name}.`);
      return run(data ?? {});
    },
  };
}

// The minute the app reads relative times against ("5m ago"), so they age while the app stays open.

import { signal } from "nsh";

const minute = signal(Date.now());
setInterval(() => minute.set(Date.now()), 60_000);

/** Now, to the minute (tracked): a binding that reads it runs again each minute. */
export const now = () => minute();

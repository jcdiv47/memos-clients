// The composer's camera and current location (nsh-extra's `camera` and `location`), as the SwiftUI app's "Take
// Photo" and "Current Location". Each is offered only where the platform has it: no camera on a simulator or a
// desktop, no location on Android, Windows or Linux, neither in headless runs.

import { signal } from "nsh";
import { Camera, Location } from "nsh-extra";
import type { MemoLocation } from "../api/types";

const cameraHere = signal(false);
const locationHere = signal(false);
void Camera.available().then(cameraHere.set, () => undefined);
void Location.available().then(locationHere.set, () => undefined);

/** Whether a photo can be taken here (tracked). */
export const canTakePhoto = () => cameraHere();
/** Whether the device's position can be read here (tracked). */
export const canLocate = () => locationHere();

/** A failure worded for the person, with what they can do about it. */
export class CaptureError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

const codeOf = (error: unknown) => (error as { code?: string } | null)?.code;

/** The photo the user takes with the system's camera, as a picked image's file; null when they cancel. */
export async function takePhoto(): Promise<File | null> {
  try {
    const photo = await Camera.takePhoto({ maxDimension: 4096 });
    return photo?.file ?? null;
  } catch (error) {
    if (codeOf(error) === "EACCES") throw new CaptureError("Memos can’t use the camera.", "Allow it in Settings → Memos → Camera.");
    throw new CaptureError("Couldn’t take the photo.");
  }
}

/** Where the device is, as a memo's location: named by its coordinates (NSH has no reverse geocoder). */
export async function currentPlace(): Promise<MemoLocation> {
  try {
    const { coords } = await Location.current({ accuracy: "high", timeout: 20_000 });
    return { placeholder: placeName(coords.latitude, coords.longitude), latitude: coords.latitude, longitude: coords.longitude };
  } catch (error) {
    if (codeOf(error) === "EACCES") {
      throw new CaptureError("Location is off for Memos.", "Allow it in Settings → Privacy & Security → Location Services → Memos.");
    }
    throw new CaptureError("Couldn’t find where you are.", "Check that Location Services are on, then try again.");
  }
}

/** Coordinates as a place's name: four decimals, about eleven metres, as the SwiftUI app writes them. */
export function placeName(latitude: number, longitude: number): string {
  return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
}

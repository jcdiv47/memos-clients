// Who can read a memo, as the app names and draws it.
import type { Visibility } from "../api/types";
import type { IconName } from "../ui";

export const visibilityIcon: Record<Visibility, IconName> = {
  PRIVATE: "lock",
  PROTECTED: "users",
  PUBLIC: "globe",
  SPACE: "users-round",
};
/** The same, as SF Symbols, for the system's menus on iOS. */
export const visibilitySymbol: Record<Visibility, string> = {
  PRIVATE: "lock",
  PROTECTED: "person.2",
  PUBLIC: "globe",
  SPACE: "person.3",
};
export const visibilityLabel: Record<Visibility, string> = {
  PRIVATE: "Private",
  PROTECTED: "Workspace",
  PUBLIC: "Public",
  SPACE: "Space members",
};

/** Who can read a new memo, from the user's default, when it goes into a Space: writing into a Space never widens
 * the default. Private stays private; Workspace and Public narrow to the Space's members. Outside a Space, the
 * default (never `SPACE`, which means nothing there). As `VisibilityRules.swift` of the iOS app. */
export function initialVisibility(defaultVisibility: Visibility, space: string | undefined): Visibility {
  if (!space) return defaultVisibility === "SPACE" ? "PRIVATE" : defaultVisibility;
  return defaultVisibility === "PRIVATE" ? "PRIVATE" : "SPACE";
}

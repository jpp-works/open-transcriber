/**
 * Name of a participant or speaker as displayed: Teams sends "Surname, Name"; with exactly one
 * comma and text on both sides it is shown as "Name Surname" ("Barros, Alda Isabel" → "Alda
 * Isabel Barros"). Other names stay as they came. Display only: the original name is kept in
 * storage.
 */
export function displayName(name: string): string {
  const parts = name.split(",");
  if (parts.length !== 2) return name;
  const surname = parts[0]!.trim();
  const given = parts[1]!.trim();
  if (!surname || !given) return name;
  return `${given} ${surname}`;
}

/**
 * Key to recognise a colleague by name: the name as displayed (Teams' "Surname, Name" becomes
 * "Name Surname"), without anything in brackets at the end ("Marta Silva (External)"), without
 * accents or case and with spaces collapsed. Only the full name counts: "Marta Silva" does not
 * match "Marta Sofia Silva".
 */
export function nameKey(name: string): string {
  return displayName(name.replace(/\s*\([^()]*\)\s*$/, "").trim())
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

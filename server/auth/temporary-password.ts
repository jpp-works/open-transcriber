import "server-only";
import { randomInt } from "node:crypto";

// Temporary password for invitations and for "Reset password": easy to copy (no 0/O, 1/l), 12
// characters in three groups, and always changed on first access.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

export function temporaryPassword(): string {
  const group = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${group()}-${group()}-${group()}`;
}

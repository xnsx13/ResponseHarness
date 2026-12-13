import { isIP } from "node:net";

function isLoopbackIpv4(value: string): boolean {
  if (isIP(value) !== 4) return false;
  return Number(value.split(".")[0]) === 127;
}

/**
 * Returns true only for an explicit loopback socket address. Missing, empty,
 * malformed and non-loopback addresses are untrusted (fail-closed).
 */
export function isLoopbackAddress(address: string | undefined | null): boolean {
  if (typeof address !== "string") return false;
  const value = address.trim().toLowerCase();
  if (value === "") return false;
  if (value === "::1") return true;
  if (value.startsWith("::ffff:")) {
    return isLoopbackIpv4(value.slice("::ffff:".length));
  }
  return isLoopbackIpv4(value);
}

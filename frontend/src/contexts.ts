import type { ContextType } from "./api/types";
import type { IconName } from "./components/icons";

/** Context types offered in the interface (customer's decisions of 23 and 24.10.2026): rental,
 * service and warehouse, even before the modules of service and warehouse are done; the tyre
 * fitting since 26.12.2026. */
export const AVAILABLE_CONTEXTS: readonly ContextType[] = ["rental", "service", "tyres", "warehouse"];

export const CONTEXT_ICONS: Record<ContextType, IconName> = {
  rental: "rentals",
  service: "service",
  tyres: "tyres",
  warehouse: "warehouse",
};

/** Types whose modules already work. A context of another type cannot be set up yet, so it is
 * shown as «module in development» instead of «needs setup». */
const WORKING_MODULES: readonly ContextType[] = ["rental", "service", "tyres", "warehouse"];

export function contextAvailable(type: ContextType): boolean {
  return AVAILABLE_CONTEXTS.includes(type);
}

/** Always in one order — as the applications are listed above — not in the order the contexts
 * were added to the location (customer's decision of 14.11.2026). */
export function inOrder<T extends { type: ContextType }>(contexts: readonly T[]): T[] {
  return [...contexts].sort((a, b) => AVAILABLE_CONTEXTS.indexOf(a.type) - AVAILABLE_CONTEXTS.indexOf(b.type));
}

export function moduleWorks(type: ContextType): boolean {
  return WORKING_MODULES.includes(type);
}

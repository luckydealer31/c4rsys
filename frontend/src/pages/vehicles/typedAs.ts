/** What was typed in the search, put into the card of a new vehicle: 17 letters and digits are
 * a VIN, anything with a digit a plate, a bare word neither. An ID of the system is not a plate. */
export function typedAs(text: string): { plate: string; vin: string } {
  const value = text.trim();
  const bare = value.replace(/[\s-]/g, "").toUpperCase();
  if (/^[A-HJ-NPR-Z0-9]{17}$/.test(bare)) return { plate: "", vin: bare };
  if (/^VHL-/i.test(value) || !/\d/.test(value)) return { plate: "", vin: "" };
  return { plate: value, vin: "" };
}

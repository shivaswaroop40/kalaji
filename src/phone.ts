/**
 * The digits WhatsApp wants in a wa.me link: the full international number and nothing else.
 * WhatsApp's own servers do not tidy a number up, so a badly written one is refused here.
 *
 * A number with "+" or "00" in front is taken as international. So is a bare one of eleven
 * digits or more. A bare ten-digit Indian mobile number gets 91 when the person's people are
 * on India time; any other short number is refused, because guessing a country code would
 * open a stranger's chat.
 */
export function waDigits(raw: string, theirTz: string): string | null {
  const text = raw.trim();
  // "+46 (0)70 123 45 67": the zero in brackets is dialled only inside the country.
  let digits = text.replace(/\(\s*0\s*\)/g, "").replace(/\D/g, "");
  const international = /^\(?\s*\+/.test(text) || digits.startsWith("00");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!international) {
    digits = digits.replace(/^0+/, "");
    if (digits.length === 10 && /^[6-9]/.test(digits) && (theirTz === "Asia/Kolkata" || theirTz === "Asia/Calcutta")) digits = "91" + digits;
    else if (digits.length < 11) return null;
  }
  return /^[1-9][0-9]{7,14}$/.test(digits) ? digits : null;
}

/** True when a message is nothing but digits and the marks people put between them: a number, or an attempt at one. */
export function looksLikePhone(text: string): boolean {
  return /^\(?\s*\+?\d[\d\s().-]{2,24}$/.test(text.trim());
}

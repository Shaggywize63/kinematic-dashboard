/**
 * Sanitise a typed or pasted Indian mobile number down to the digits the CRM stores.
 *
 * THE BUG THIS FIXES. Every phone field kept the FIRST ten digits of whatever arrived. Paste "+91 98765 43210"
 * — the way a number is printed on a visiting card, an email signature or a WhatsApp contact — and the field
 * kept `9198765432`: a different number, with the last two digits silently gone.
 *
 * The prefixes a number carries in front of it are stripped first, so the ten digits that remain are the
 * subscriber number:
 *
 *   +91 98765 43210  →  9876543210       0091 9876543210  →  9876543210
 *   098765 43210     →  9876543210       9876543210       →  9876543210 (untouched)
 *
 * Typing is deliberately unaffected: an eleventh keystroke on a number with no recognisable prefix is still
 * dropped, exactly as before, so the caret never jumps and digits never shift under the cursor.
 */
export function normalizeIndianMobileInput(raw: string, maxDigits = 10): string {
  let d = (raw || '').replace(/\D/g, '');
  if (d.length > maxDigits) {
    // In the order they appear in front of a number: IDD, country code, STD trunk zero.
    if (d.startsWith('00')) d = d.slice(2);
    if (d.length > maxDigits && d.startsWith('91')) d = d.slice(2);
    while (d.length > maxDigits && d.startsWith('0')) d = d.slice(1);
  }
  return d.slice(0, maxDigits);
}

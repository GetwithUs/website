import { known, site } from "@/config/site";

/**
 * A wa.me link that opens a chat with the site's own number, the message already typed.
 * Undefined while the number is still an owner placeholder, so callers leave the link out
 * instead of sending people to WhatsApp's "choose a contact" screen.
 */
export function whatsAppUrl(message: string = site.whatsAppMessage): string | undefined {
  const digits = known(site.contact.phone)?.replace(/\D/g, "");
  if (!digits) return undefined;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

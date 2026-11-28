/**
 * Reminders for customers who owe money (pure). Sent by the owner or staff with one tap through WhatsApp
 * (free): the link opens WhatsApp with the message ready; nothing is sent automatically.
 */
export function duesReminderText(name: string, owes: number, shop: string): string {
  const amount = `₹${owes.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const first = name.trim().split(/\s+/)[0] || "there";
  return `Namaste ${first}, this is a gentle reminder from ${shop}. ${amount} is pending on your bills with us. ` +
    "You can pay by UPI, cash or bank transfer, whichever is easy. If you have already paid, please ignore this message. Thank you!";
}

/** A WhatsApp tap-to-send link. Indian 10-digit numbers get 91 in front. */
export function waLink(phone: string, text: string): string | null {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Opens WhatsApp with a pre-filled message. */
export function whatsappShare(url: string, text: string): void {
  const message = `${text} ${url}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
}

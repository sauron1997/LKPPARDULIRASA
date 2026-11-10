/**
 * Kontak resmi WhatsApp LKP Parduli Rasa.
 * Nomor disimpan tanpa tanda + agar langsung valid untuk wa.me.
 */
export const WHATSAPP_CONTACTS = [
  { name: 'Yunitha Chaironi', phoneNumber: '6287866776564' },
  { name: 'Ferry Zaini Firdhaus', phoneNumber: '6287780676325' },
];

export const PRIMARY_WHATSAPP_CONTACT = WHATSAPP_CONTACTS[0];

export function createWhatsAppUrl(phoneNumber, message) {
  const normalizedPhone = String(phoneNumber || '').replace(/\D/g, '');
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${normalizedPhone}${query}`;
}
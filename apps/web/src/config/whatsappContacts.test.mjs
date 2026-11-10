import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppUrl, WHATSAPP_CONTACTS } from './whatsappContacts.js';

// This lightweight test deliberately mirrors the pure normalization contract
// without importing JSX/Vite modules into Node's test runner.
describe('WhatsApp production contacts', () => {
  it('uses the two supplied Indonesian numbers in wa.me format', () => {
    assert.deepEqual(WHATSAPP_CONTACTS.map((contact) => contact.phoneNumber), [
      '6287866776564',
      '6287780676325',
    ]);
    assert.ok(WHATSAPP_CONTACTS.every((contact) => /^62\d{9,13}$/.test(contact.phoneNumber)));
    assert.equal(
      createWhatsAppUrl(WHATSAPP_CONTACTS[0].phoneNumber, 'Halo'),
      'https://wa.me/6287866776564?text=Halo',
    );
  });
});
/**
 * Konstanta SEO & schema.org terpisah dari komponen.
 *
 * Dipisahkan dari SEO.jsx karena React Fast Refresh hanya bekerja bila sebuah
 * file mengekspor komponen saja. Mencampur konstanta + komponen membuat
 * hot-reload kehilangan state. Lihat aturan
 * `react-refresh/only-export-components`.
 */

export const SITE_NAME = 'LKP Parduli Rasa Komputer';

export const SITE_URL = import.meta.env.VITE_SITE_URL || 'https://pardulirasa.id';

// M4 remains pending until the original supplied logo is available as a file.
// The supplied logo is committed as a public 1600×1034 PNG and used for cards.
export const DEFAULT_IMAGE = `${SITE_URL}/logo-parduli-rasa.png`;

export const DEFAULT_DESC = 'Lembaga Kursus & Pelatihan Komputer — Program kursus Microsoft Office, Desain Grafis, dan AutoCAD dengan biaya terjangkau.';

/**
 * Organization JSON-LD schema — add to root layout or homepage.
 */
export const ORGANIZATION_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'EducationalOrganization',
  name: SITE_NAME,
  description: DEFAULT_DESC,
  url: SITE_URL,
  areaServed: {
    '@type': 'Country',
    name: 'Indonesia',
  },
};
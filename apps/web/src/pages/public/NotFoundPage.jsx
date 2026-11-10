import { Link } from 'react-router-dom';
import SEO from '../../components/SEO/SEO';

/**
 * Halaman 404 — ditampilkan saat pengguna mengunjungi URL yang tidak dikenal.
 *
 * Sebelumnya React Router tidak punya route `path="*"`, sehingga URL
 * sembarang menghasilkan halaman kosong putih tanpa penjelasan.
 * Sekarang pengguna mendapat pesan jelas dan tautan kembali ke beranda.
 */
export default function NotFoundPage() {
  return (
    <>
      <SEO
        title="Halaman Tidak Ditemukan"
        description="Halaman yang Anda cari tidak ada. Kembali ke beranda LKP Parduli Rasa."
      />
      <div style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: '2rem',
        gap: '1rem',
      }}>
        <span style={{ fontSize: '4rem', lineHeight: 1 }} aria-hidden="true">📄</span>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 700, margin: 0 }}>
          Halaman Tidak Ditemukan
        </h1>
        <p style={{ color: 'var(--text-secondary, #666)', maxWidth: '400px', margin: 0 }}>
          URL yang Anda kunjungi tidak tersedia. Mungkin halaman sudah dipindahkan
          atau tautan yang Anda ikuti salah.
        </p>
        <Link
          to="/"
          style={{
            marginTop: '0.5rem',
            padding: '0.6rem 1.5rem',
            background: 'var(--color-primary, #E6400A)',
            color: '#fff',
            borderRadius: '6px',
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          Kembali ke Beranda
        </Link>
      </div>
    </>
  );
}
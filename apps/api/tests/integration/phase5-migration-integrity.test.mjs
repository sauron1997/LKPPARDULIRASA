/**
 * Test regresi Fase 5 — integritas migrasi & jalur pembayaran.
 *
 * Empat bug produksi ditemukan saat Fase 5 (semuanya hanya muncul di mode
 * database, sehingga tidak tertangkap test memori):
 *
 *   1. `submission_answers.value` memakai DEFAULT '' tanpa cast -> seluruh
 *      `db:migrate` gagal dengan "invalid input syntax for type json".
 *   2. `drizzleAdapter(db, { provider: 'pg' })` tanpa `schema` -> adapter
 *      mencari model `user` di `db._.fullSchema` dan gagal.
 *   3. `upsertIdentifierRows` menyisipkan NIS dan username yang identik
 *      (untuk siswa keduanya sama) -> melanggar unique index `identifier`.
 *   4. `updatedAt: <string ISO>` dikirim ke kolom `timestamp` -> Drizzle
 *      memanggil `value.toISOString()` dan gagal.
 *
 * Test ini memeriksa sumbernya secara statis supaya tidak butuh PostgreSQL
 * untuk dijalankan di CI.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const repoFile = (relativePath) => fileURLToPath(
  new URL(`../../../../${relativePath}`, import.meta.url),
);

describe('Fase 5 — integritas migrasi', () => {
  it('tidak ada jsonb DEFAULT tanpa cast ::jsonb', async () => {
    const sql = await readFile(repoFile('apps/api/drizzle/0000_wild_prism.sql'), 'utf8');
    const offenders = sql
      .split('\n')
      .filter((line) => /jsonb\s+DEFAULT\s+''/.test(line));

    assert.deepEqual(
      offenders,
      [],
      `jsonb DEFAULT '' ditolak PostgreSQL. Baris bermasalah:\n${offenders.join('\n')}`,
    );
  });

  it('submission_answers.value memakai default JSON yang valid', async () => {
    const schema = await readFile(repoFile('apps/api/src/db/schema/learning.js'), 'utf8');
    const line = schema.split('\n').find((l) => l.includes("jsonb('value')"));

    assert.ok(line, 'kolom value tidak ditemukan di schema');
    assert.ok(
      !/default\(''\)/.test(line),
      `default string kosong akan gagal di PostgreSQL: ${line.trim()}`,
    );
  });
});

describe('Fase 5 — konfigurasi adapter Better Auth', () => {
  it('drizzleAdapter menerima pemetaan schema eksplisit', async () => {
    const source = await readFile(repoFile('apps/api/src/auth/index.js'), 'utf8');

    assert.ok(
      /drizzleAdapter\(db,\s*\{[^}]*schema:/.test(source),
      'drizzleAdapter harus menerima { schema } agar model user/session ditemukan',
    );

    ['user', 'session', 'account', 'verification'].forEach((model) => {
      assert.ok(
        new RegExp(`\\b${model}:\\s*auth`).test(source),
        `pemetaan model "${model}" tidak ditemukan`,
      );
    });
  });
});

describe('Fase 5 — integritas identifier login', () => {
  it('upsertIdentifierRows melakukan deduplikasi identifier', async () => {
    const source = await readFile(
      repoFile('apps/api/src/modules/auth/auth.persistence.js'),
      'utf8',
    );

    assert.ok(
      /seen\.has\(item\.identifier\)/.test(source),
      'identifier duplikat (NIS == username) harus dibuang sebelum insert',
    );
    assert.ok(
      /uniqueIdentifiers\.map\(/.test(source),
      'insert harus memakai daftar hasil deduplikasi',
    );
  });
});

describe('Fase 5 — tipe nilai kolom timestamp', () => {
  it('payments.service tidak mengirim string ISO ke kolom timestamp', async () => {
    const source = await readFile(
      repoFile('apps/api/src/modules/payments/payments.service.js'),
      'utf8',
    );

    // `updatedAt` adalah kolom timestamp, jadi nilainya harus objek Date.
    // Drizzle memanggil `value.toISOString()` pada nilai tersebut, sehingga
    // string ISO memicu "value.toISOString is not a function".
    //
    // Pemeriksaan harus melihat TIPE variabelnya, bukan namanya: `now` bisa
    // berarti objek Date di satu fungsi dan string ISO di fungsi lain.
    const lines = source.split('\n');

    function findNearestDeclaration(varName, beforeIndex) {
      for (let i = beforeIndex - 1; i >= 0; i -= 1) {
        const match = lines[i].match(
          new RegExp(`const\\s+${varName}\\s*=\\s*(.+?);?\\s*$`),
        );
        if (match) {
          return { lineNumber: i + 1, expression: match[1] };
        }
      }
      return null;
    }

    const offenders = [];

    lines.forEach((line, index) => {
      const match = line.match(/updatedAt:\s*([A-Za-z_$][\w$]*)\s*,?\s*$/);
      if (!match) return;

      const declaration = findNearestDeclaration(match[1], index);
      if (declaration && declaration.expression.includes('toISOString()')) {
        offenders.push(
          `baris ${index + 1}: updatedAt: ${match[1]} `
          + `(dideklarasikan sebagai string ISO di baris ${declaration.lineNumber})`,
        );
      }
    });

    assert.deepEqual(
      offenders,
      [],
      'updatedAt harus memakai objek Date, bukan string ISO:\n'
      + offenders.join('\n'),
    );
  });
});
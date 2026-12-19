import { readFileSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

const migrationsDir = path.resolve(import.meta.dirname, '..', '..', 'prisma', 'migrations');

describe('migration de Post.imageUrl para PostImage', () => {
  it('copia a URL existente e só então remove a coluna', () => {
    const db = new Database(':memory:');
    db.exec(readFileSync(path.join(migrationsDir, '20260826204338_init', 'migration.sql'), 'utf8'));

    db.prepare('INSERT INTO "User" ("name", "email", "passwordHash") VALUES (?, ?, ?)').run(
      'Ana',
      'ana@exemplo.com',
      'hash',
    );
    db.prepare('INSERT INTO "Post" ("content", "imageUrl", "authorId") VALUES (?, ?, ?)').run(
      'Post com foto',
      'https://foto.test/ana.png',
      1,
    );
    db.prepare('INSERT INTO "Post" ("content", "authorId") VALUES (?, ?)').run('Post sem foto', 1);

    db.exec(
      readFileSync(path.join(migrationsDir, '20261219000000_likes_comments_post_images', 'migration.sql'), 'utf8'),
    );

    const images = db.prepare('SELECT "url", "order", "postId" FROM "PostImage"').all() as Array<{
      url: string;
      order: number;
      postId: number;
    }>;
    expect(images).toEqual([{ url: 'https://foto.test/ana.png', order: 0, postId: 1 }]);

    const columns = db.prepare('PRAGMA table_info("Post")').all() as Array<{ name: string }>;
    expect(columns.map((column) => column.name)).not.toContain('imageUrl');

    const nextId = db.prepare('INSERT INTO "Post" ("content", "authorId") VALUES (?, ?)').run('Depois', 1);
    expect(Number(nextId.lastInsertRowid)).toBe(3);

    db.close();
  });
});

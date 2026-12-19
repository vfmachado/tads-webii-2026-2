import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { createServer } from '../../src/server.js';
import { createTestPrismaClient, resetDatabase } from '../helpers/testDb.js';
import { FakeImageStorage } from '../helpers/fakeImageStorage.js';
import { registerAndLogin } from '../helpers/auth.js';

const prisma: PrismaClient = createTestPrismaClient();
const app = createServer(prisma, new FakeImageStorage());

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/feed', () => {
  it('pagina por cursor sem repetir o post da página anterior', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const bruno = await registerAndLogin(app, prisma, 'bruno@exemplo.com', 'Bruno');
    await ana.agent.post('/follow').type('form').send({ targetId: bruno.userId });

    const contents = ['um', 'dois', 'tres'];
    for (const content of contents) {
      await bruno.agent.post('/posts').type('form').send({ content });
    }
    const posts = await prisma.post.findMany({ orderBy: { id: 'asc' } });
    await prisma.post.update({ where: { id: posts[0].id }, data: { createdAt: new Date('2026-01-01T00:00:00Z') } });
    await prisma.post.update({ where: { id: posts[1].id }, data: { createdAt: new Date('2026-01-02T00:00:00Z') } });
    await prisma.post.update({ where: { id: posts[2].id }, data: { createdAt: new Date('2026-01-03T00:00:00Z') } });

    const first = await ana.agent.get('/api/feed?limit=2').set('Accept', 'application/json');
    expect(first.status).toBe(200);
    expect(first.body.posts.map((post: { content: string }) => post.content)).toEqual(['tres', 'dois']);
    expect(first.body.nextCursor).toBe(posts[1].id);

    const second = await ana.agent
      .get(`/api/feed?limit=2&cursor=${first.body.nextCursor}`)
      .set('Accept', 'application/json');
    expect(second.status).toBe(200);
    expect(second.body.posts.map((post: { content: string }) => post.content)).toEqual(['um']);
    expect(second.body.nextCursor).toBeNull();
  });

  it('rejeita o feed paginado sem estar logado', async () => {
    const res = await request(app).get('/api/feed').set('Accept', 'application/json');
    expect(res.status).toBe(401);
  });

  it('rejeita limit inválido', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const res = await ana.agent.get('/api/feed?limit=0').set('Accept', 'application/json');
    expect(res.status).toBe(400);
  });
});

describe('notificações desde o último acesso', () => {
  it('conta curtida e comentário de outra pessoa e zera depois do acesso', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const bruno = await registerAndLogin(app, prisma, 'bruno@exemplo.com', 'Bruno');
    await bruno.agent.post('/posts').type('form').send({ content: 'Post do Bruno' });
    const post = await prisma.post.findFirstOrThrow({ where: { content: 'Post do Bruno' } });

    await prisma.user.update({
      where: { id: bruno.userId },
      data: { lastSeenAt: new Date(Date.now() - 60_000) },
    });

    await ana.agent.post(`/api/posts/${post.id}/like`).set('Accept', 'application/json');
    await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Comentário da Ana' });
    await bruno.agent.post(`/api/posts/${post.id}/like`).set('Accept', 'application/json');

    const before = await bruno.agent.get('/api/notifications').set('Accept', 'application/json');
    expect(before.status).toBe(200);
    expect(before.body.count).toBe(2);

    const page = await bruno.agent.get('/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('2 novidade(s) desde o último acesso');

    const after = await bruno.agent.get('/api/notifications').set('Accept', 'application/json');
    expect(after.body.count).toBe(0);
  });
});

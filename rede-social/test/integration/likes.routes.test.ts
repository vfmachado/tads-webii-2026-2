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

async function createPost(agent: ReturnType<typeof request.agent>, content: string) {
  await agent.post('/posts').type('form').send({ content });
  return prisma.post.findFirstOrThrow({ where: { content } });
}

describe('curtidas em posts', () => {
  it('curte, não duplica no segundo POST e descurte', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');

    const liked = await ana.agent.post(`/api/posts/${post.id}/like`).set('Accept', 'application/json');
    expect(liked.status).toBe(200);
    expect(liked.body).toEqual({ liked: true, count: 1 });

    const again = await ana.agent.post(`/api/posts/${post.id}/like`).set('Accept', 'application/json');
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ liked: true, count: 1 });
    expect(await prisma.like.count({ where: { postId: post.id } })).toBe(1);

    const unliked = await ana.agent.delete(`/api/posts/${post.id}/like`).set('Accept', 'application/json');
    expect(unliked.status).toBe(200);
    expect(unliked.body).toEqual({ liked: false, count: 0 });
  });

  it('rejeita curtir sem estar logado', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');

    const res = await request(app).post(`/api/posts/${post.id}/like`).set('Accept', 'application/json');

    expect(res.status).toBe(401);
    expect(await prisma.like.count()).toBe(0);
  });

  it('devolve 404 ao curtir post inexistente', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');

    const res = await ana.agent.post('/api/posts/999/like').set('Accept', 'application/json');

    expect(res.status).toBe(404);
  });

  it('ignora userId enviado no corpo e usa a sessão', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const bruno = await registerAndLogin(app, prisma, 'bruno@exemplo.com', 'Bruno');
    const post = await createPost(bruno.agent, 'Post do Bruno');

    await ana.agent
      .post(`/api/posts/${post.id}/like`)
      .set('Accept', 'application/json')
      .send({ userId: bruno.userId });

    const like = await prisma.like.findFirstOrThrow({ where: { postId: post.id } });
    expect(like.userId).toBe(ana.userId);
  });
});

describe('curtidas em comentários', () => {
  it('alterna a curtida do comentário', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');
    const created = await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Comentário' });
    const commentId = created.body.id as number;

    const liked = await ana.agent.post(`/api/comments/${commentId}/like`).set('Accept', 'application/json');
    expect(liked.status).toBe(200);
    expect(liked.body).toEqual({ liked: true, count: 1 });

    const unliked = await ana.agent.delete(`/api/comments/${commentId}/like`).set('Accept', 'application/json');
    expect(unliked.status).toBe(200);
    expect(unliked.body).toEqual({ liked: false, count: 0 });
  });

  it('rejeita curtir comentário sem estar logado', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');
    const created = await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Comentário' });

    const res = await request(app)
      .post(`/api/comments/${created.body.id}/like`)
      .set('Accept', 'application/json');

    expect(res.status).toBe(401);
    expect(await prisma.commentLike.count()).toBe(0);
  });
});

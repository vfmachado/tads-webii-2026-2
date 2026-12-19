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

describe('comentários', () => {
  it('cria o comentário com authorId da sessão e lista', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');

    const created = await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Primeiro comentário', authorId: 999 });

    expect(created.status).toBe(201);
    expect(created.body.authorId).toBe(ana.userId);
    expect(created.body.content).toBe('Primeiro comentário');

    const listed = await request(app).get(`/api/posts/${post.id}/comments`).set('Accept', 'application/json');
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
    expect(listed.body[0].content).toBe('Primeiro comentário');
  });

  it('rejeita comentário vazio', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');

    const res = await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: '   ' });

    expect(res.status).toBe(400);
    expect(await prisma.comment.count()).toBe(0);
  });

  it('rejeita comentar sem estar logado', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');

    const res = await request(app)
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Sem sessão' });

    expect(res.status).toBe(401);
  });

  it('ordena por mais curtidos', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const bruno = await registerAndLogin(app, prisma, 'bruno@exemplo.com', 'Bruno');
    const post = await createPost(ana.agent, 'Post da Ana');

    const first = await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Mais antigo' });
    await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Mais novo' });
    await bruno.agent.post(`/api/comments/${first.body.id}/like`).set('Accept', 'application/json');

    const listed = await request(app).get(`/api/posts/${post.id}/comments`).set('Accept', 'application/json');
    expect(listed.body.map((comment: { content: string }) => comment.content)).toEqual(['Mais antigo', 'Mais novo']);
  });

  it('o autor edita e apaga o próprio comentário', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const post = await createPost(ana.agent, 'Post da Ana');
    const created = await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Rascunho' });

    const edited = await ana.agent
      .patch(`/api/comments/${created.body.id}`)
      .set('Accept', 'application/json')
      .send({ content: 'Texto revisado' });
    expect(edited.status).toBe(200);
    expect(edited.body.content).toBe('Texto revisado');

    const removed = await ana.agent.delete(`/api/comments/${created.body.id}`).set('Accept', 'application/json');
    expect(removed.status).toBe(204);
    expect(await prisma.comment.count()).toBe(0);
  });

  it('outra pessoa não edita nem apaga o comentário', async () => {
    const ana = await registerAndLogin(app, prisma, 'ana@exemplo.com', 'Ana');
    const bruno = await registerAndLogin(app, prisma, 'bruno@exemplo.com', 'Bruno');
    const post = await createPost(ana.agent, 'Post da Ana');
    const created = await ana.agent
      .post(`/api/posts/${post.id}/comments`)
      .set('Accept', 'application/json')
      .send({ content: 'Da Ana' });

    const edit = await bruno.agent
      .patch(`/api/comments/${created.body.id}`)
      .set('Accept', 'application/json')
      .send({ content: 'Hack' });
    const remove = await bruno.agent.delete(`/api/comments/${created.body.id}`).set('Accept', 'application/json');

    expect(edit.status).toBe(403);
    expect(remove.status).toBe(403);
    const comment = await prisma.comment.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(comment.content).toBe('Da Ana');
  });
});

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { UserController } from './users/UserController.js';
import { FEED_PAGE_SIZE } from './users/UserController.js';
import type { PostController } from './posts/PostController.js';
import type { LikeController } from './likes/LikeController.js';
import type { CommentController } from './comments/CommentController.js';
import { requireAuthApi, requireOwnComment } from './auth/middleware.js';
import { asyncHandler } from './shared/http.js';

// API JSON. Leituras antigas continuam públicas. Escritas novas (curtir,
// comentar) e o feed paginado exigem sessão e devolvem JSON — são o que
// o fetch do feed chama, sem recarregar a página.
export function createRoutes(
  userController: UserController,
  postController: PostController,
  likeController: LikeController,
  commentController: CommentController,
  prisma: PrismaClient,
): Router {
  const router = Router();

  router.get(
    '/users/:id',
    asyncHandler(async (req, res) => {
      const user = await userController.get(Number(req.params.id));
      res.json(user);
    }),
  );

  router.get(
    '/users/:id/feed',
    asyncHandler(async (req, res) => {
      const feed = await userController.feed(Number(req.params.id));
      res.json(feed);
    }),
  );

  router.get(
    '/feed',
    requireAuthApi,
    asyncHandler(async (req, res) => {
      const cursor = readOptionalInt(req.query.cursor);
      const limit = readOptionalInt(req.query.limit);
      if (cursor === null || limit === null) {
        res.status(400).json({ error: '"cursor" e "limit", quando informados, devem ser inteiros' });
        return;
      }
      if (limit !== undefined && (limit < 1 || limit > 50)) {
        res.status(400).json({ error: '"limit" deve ser um inteiro entre 1 e 50' });
        return;
      }

      const page = await userController.feedPage(req.session.userId!, {
        cursor,
        limit: limit ?? FEED_PAGE_SIZE,
      });
      res.json(page);
    }),
  );

  router.get(
    '/notifications',
    requireAuthApi,
    asyncHandler(async (req, res) => {
      const notifications = await userController.notificationsSinceLastSeen(req.session.userId!);
      res.json(notifications);
    }),
  );

  router.get(
    '/posts/:id',
    asyncHandler(async (req, res) => {
      const post = await postController.get(Number(req.params.id), req.session.userId);
      res.json(post);
    }),
  );

  router.post(
    '/posts/:id/like',
    requireAuthApi,
    asyncHandler(async (req, res) => {
      const state = await likeController.likePost(req.session.userId!, Number(req.params.id));
      res.json(state);
    }),
  );

  router.delete(
    '/posts/:id/like',
    requireAuthApi,
    asyncHandler(async (req, res) => {
      const state = await likeController.unlikePost(req.session.userId!, Number(req.params.id));
      res.json(state);
    }),
  );

  router.get(
    '/posts/:id/comments',
    asyncHandler(async (req, res) => {
      const comments = await commentController.list(Number(req.params.id), req.session.userId);
      res.json(comments);
    }),
  );

  router.post(
    '/posts/:id/comments',
    requireAuthApi,
    asyncHandler(async (req, res) => {
      const comment = await commentController.create(
        req.session.userId!,
        Number(req.params.id),
        req.body?.content,
      );
      res.status(201).json(comment);
    }),
  );

  router.patch(
    '/comments/:id',
    requireAuthApi,
    requireOwnComment(prisma),
    asyncHandler(async (req, res) => {
      const comment = await commentController.update(Number(req.params.id), req.body?.content, req.session.userId);
      res.json(comment);
    }),
  );

  router.delete(
    '/comments/:id',
    requireAuthApi,
    requireOwnComment(prisma),
    asyncHandler(async (req, res) => {
      await commentController.remove(Number(req.params.id));
      res.status(204).end();
    }),
  );

  router.post(
    '/comments/:id/like',
    requireAuthApi,
    asyncHandler(async (req, res) => {
      const state = await likeController.likeComment(req.session.userId!, Number(req.params.id));
      res.json(state);
    }),
  );

  router.delete(
    '/comments/:id/like',
    requireAuthApi,
    asyncHandler(async (req, res) => {
      const state = await likeController.unlikeComment(req.session.userId!, Number(req.params.id));
      res.json(state);
    }),
  );

  router.get(
    '/tags/:name/posts',
    asyncHandler(async (req, res) => {
      const posts = await postController.listByTag(req.params.name);
      res.json(posts);
    }),
  );

  return router;
}

// `undefined` = parâmetro ausente. `null` = presente, mas não é inteiro.
function readOptionalInt(value: unknown): number | undefined | null {
  if (value === undefined || value === '') {
    return undefined;
  }
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    return null;
  }
  return parsed;
}

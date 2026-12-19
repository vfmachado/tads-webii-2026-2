import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { commentsRelation, presentComment } from '../comments/CommentController.js';
import { DuplicateFollowError, PostNotFoundError, SelfFollowError, UserNotFoundError, ValidationError } from '../shared/errors.js';

export const FEED_PAGE_SIZE = 10;

// Criar usuário agora é responsabilidade só do AuthController#register
// (precisa de senha/hash) — não existe mais um "criar usuário sem senha"
// aqui, de propósito.
export class UserController {
  constructor(private readonly prisma: PrismaClient) {}

  async get(id: number) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        _count: { select: { posts: true, followers: true, following: true } },
      },
    });
    if (!user) {
      throw new UserNotFoundError(id);
    }
    return user;
  }

  // Autorrelação N:N em ação: um User segue outro User através da tabela
  // de junção explícita `Follow`.
  async follow(followerId: number, body: unknown) {
    const { targetId } = (body ?? {}) as { targetId?: unknown };
    if (typeof targetId !== 'number' || !Number.isInteger(targetId)) {
      throw new ValidationError('"targetId" é obrigatório e deve ser um número inteiro');
    }
    if (targetId === followerId) {
      throw new SelfFollowError();
    }

    const [follower, target] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: followerId } }),
      this.prisma.user.findUnique({ where: { id: targetId } }),
    ]);
    if (!follower) {
      throw new UserNotFoundError(followerId);
    }
    if (!target) {
      throw new UserNotFoundError(targetId);
    }

    try {
      return await this.prisma.follow.create({
        data: { followerId, followingId: targetId },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new DuplicateFollowError();
      }
      throw err;
    }
  }

  // Feed = posts de quem eu sigo. Mostra um filtro relacional aninhado:
  // "posts cujo autor tem, entre seus seguidores, um Follow onde eu sou o
  // follower" — sem precisar buscar a lista de ids manualmente antes.
  async feed(userId: number) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UserNotFoundError(userId);
    }

    return this.prisma.post.findMany({
      where: { author: { followers: { some: { followerId: userId } } } },
      include: { author: true, tags: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Página do feed para o scroll infinito. O cursor é o id do último post
  // já visto; a página seguinte é estritamente anterior em (createdAt, id).
  // `feed()` acima continua devolvendo a lista inteira para a API antiga.
  async feedPage(userId: number, options?: { cursor?: number; limit?: number }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UserNotFoundError(userId);
    }

    const limit = options?.limit ?? FEED_PAGE_SIZE;
    const where: Prisma.PostWhereInput = {
      author: { followers: { some: { followerId: userId } } },
    };

    if (options?.cursor !== undefined) {
      const cursorPost = await this.prisma.post.findUnique({ where: { id: options.cursor } });
      if (!cursorPost) {
        throw new PostNotFoundError(options.cursor);
      }
      where.AND = {
        OR: [
          { createdAt: { lt: cursorPost.createdAt } },
          { createdAt: cursorPost.createdAt, id: { lt: cursorPost.id } },
        ],
      };
    }

    const rows = await this.prisma.post.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        tags: true,
        images: { orderBy: { order: 'asc' } },
        _count: { select: { likes: true, comments: true } },
        likes: { where: { userId }, select: { userId: true } },
        comments: commentsRelation(userId),
      },
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const posts = page.map((post) => {
      const { likes, comments, ...rest } = post;
      return {
        ...rest,
        likedByMe: likes.length > 0,
        comments: comments.map(presentComment),
      };
    });

    return {
      posts,
      nextCursor: hasMore ? page[page.length - 1].id : null,
    };
  }

  // Novidades desde o último acesso: curtidas e comentários nos posts da
  // pessoa, mais curtidas nos comentários dela. Ações dela mesma não contam.
  async notificationsSinceLastSeen(userId: number) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UserNotFoundError(userId);
    }

    const since = user.lastSeenAt ?? new Date(0);
    const [postLikes, comments, commentLikes] = await Promise.all([
      this.prisma.like.count({
        where: {
          post: { authorId: userId },
          createdAt: { gt: since },
          userId: { not: userId },
        },
      }),
      this.prisma.comment.count({
        where: {
          post: { authorId: userId },
          createdAt: { gt: since },
          authorId: { not: userId },
        },
      }),
      this.prisma.commentLike.count({
        where: {
          comment: { authorId: userId },
          createdAt: { gt: since },
          userId: { not: userId },
        },
      }),
    ]);

    return {
      count: postLikes + comments + commentLikes,
      postLikes,
      comments,
      commentLikes,
    };
  }

  async markSeen(userId: number) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { lastSeenAt: new Date() },
    });
  }

  // Lista para a tela inicial sugerir quem seguir: todo mundo, exceto eu
  // mesmo, marcando quem eu já sigo (`isFollowing`) para a view decidir
  // entre mostrar o botão "Seguir" ou "Já segue".
  async listOthers(currentUserId: number) {
    const users = await this.prisma.user.findMany({
      where: { id: { not: currentUserId } },
      orderBy: { name: 'asc' },
    });
    const following = await this.prisma.follow.findMany({ where: { followerId: currentUserId } });
    const followingIds = new Set(following.map((f) => f.followingId));

    return users.map((user) => ({ ...user, isFollowing: followingIds.has(user.id) }));
  }
}

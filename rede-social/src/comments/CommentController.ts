import type { PrismaClient } from '@prisma/client';
import { CommentNotFoundError, PostNotFoundError, ValidationError } from '../shared/errors.js';

// Módulo próprio: comentário não é detalhe interno de Post. Quem curte um
// comentário mora em likes/ — aqui só lemos CommentLike pelo Prisma, para
// contar e ordenar, sem chamar LikeController.
// A decisão completa está no README, seção "Trabalho II — decisões".

const authorSelect = { id: true, name: true, avatarUrl: true } as const;

export function commentsRelation(currentUserId?: number) {
  return {
    // Mais curtidos primeiro; no empate, o mais recente.
    orderBy: [{ likes: { _count: 'desc' as const } }, { createdAt: 'desc' as const }],
    include: {
      author: { select: authorSelect },
      _count: { select: { likes: true } },
      likes: {
        where: { userId: currentUserId ?? -1 },
        select: { userId: true },
      },
    },
  };
}

export function presentComment<T extends { likes: { userId: number }[] }>(comment: T) {
  const { likes, ...rest } = comment;
  return { ...rest, likedByMe: likes.length > 0 };
}

export class CommentController {
  constructor(private readonly prisma: PrismaClient) {}

  async create(authorId: number, postId: number, content: unknown) {
    const text = this.parseContent(content);
    await this.ensurePost(postId);

    const comment = await this.prisma.comment.create({
      data: { content: text, authorId, postId },
      include: commentsRelation(authorId).include,
    });
    return presentComment(comment);
  }

  async list(postId: number, currentUserId?: number) {
    await this.ensurePost(postId);
    const comments = await this.prisma.comment.findMany({
      where: { postId },
      ...commentsRelation(currentUserId),
    });
    return comments.map(presentComment);
  }

  // A autorização (é o autor?) já rodou em requireOwnComment.
  async update(id: number, content: unknown, currentUserId?: number) {
    const text = this.parseContent(content);
    try {
      const comment = await this.prisma.comment.update({
        where: { id },
        data: { content: text },
        include: commentsRelation(currentUserId).include,
      });
      return presentComment(comment);
    } catch (err) {
      this.rethrowMissing(err, id);
    }
  }

  async remove(id: number): Promise<void> {
    try {
      await this.prisma.comment.delete({ where: { id } });
    } catch (err) {
      this.rethrowMissing(err, id);
    }
  }

  private parseContent(content: unknown): string {
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new ValidationError('"content" é obrigatório');
    }
    return content.trim();
  }

  private async ensurePost(postId: number) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) {
      throw new PostNotFoundError(postId);
    }
  }

  private rethrowMissing(err: unknown, id: number): never {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2025') {
      throw new CommentNotFoundError(id);
    }
    throw err;
  }
}

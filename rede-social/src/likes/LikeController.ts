import type { PrismaClient } from '@prisma/client';
import { CommentNotFoundError, PostNotFoundError } from '../shared/errors.js';

// Módulo próprio, e não métodos de PostController: curtir é outra feature
// (chave composta, igual Follow). O Prisma Client compartilhado é o único
// contato com Post/Comment — este arquivo não lê estado interno de outro controller.
// A decisão completa está no README, seção "Trabalho II — decisões".
export class LikeController {
  constructor(private readonly prisma: PrismaClient) {}

  async likePost(userId: number, postId: number) {
    await this.ensurePost(postId);
    await this.prisma.like.upsert({
      where: { userId_postId: { userId, postId } },
      create: { userId, postId },
      update: {},
    });
    return this.postLikeState(userId, postId);
  }

  async unlikePost(userId: number, postId: number) {
    await this.ensurePost(postId);
    await this.prisma.like.deleteMany({ where: { userId, postId } });
    return this.postLikeState(userId, postId);
  }

  async likeComment(userId: number, commentId: number) {
    await this.ensureComment(commentId);
    await this.prisma.commentLike.upsert({
      where: { userId_commentId: { userId, commentId } },
      create: { userId, commentId },
      update: {},
    });
    return this.commentLikeState(userId, commentId);
  }

  async unlikeComment(userId: number, commentId: number) {
    await this.ensureComment(commentId);
    await this.prisma.commentLike.deleteMany({ where: { userId, commentId } });
    return this.commentLikeState(userId, commentId);
  }

  private async postLikeState(userId: number, postId: number) {
    const [count, mine] = await Promise.all([
      this.prisma.like.count({ where: { postId } }),
      this.prisma.like.findUnique({ where: { userId_postId: { userId, postId } } }),
    ]);
    return { liked: mine !== null, count };
  }

  private async commentLikeState(userId: number, commentId: number) {
    const [count, mine] = await Promise.all([
      this.prisma.commentLike.count({ where: { commentId } }),
      this.prisma.commentLike.findUnique({ where: { userId_commentId: { userId, commentId } } }),
    ]);
    return { liked: mine !== null, count };
  }

  private async ensurePost(postId: number) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) {
      throw new PostNotFoundError(postId);
    }
  }

  private async ensureComment(commentId: number) {
    const comment = await this.prisma.comment.findUnique({ where: { id: commentId } });
    if (!comment) {
      throw new CommentNotFoundError(commentId);
    }
  }
}

// Um listener no container do feed (delegação). Posts que o scroll infinito
// insere depois não existiam no DOMContentLoaded — o clique sobe até o
// container, que já estava lá. Curtir muda o botão na hora e desfaz se o
// fetch falhar. Enquanto a requisição está em voo, data-pending ignora
// outro clique (o que um <form> evitava com a navegação).
(function () {
  const root = document.querySelector('[data-feed-root]');
  if (!root) return;

  const currentUserId = Number(root.dataset.currentUserId);
  const HEART_PATH =
    'M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z';

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const actionEl = target?.closest('[data-action]');
    if (!actionEl || !root.contains(actionEl)) return;

    const action = actionEl.dataset.action;
    if (action === 'like-post' || action === 'like-comment') {
      toggleLike(actionEl);
    } else if (action === 'carousel-prev') {
      moveCarousel(actionEl.closest('[data-carousel]'), -1, false);
    } else if (action === 'carousel-next') {
      moveCarousel(actionEl.closest('[data-carousel]'), 1, false);
    } else if (action === 'carousel-goto') {
      moveCarousel(actionEl.closest('[data-carousel]'), Number(actionEl.dataset.index), true);
    } else if (action === 'edit-comment') {
      startEdit(actionEl);
    } else if (action === 'cancel-edit') {
      cancelEdit(actionEl);
    } else if (action === 'delete-comment') {
      deleteComment(actionEl);
    }
  });

  root.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !root.contains(form)) return;
    if (form.dataset.action === 'create-comment') {
      event.preventDefault();
      createComment(form);
    } else if (form.dataset.action === 'save-comment') {
      event.preventDefault();
      saveComment(form);
    }
  });

  const sentinel = document.getElementById('feed-sentinel');
  const list = document.getElementById('feed-list');
  const status = document.getElementById('feed-status');
  let nextCursor = root.dataset.nextCursor || '';
  let loading = false;

  if (sentinel && list && nextCursor) {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        loadMore(observer);
      }
    });
    observer.observe(sentinel);

    async function loadMore(observer) {
      if (loading || !nextCursor) return;
      loading = true;
      if (status) status.textContent = 'Carregando...';
      try {
        const res = await fetch(`/api/feed?cursor=${encodeURIComponent(nextCursor)}&limit=10`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error(await readError(res));
        const page = await res.json();
        list.querySelector('[data-feed-empty]')?.remove();
        for (const post of page.posts) {
          list.insertAdjacentHTML('beforeend', renderPost(post));
        }
        nextCursor = page.nextCursor ? String(page.nextCursor) : '';
        root.dataset.nextCursor = nextCursor;
        if (status) status.textContent = nextCursor ? '' : 'Fim do feed.';
        if (!nextCursor) observer.disconnect();
      } catch (err) {
        if (status) status.textContent = err.message || 'Não foi possível carregar mais posts.';
      } finally {
        loading = false;
      }
    }
  }

  async function toggleLike(button) {
    if (button.dataset.pending === '1') return;
    const article = button.closest('[data-post-id]');
    const commentEl = button.dataset.action === 'like-comment' ? button.closest('[data-comment-id]') : null;
    const id = commentEl ? commentEl.dataset.commentId : article?.dataset.postId;
    const url = commentEl ? `/api/comments/${id}/like` : `/api/posts/${id}/like`;
    const countEl = button.querySelector('[data-like-count]');
    const prevLiked = button.dataset.liked === '1';
    const prevCount = Number(countEl?.textContent ?? '0');
    const nextLiked = !prevLiked;
    const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));

    clearFlash(article);
    paintLike(button, nextLiked, nextCount);
    if (commentEl) {
      commentEl.dataset.likeCount = String(nextCount);
      sortComments(commentEl.parentElement);
    }
    button.dataset.pending = '1';
    button.style.opacity = '0.6';

    try {
      const res = await fetch(url, {
        method: nextLiked ? 'POST' : 'DELETE',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(await readError(res));
      const body = await res.json();
      paintLike(button, body.liked, body.count);
      if (commentEl) {
        commentEl.dataset.likeCount = String(body.count);
        sortComments(commentEl.parentElement);
      }
    } catch (err) {
      paintLike(button, prevLiked, prevCount);
      if (commentEl) {
        commentEl.dataset.likeCount = String(prevCount);
        sortComments(commentEl.parentElement);
      }
      showFlash(article, err.message || 'Não foi possível atualizar a curtida.');
    } finally {
      delete button.dataset.pending;
      button.style.opacity = '';
    }
  }

  async function createComment(form) {
    const article = form.closest('[data-post-id]');
    const submit = form.querySelector('button[type="submit"]');
    const content = new FormData(form).get('content');
    if (submit) submit.disabled = true;
    clearFlash(article);
    try {
      const res = await fetch(`/api/posts/${article.dataset.postId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const comment = await res.json();
      const list = article.querySelector('[data-comment-list]');
      list?.querySelector('[data-empty-comments]')?.remove();
      list?.insertAdjacentHTML('beforeend', renderComment(comment));
      sortComments(list);
      form.reset();
      adjustCommentCount(article, 1);
    } catch (err) {
      showFlash(article, err.message || 'Não foi possível comentar.');
    } finally {
      if (submit) submit.disabled = false;
    }
  }

  function startEdit(button) {
    const commentEl = button.closest('[data-comment-id]');
    const contentEl = commentEl?.querySelector('[data-comment-content]');
    if (!commentEl || !contentEl) return;
    const original = contentEl.textContent ?? '';
    const form = document.createElement('form');
    form.dataset.action = 'save-comment';
    form.dataset.original = original;
    form.className = 'mt-1';
    const textarea = document.createElement('textarea');
    textarea.name = 'content';
    textarea.rows = 2;
    textarea.required = true;
    textarea.className = 'w-full border rounded px-3 py-2 text-sm';
    textarea.value = original;
    const row = document.createElement('div');
    row.className = 'flex gap-2 mt-1';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'text-xs bg-slate-800 text-white rounded px-2 py-1';
    save.textContent = 'Salvar';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.dataset.action = 'cancel-edit';
    cancel.className = 'text-xs text-slate-500';
    cancel.textContent = 'Cancelar';
    row.append(save, cancel);
    form.append(textarea, row);
    contentEl.replaceWith(form);
    textarea.focus();
  }

  function cancelEdit(button) {
    const form = button.closest('form');
    if (!form) return;
    const paragraph = document.createElement('p');
    paragraph.dataset.commentContent = '';
    paragraph.className = 'text-sm text-slate-700 mt-1';
    paragraph.textContent = form.dataset.original ?? '';
    form.replaceWith(paragraph);
  }

  async function saveComment(form) {
    const commentEl = form.closest('[data-comment-id]');
    const article = form.closest('[data-post-id]');
    const submit = form.querySelector('button[type="submit"]');
    const content = new FormData(form).get('content');
    if (submit) submit.disabled = true;
    clearFlash(article);
    try {
      const res = await fetch(`/api/comments/${commentEl.dataset.commentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const comment = await res.json();
      const paragraph = document.createElement('p');
      paragraph.dataset.commentContent = '';
      paragraph.className = 'text-sm text-slate-700 mt-1';
      paragraph.textContent = comment.content;
      form.replaceWith(paragraph);
    } catch (err) {
      showFlash(article, err.message || 'Não foi possível editar o comentário.');
      if (submit) submit.disabled = false;
    }
  }

  async function deleteComment(button) {
    if (button.dataset.pending === '1') return;
    const commentEl = button.closest('[data-comment-id]');
    const article = button.closest('[data-post-id]');
    button.dataset.pending = '1';
    clearFlash(article);
    try {
      const res = await fetch(`/api/comments/${commentEl.dataset.commentId}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(await readError(res));
      const list = commentEl.parentElement;
      commentEl.remove();
      adjustCommentCount(article, -1);
      if (list && !list.querySelector('[data-comment-id]')) {
        list.insertAdjacentHTML(
          'beforeend',
          '<p data-empty-comments class="text-sm text-slate-500 py-3">Nenhum comentário ainda. Seja o primeiro.</p>',
        );
      }
    } catch (err) {
      showFlash(article, err.message || 'Não foi possível apagar o comentário.');
      delete button.dataset.pending;
    }
  }

  function paintLike(button, liked, count) {
    button.dataset.liked = liked ? '1' : '0';
    button.classList.toggle('text-rose-600', liked);
    button.classList.toggle('text-slate-500', !liked);
    const countEl = button.querySelector('[data-like-count]');
    if (countEl) countEl.textContent = String(count);
    const svg = button.querySelector('svg');
    if (svg) svg.setAttribute('fill', liked ? 'currentColor' : 'none');
  }

  function moveCarousel(carousel, step, absolute) {
    if (!carousel) return;
    const slides = [...carousel.querySelectorAll('[data-slide]')];
    if (slides.length === 0) return;
    const current = Number(carousel.dataset.index || '0');
    const next = absolute ? step : (current + step + slides.length) % slides.length;
    const normalized = (next + slides.length) % slides.length;
    slides.forEach((slide, index) => slide.classList.toggle('hidden', index !== normalized));
    carousel.querySelectorAll('[data-action="carousel-goto"]').forEach((dot, index) => {
      dot.classList.toggle('bg-slate-800', index === normalized);
      dot.classList.toggle('bg-slate-300', index !== normalized);
    });
    carousel.dataset.index = String(normalized);
  }

  function sortComments(list) {
    if (!list) return;
    const items = [...list.children].filter((el) => el.matches('[data-comment-id]'));
    items.sort((a, b) => {
      const byLikes = Number(b.dataset.likeCount) - Number(a.dataset.likeCount);
      if (byLikes !== 0) return byLikes;
      return (b.dataset.createdAt || '').localeCompare(a.dataset.createdAt || '');
    });
    for (const item of items) list.appendChild(item);
  }

  function adjustCommentCount(article, delta) {
    const el = article?.querySelector('[data-comment-count]');
    if (!el) return;
    el.textContent = String(Math.max(0, Number(el.textContent) + delta));
  }

  function showFlash(article, message) {
    const flash = article?.querySelector('[data-flash]');
    if (!flash) return;
    flash.textContent = message;
    flash.classList.remove('hidden');
  }

  function clearFlash(article) {
    const flash = article?.querySelector('[data-flash]');
    if (!flash) return;
    flash.textContent = '';
    flash.classList.add('hidden');
  }

  async function readError(res) {
    try {
      const body = await res.json();
      if (body?.error) return body.error;
    } catch {
      // resposta sem JSON
    }
    if (res.status === 401) return 'Sua sessão expirou. Entre de novo.';
    return 'Não foi possível concluir a ação.';
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('pt-BR');
  }

  function renderPost(post) {
    const images = post.images ?? [];
    const tags = post.tags ?? [];
    const comments = post.comments ?? [];
    const liked = Boolean(post.likedByMe);
    const likeCount = post._count?.likes ?? 0;
    const commentCount = post._count?.comments ?? comments.length;
    const singleImage =
      images.length === 1
        ? `<img src="${escapeHtml(images[0].url)}" alt="" class="mt-3 rounded-lg max-h-80 w-full object-cover" />`
        : '';
    const carousel = images.length > 1 ? renderCarousel(images) : '';
    const tagHtml =
      tags.length > 0
        ? `<div class="flex gap-2 mt-3 flex-wrap">${tags
            .map(
              (tag) =>
                `<span class="text-xs bg-slate-100 text-slate-600 rounded-full px-2 py-0.5">#${escapeHtml(tag.name)}</span>`,
            )
            .join('')}</div>`
        : '';
    const deleteForm =
      post.authorId === currentUserId
        ? `<form method="post" action="/posts/${post.id}/delete" class="ml-auto"><button type="submit" class="text-xs text-red-600 hover:underline">Apagar</button></form>`
        : '';
    const commentHtml =
      comments.length === 0
        ? '<p data-empty-comments class="text-sm text-slate-500 py-3">Nenhum comentário ainda. Seja o primeiro.</p>'
        : comments.map(renderComment).join('');

    return `<article class="bg-white rounded-lg shadow p-4" data-post-id="${post.id}">
      <header class="flex items-center justify-between">
        <p class="text-sm font-medium text-slate-800">${escapeHtml(post.author?.name ?? '')}</p>
        <p class="text-xs text-slate-400">${escapeHtml(formatDate(post.createdAt))}</p>
      </header>
      <a href="/posts/${post.id}" class="block group">
        <p class="text-slate-700 mt-2 group-hover:text-slate-900">${escapeHtml(post.content)}</p>
        ${singleImage}
      </a>
      ${carousel}
      ${tagHtml}
      <footer class="flex items-center gap-4 mt-3 pt-3 border-t border-slate-100">
        <button type="button" data-action="like-post" data-liked="${liked ? '1' : '0'}" title="Curtir" class="flex items-center gap-1.5 text-sm ${liked ? 'text-rose-600' : 'text-slate-500'} hover:text-rose-600">
          ${heartSvg(liked, 'w-5 h-5')}
          <span data-like-count>${likeCount}</span>
        </button>
        <span class="flex items-center gap-1.5 text-sm text-slate-500">
          <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M8.625 9.75h6.75m-6.75 3h4.5M12 20.25c4.97 0 9-3.694 9-8.25s-4.03-8.25-9-8.25-9 3.694-9 8.25c0 1.6.497 3.096 1.356 4.36.1.148.14.33.107.507l-.713 3.133 3.94-1.02c.16-.042.33-.02.48.043 1.15.49 2.45.767 3.83.767Z" /></svg>
          <span data-comment-count>${commentCount}</span>
        </span>
        ${deleteForm}
      </footer>
      <div class="mt-3">
        <form data-action="create-comment" class="flex flex-col gap-2">
          <textarea name="content" required rows="2" placeholder="Escreva um comentário..." class="w-full border rounded px-3 py-2 text-sm"></textarea>
          <button type="submit" class="self-end bg-slate-800 text-white text-sm rounded px-3 py-1.5 hover:bg-slate-700">Comentar</button>
        </form>
        <p data-flash class="hidden text-xs text-red-600 mt-2"></p>
        <div data-comment-list class="divide-y mt-2">${commentHtml}</div>
      </div>
    </article>`;
  }

  function renderCarousel(images) {
    const slides = images
      .map(
        (image, index) =>
          `<img src="${escapeHtml(image.url)}" alt="" data-slide class="rounded-lg max-h-80 w-full object-cover ${index === 0 ? '' : 'hidden'}" />`,
      )
      .join('');
    const dots = images
      .map(
        (_image, index) =>
          `<button type="button" data-action="carousel-goto" data-index="${index}" aria-label="Foto ${index + 1}" class="w-2 h-2 rounded-full ${index === 0 ? 'bg-slate-800' : 'bg-slate-300'}"></button>`,
      )
      .join('');
    return `<div class="relative mt-3" data-carousel data-index="0">
      ${slides}
      <button type="button" data-action="carousel-prev" aria-label="Foto anterior" class="absolute left-2 top-1/2 -translate-y-1/2 bg-white/90 rounded-full w-8 h-8 text-slate-800 shadow">&lsaquo;</button>
      <button type="button" data-action="carousel-next" aria-label="Próxima foto" class="absolute right-2 top-1/2 -translate-y-1/2 bg-white/90 rounded-full w-8 h-8 text-slate-800 shadow">&rsaquo;</button>
      <div class="flex justify-center gap-1.5 mt-2">${dots}</div>
    </div>`;
  }

  function renderComment(comment) {
    const liked = Boolean(comment.likedByMe);
    const likes = comment._count?.likes ?? 0;
    const mine =
      comment.authorId === currentUserId
        ? '<button type="button" data-action="edit-comment" class="text-xs text-slate-500 hover:underline">Editar</button><button type="button" data-action="delete-comment" class="text-xs text-red-600 hover:underline">Apagar</button>'
        : '';
    const createdAt = escapeHtml(comment.createdAt ?? '');
    return `<div class="py-3" data-comment-id="${comment.id}" data-like-count="${likes}" data-created-at="${createdAt}">
      <div class="flex items-center justify-between">
        <p class="text-sm font-medium text-slate-800">${escapeHtml(comment.author?.name ?? '')}</p>
        <p class="text-xs text-slate-400">${escapeHtml(formatDate(comment.createdAt))}</p>
      </div>
      <p class="text-sm text-slate-700 mt-1" data-comment-content>${escapeHtml(comment.content)}</p>
      <div class="flex items-center gap-3 mt-2">
        <button type="button" data-action="like-comment" data-liked="${liked ? '1' : '0'}" title="Curtir comentário" class="flex items-center gap-1 text-xs ${liked ? 'text-rose-600' : 'text-slate-500'} hover:text-rose-600">
          ${heartSvg(liked, 'w-4 h-4')}
          <span data-like-count>${likes}</span>
        </button>
        ${mine}
      </div>
    </div>`;
  }

  function heartSvg(liked, sizeClass) {
    return `<svg viewBox="0 0 24 24" class="${sizeClass}" fill="${liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="${HEART_PATH}" /></svg>`;
  }
})();

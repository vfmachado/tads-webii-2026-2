import { Router } from 'express';
import type { RequestLogin } from '../../application/commands/RequestLogin.js';
import type { VerifyLoginCode } from '../../application/commands/VerifyLoginCode.js';
import type { GetCurrentUser } from '../../application/queries/GetCurrentUser.js';
import type { ListLoginAttempts } from '../../application/queries/ListLoginAttempts.js';
import { listLoginAttemptsQuerySchema, loginSchema, verifyLoginCodeSchema } from './schemas.js';

/**
 * HEXAGONAL: rotas de autenticação. O Zod valida o formato; o caso de uso
 * recebe o contrato já tipado. `GET /auth/attempts` é query; os POST são commands.
 */
export function createAuthRoutes(useCases: {
  requestLogin: RequestLogin;
  verifyLoginCode: VerifyLoginCode;
  listLoginAttempts: ListLoginAttempts;
}): Router {
  const router = Router();

  router.post('/login', async (req, res) => {
    const input = loginSchema.parse(req.body);
    res.json(await useCases.requestLogin.execute(input));
  });

  router.post('/2fa/verify', async (req, res) => {
    const input = verifyLoginCodeSchema.parse(req.body);
    res.json(await useCases.verifyLoginCode.execute(input));
  });

  router.get('/attempts', async (req, res) => {
    const input = listLoginAttemptsQuerySchema.parse(req.query);
    res.json(await useCases.listLoginAttempts.execute(input));
  });

  return router;
}

/** `GET /me` lê o Bearer e a query de sessão. Sem token válido: 401, sem passar pelo domínio. */
export function createMeRoutes(getCurrentUser: GetCurrentUser): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const token = readBearer(req.header('authorization'));
    if (!token) {
      res.status(401).json({ error: 'Não autenticado' });
      return;
    }
    const me = await getCurrentUser.execute(token);
    if (!me) {
      res.status(401).json({ error: 'Não autenticado' });
      return;
    }
    res.json(me);
  });

  return router;
}

function readBearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1];
}

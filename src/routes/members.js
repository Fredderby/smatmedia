// Members API router.
import { Router } from 'express';
import { validateMember } from '../validation.js';
import { insertMember, healthCheck, DuplicateMemberError, recordDuplicateAttempt } from '../db.js';
import { languagesForApi } from '../data/languages.js';

export function membersRouter({ pool }) {
  const router = Router();

  // POST /api/members — validate + persist a Zonal Hub Membership.
  router.post('/api/members', async (req, res) => {
    const result = validateMember(req.body ?? {});
    if (!result.ok) {
      return res.status(422).json({ ok: false, errors: result.errors });
    }
    try {
      const { id } = await insertMember(pool, result.value);
      return res.status(201).json({ ok: true, id });
    } catch (err) {
      if (err instanceof DuplicateMemberError) {
        await recordDuplicateAttempt(pool, {
          member_type: result.value.member_type,
          identity_key: err.identityKey,
          country: result.value.country,
        }).catch(() => {});
        return res.status(409).json({
          ok: false,
          error: 'duplicate',
          message: 'This name, email and contact number are already registered.',
        });
      }
      // Log server-side without leaking secrets/PII; client gets a generic error.
      console.error('[members] insert failed:', err && err.code ? err.code : 'error');
      return res.status(500).json({ ok: false, error: 'server_error' });
    }
  });

  // GET /api/health
  router.get('/api/health', async (_req, res) => {
    const up = await healthCheck(pool);
    if (up) return res.status(200).json({ ok: true, db: 'up' });
    return res.status(503).json({ ok: false, db: 'down' });
  });

  // GET /api/languages — public curated list; no secrets.
  router.get('/api/languages', (_req, res) => {
    res.status(200).json(languagesForApi());
  });

  return router;
}

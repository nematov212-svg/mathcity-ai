import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../../config/env.js';
import { repository, AnnouncementModel } from '../../utils/repository.js';

export const announcementsRouter = Router();

/**
 * Helper to optionally extract authenticated user without rejecting unauthenticated requests
 */
function getOptionalUser(req: Request) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  try {
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, config.jwtSecret) as { userId: string };
    return repository.getUserById(decoded.userId) || null;
  } catch {
    return null;
  }
}

/**
 * GET /api/announcements/active
 * Returns all currently active announcements and advertisements for the mobile/web app.
 * If user is logged in and was registered <= 7 days ago, special offer with 30% discount is included.
 */

announcementsRouter.get('/active', (req: Request, res: Response) => {
  const user = getOptionalUser(req);
  const userCreatedAt = user?.createdAt;
  const userPlan = typeof req.query.userPlan === 'string' ? req.query.userPlan : undefined;
  const list = repository.getActiveAnnouncements(user || undefined, userCreatedAt, userPlan);
  const contest = repository.getLeaderboardContest();

  return res.json({
    success: true,
    data: list,
    meta: {
      total: list.length,
      serverTime: new Date().toISOString(),
      userCreatedAt: userCreatedAt || null,
      hasNewUserDiscount: user ? repository.isNewUserDiscountEligible(user).eligible : false,
      competition: {
        id: contest.id,
        title: contest.name,
        startDate: contest.startDate,
        endDate: contest.endDate,
        durationDays: contest.durationDays,
        rewards: contest.prizes,
      },
    },
  });
});

/**
 * POST /api/announcements/:id/dismiss
 * User dismissed this popup: hide it for 24 hours on the server
 */
announcementsRouter.post('/:id/dismiss', (req: Request, res: Response) => {
  const user = getOptionalUser(req);
  const id = String(req.params.id);
  if (user) {
    repository.dismissAnnouncement(user.id, id);
  }
  return res.json({
    success: true,
    message: 'E‘lon 24 soatga yopildi.',
    announcementId: id,
  });
});

/**
 * POST /api/announcements/:id/view | /api/ads/:id/impression
 * Increment announcement view/impression count
 */
announcementsRouter.post(['/:id/view', '/:id/impression'], (req: Request, res: Response) => {
  const id = String(req.params.id);
  const success = repository.incrementAnnouncementView(id);
  const item = repository.getAnnouncementById(id);
  const views = item?.views || 0;
  const clicks = item?.clicks || 0;
  const ctr = views > 0 ? Number(((clicks / views) * 100).toFixed(1)) : 0;
  return res.json({ success, views, clicks, ctr });
});

/**
 * POST /api/announcements/:id/click | /api/ads/:id/click
 * Increment announcement click count
 */
announcementsRouter.post('/:id/click', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const success = repository.incrementAnnouncementClick(id);
  const item = repository.getAnnouncementById(id);
  const views = item?.views || 0;
  const clicks = item?.clicks || 0;
  const ctr = views > 0 ? Number(((clicks / views) * 100).toFixed(1)) : 0;
  return res.json({ success, clicks, views, ctr });
});

/**
 * GET /api/announcements/:id | /api/ads/:id
 */
announcementsRouter.get('/:id', (req: Request, res: Response) => {
  const item = repository.getAnnouncementById(String(req.params.id));
  if (!item) {
    return res.status(404).json({ success: false, error: 'E‘lon topilmadi.' });
  }
  return res.json({ success: true, data: repository.serializeAnnouncement(item) });
});

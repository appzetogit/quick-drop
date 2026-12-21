import express from 'express';
import { authMiddleware } from '../auth/auth.middleware.js';
import { requireRoles } from '../roles/role.middleware.js';
import { enforceAdminAccess } from '../admin/enforceAdminAccess.middleware.js';
import { upload } from '../../middleware/upload.js';
import {
    discardHomeDraft,
    getHomeForAdmin,
    getPublishedHome,
    publishHome,
    restorePreviousHome,
    saveHomeDraft,
    saveHomeImage,
} from './websiteHome.service.js';

/** /v1/platform/website-home: the public read, and Master admin's editor. */
const router = express.Router();
// "Banners & pages", like the homepage video and the home-screen banners.
const adminOnly = [authMiddleware, requireRoles('ADMIN'), enforceAdminAccess('food', () => 'cms')];
const reply = (message, fn) => async (req, res, next) => {
    try {
        res.status(200).json({ success: true, message, data: await fn(req) });
    } catch (error) {
        next(error);
    }
};

router.get('/', reply('Website home page', getPublishedHome));
router.get('/admin', adminOnly, reply('Website home page', getHomeForAdmin));
router.put('/admin/draft', adminOnly, reply('Draft saved', (req) => saveHomeDraft(req.body?.content)));
router.delete('/admin/draft', adminOnly, reply('Draft discarded', discardHomeDraft));
router.post('/admin/publish', adminOnly, reply('Home page published', (req) => publishHome(req.body?.content)));
router.post('/admin/restore', adminOnly, reply('Went back to the previous version', restorePreviousHome));
router.post('/admin/image', adminOnly, upload.single('image'), reply('Image uploaded', (req) => saveHomeImage(req.file)));

export default router;

/**
 * Master > Website Home Page: draft, publish, go back, and what is refused.
 *
 * Run: node tests/website-home.smoke.mjs
 */
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { DEFAULT_HOME } from '../../Frontend/src/modules/LandingPage/content/defaults.js';

process.env.NODE_ENV = 'test';
process.env.MONGOMS_STARTUP_TIMEOUT ||= '180000';
let failed = 0;
const check = async (label, fn) => {
    try {
        await fn();
        console.log(`  PASS  ${label}`);
    } catch (err) {
        failed += 1;
        console.log(`  FAIL  ${label}\n        ${err.stack || err.message}`);
    }
};
const mongod = await MongoMemoryServer.create();
await mongoose.connect(mongod.getUri());
const home = await import('../src/core/cms/websiteHome.service.js');
const { default: routes } = await import('../src/core/cms/websiteHome.routes.js');
const page = (over = {}) => ({ ...structuredClone(DEFAULT_HOME), ...over });

await check('nothing saved: the site shows its built-in page', async () => {
    assert.deepEqual(await home.getPublishedHome(), { content: null, updatedAt: null });
});
await check('the built-in page passes unchanged, so opening and saving it changes nothing', () => {
    assert.deepEqual(home.normalizeHomeContent(page()), DEFAULT_HOME);
});
await check('a draft is not public', async () => {
    const d = await home.saveHomeDraft(page({ hero: { ...DEFAULT_HOME.hero, title: 'Secret draft' } }));
    assert.equal(d.draft.hero.title, 'Secret draft');
    assert.equal((await home.getPublishedHome()).content, null);
});
await check('publish, change, go back, and undo the going back', async () => {
    const one = page({ contact: { ...DEFAULT_HOME.contact, address: 'Main Bazaar\nPalampur' } });
    let a = await home.publishHome(one);
    assert.equal(a.draft, null);
    assert.equal((await home.getPublishedHome()).content.contact.address, 'Main Bazaar\nPalampur');
    await home.publishHome(page({ hero: { ...DEFAULT_HOME.hero, title: 'Second' } }));
    a = await home.restorePreviousHome();
    assert.equal(a.published.contact.address, 'Main Bazaar\nPalampur');
    a = await home.restorePreviousHome();
    assert.equal(a.published.hero.title, 'Second');
});
await check('order and hidden services are kept; unknown ones dropped', () => {
    const c = home.normalizeHomeContent(page({
        sections: [{ id: 'faq', visible: false }, { id: 'services' }, { id: 'evil' }, { id: 'faq' }],
        extra: 'x',
    }));
    assert.deepEqual(c.sections.slice(0, 2), [{ id: 'faq', visible: false }, { id: 'services', visible: true }]);
    assert.equal(c.sections.length, 7);
    assert.equal(c.sections[6].visible, false);
    assert.equal(c.extra, undefined);
});
await check('unsafe or broken links, email and phone are refused by name', () => {
    const bad = (over, re) => assert.throws(() => home.normalizeHomeContent(page(over)), re);
    for (const href of ['javascript:alert(1)', 'http://x.com', '//evil.com', '/\\evil.com', 'data:text/html,x']) {
        bad({ hero: { ...DEFAULT_HOME.hero, button_href: href } }, /Main button/);
    }
    bad({ links: { instagram: 'instagram.com/x' } }, /Instagram link/);
    bad({ contact: { map_url: '/order' } }, /Map link/);
    bad({ contact: { email: 'nope' } }, /email/);
    bad({ contact: { phone: 'call me' } }, /phone/);
    bad({ hero: {} }, /heading/);
});
await check('images: type is checked', async () => {
    await assert.rejects(() => home.saveHomeImage({ buffer: Buffer.from('<svg/>'), mimetype: 'image/svg+xml' }), /PNG, JPG or WebP/);
});
await check('visitors can read; only an admin can edit', async () => {
    const app = express();
    app.use(express.json());
    app.use('/h', routes);
    app.use((err, _q, res, _n) => res.status(err.statusCode || err.status || 500).json({ message: err.message }));
    const server = app.listen(0);
    const url = `http://127.0.0.1:${server.address().port}/h`;
    const open = await (await fetch(url)).json();
    assert.equal(open.data.content.hero.title, 'Second');
    assert.equal('draft' in open.data, false);
    for (const [m, p] of [['GET', '/admin'], ['PUT', '/admin/draft'], ['DELETE', '/admin/draft'], ['POST', '/admin/publish'], ['POST', '/admin/restore'], ['POST', '/admin/image']]) {
        assert.equal((await fetch(url + p, { method: m })).status, 401, `${m} ${p}`);
    }
    server.close();
});
await mongoose.disconnect();
await mongod.stop();
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll website home page checks passed');
process.exit(failed ? 1 : 0);

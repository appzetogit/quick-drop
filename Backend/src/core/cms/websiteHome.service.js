/**
 * The website home page's content (Master admin -> Website Home Page).
 *
 * Nothing saved yet = `content: null`, and the page shows the text built into
 * the site (Frontend/src/modules/LandingPage/content/defaults.js). Everything an
 * admin sends is rebuilt field by field here, so the record only ever holds
 * known keys, trimmed text and links a browser may safely open.
 */
import { ValidationError } from '../auth/errors.js';
import { saveMediaBuffer } from '../../services/storage.service.js';
import { WebsiteHome } from './websiteHome.model.js';

export const SECTION_IDS = ['services', 'how', 'account', 'video', 'earn', 'app', 'faq'];
export const SERVICE_KEYS = ['food', 'dailyneeds', 'medical', 'rides', 'parcel', 'services'];
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

/** A page on this site, https, or a phone/email link. Never javascript: or http:. */
const link = (v, label) => {
    const s = text(v, 500);
    if (!s) return '';
    if (/^\/(?![/\\])[^\s]*$/.test(s) || /^https:\/\/[^\s/]+[^\s]*$/i.test(s) || /^(tel:|mailto:)[^\s]+$/i.test(s)) return s;
    throw new ValidationError(`${label}: use a link that starts with https:// or a page such as /order`);
};
const webLink = (v, label) => {
    const s = link(v, label);
    if (s && !/^https:/i.test(s)) throw new ValidationError(`${label}: the link must start with https://`);
    return s;
};
const image = (v, label) => {
    const s = link(v, label);
    if (s && !/^(https:|\/)/i.test(s)) throw new ValidationError(`${label}: choose an image`);
    return s;
};
const email = (v) => {
    const s = text(v, 120);
    if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new ValidationError('Contact email is not a valid email address');
    return s;
};
const phone = (v, label) => {
    const s = text(v, 24);
    if (s && (!/^[+\d][\d\s()-]*$/.test(s) || s.replace(/\D/g, '').length < 8)) throw new ValidationError(`${label} is not a valid phone number`);
    return s;
};

/** Known keys once each, in the admin's order; anything left out goes last. */
const ordered = (raw, ids, key, build) => {
    const seen = new Set();
    const out = [];
    for (const item of list(raw, 50)) {
        const id = item?.[key];
        if (!ids.includes(id) || seen.has(id)) continue;
        seen.add(id);
        out.push(build(id, item));
    }
    for (const id of ids) if (!seen.has(id)) out.push(build(id, { visible: false }));
    return out;
};

export function normalizeHomeContent(raw) {
    const c = obj(raw);
    const brand = obj(c.brand), hero = obj(c.hero), services = obj(c.services), how = obj(c.how), account = obj(c.account);
    const video = obj(c.video), earn = obj(c.earn), app = obj(c.app), faq = obj(c.faq), contact = obj(c.contact), links = obj(c.links);

    if (!text(hero.title, 90)) throw new ValidationError('The main heading cannot be empty');

    return {
        brand: { name: text(brand.name, 30) || 'Quick Drop', logo_url: image(brand.logo_url, 'Logo') },
        seo: { title: text(obj(c.seo).title, 70), description: text(obj(c.seo).description, 170) },
        sections: ordered(c.sections, SECTION_IDS, 'id', (id, s) => ({ id, visible: s.visible !== false })),
        hero: {
            title: text(hero.title, 90),
            text: text(hero.text, 220),
            button_label: text(hero.button_label, 24) || 'Order now',
            button_href: link(hero.button_href, 'Main button') || '/order',
            image_url: image(hero.image_url, 'Main image'),
        },
        services: {
            title: text(services.title, 90),
            text: text(services.text, 220),
            items: ordered(services.items, SERVICE_KEYS, 'key', (key, s) => ({
                key,
                visible: s.visible !== false,
                name: text(s.name, 24),
                line: text(s.line, 140),
                points: list(s.points, 4).map((p) => text(p, 60)).filter(Boolean),
                button_label: text(s.button_label, 28),
                image_url: image(s.image_url, `${text(s.name, 24) || key} image`),
            })),
        },
        how: {
            title: text(how.title, 90),
            steps: list(how.steps, 3).map((s) => ({ title: text(s?.title, 40), text: text(s?.text, 180) })).filter((s) => s.title),
        },
        account: {
            title: text(account.title, 90),
            text: text(account.text, 220),
            points: list(account.points, 6).map((p) => ({ title: text(p?.title, 40), text: text(p?.text, 160) })).filter((p) => p.title),
        },
        video: { title: text(video.title, 90), text: text(video.text, 220) },
        earn: {
            title: text(earn.title, 90),
            text: text(earn.text, 220),
            items: list(earn.items, 4)
                .map((p, i) => ({
                    title: text(p?.title, 40),
                    text: text(p?.text, 160),
                    button_label: text(p?.button_label, 28),
                    button_href: link(p?.button_href, `Earn with us, card ${i + 1}`),
                }))
                .filter((p) => p.title),
        },
        app: { title: text(app.title, 90), text: text(app.text, 220) },
        faq: {
            title: text(faq.title, 90),
            items: list(faq.items, 20)
                .map((f) => ({ question: text(f?.question, 160), answer: text(f?.answer, 900) }))
                .filter((f) => f.question && f.answer),
        },
        contact: {
            title: text(contact.title, 90),
            phone: phone(contact.phone, 'Contact phone'),
            whatsapp: phone(contact.whatsapp, 'WhatsApp number'),
            email: email(contact.email),
            address: text(contact.address, 240),
            map_url: webLink(contact.map_url, 'Map link'),
            hours: text(contact.hours, 80),
        },
        links: {
            play_store: webLink(links.play_store, 'Play Store link'),
            app_store: webLink(links.app_store, 'App Store link'),
            facebook: webLink(links.facebook, 'Facebook link'),
            instagram: webLink(links.instagram, 'Instagram link'),
            x: webLink(links.x, 'X link'),
            youtube: webLink(links.youtube, 'YouTube link'),
            linkedin: webLink(links.linkedin, 'LinkedIn link'),
        },
        footer: { line: text(obj(c.footer).line, 140) },
    };
}

const QUERY = { scope: 'default' };
const read = () => WebsiteHome.findOne(QUERY).lean();

/** What visitors get. Never includes the draft. */
export async function getPublishedHome() {
    const doc = await read();
    return { content: doc?.published || null, updatedAt: doc?.published_at || null };
}

export async function getHomeForAdmin() {
    const doc = await read();
    return {
        published: doc?.published || null,
        publishedAt: doc?.published_at || null,
        draft: doc?.draft || null,
        draftAt: doc?.draft_at || null,
        canGoBack: Boolean(doc?.previous_at),
        previousAt: doc?.previous_at || null,
    };
}

export async function saveHomeDraft(content) {
    await WebsiteHome.updateOne(QUERY, { $set: { draft: normalizeHomeContent(content), draft_at: new Date() } }, { upsert: true });
    return getHomeForAdmin();
}

export async function publishHome(content) {
    const next = normalizeHomeContent(content);
    const doc = await read();
    const now = new Date();
    await WebsiteHome.updateOne(
        QUERY,
        // `previous` may be null: that means the text built into the site.
        { $set: { published: next, published_at: now, draft: null, draft_at: null, previous: doc?.published || null, previous_at: now } },
        { upsert: true },
    );
    return getHomeForAdmin();
}

/** Swaps the live page with the one before it, so doing it twice undoes it. */
export async function restorePreviousHome() {
    const doc = await read();
    if (!doc?.previous_at) throw new ValidationError('There is no earlier version to go back to');
    const now = new Date();
    await WebsiteHome.updateOne(QUERY, {
        $set: { published: doc.previous, published_at: now, previous: doc.published, previous_at: now, draft: null, draft_at: null },
    });
    return getHomeForAdmin();
}

export async function discardHomeDraft() {
    await WebsiteHome.updateOne(QUERY, { $set: { draft: null, draft_at: null } });
    return getHomeForAdmin();
}

export async function saveHomeImage(file) {
    if (!file?.buffer?.length) throw new ValidationError('Choose an image');
    if (!IMAGE_TYPES.includes(String(file.mimetype).toLowerCase())) throw new ValidationError('Use a PNG, JPG or WebP image');
    if (file.buffer.length > 5 * 1024 * 1024) throw new ValidationError('The image must be under 5 MB');
    const stored = await saveMediaBuffer(file.buffer, 'landing', { mimeType: file.mimetype });
    return { url: stored.url };
}

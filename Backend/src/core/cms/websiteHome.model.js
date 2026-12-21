import mongoose from 'mongoose';

/**
 * What the website home page (quickdropsindia.com) says and shows.
 *
 * One record. `published` is what visitors get; `draft` is only ever sent to an
 * admin; `previous` is the version before the last publish, for going back.
 * Kept out of LandingPageSetting because that record is public in full.
 */
const websiteHomeSchema = new mongoose.Schema(
    {
        scope: { type: String, default: 'default', unique: true },
        published: { type: mongoose.Schema.Types.Mixed, default: null },
        published_at: { type: Date, default: null },
        draft: { type: mongoose.Schema.Types.Mixed, default: null },
        draft_at: { type: Date, default: null },
        previous: { type: mongoose.Schema.Types.Mixed, default: null },
        previous_at: { type: Date, default: null },
    },
    { timestamps: true, minimize: false, collection: 'website_home_page' },
);

export const WebsiteHome = mongoose.models.WebsiteHome || mongoose.model('WebsiteHome', websiteHomeSchema);

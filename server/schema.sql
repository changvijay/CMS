-- PostgreSQL Schema Definition for CMS Application

-- Create users table
CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    email_address VARCHAR(255) NOT NULL UNIQUE,
    phone_number VARCHAR(20),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Create instagram_accounts table
CREATE TABLE IF NOT EXISTS instagram_accounts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    page_name VARCHAR(255) NOT NULL,
    access_token TEXT NOT NULL,
    page_id VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_instagram_accounts_user
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
);

-- Create Youtube_accounts table
CREATE TABLE IF NOT EXISTS Youtube_accounts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    channel_name VARCHAR(255) NOT NULL,
    access_token TEXT NOT NULL,
    playlist_id VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_youtube_accounts_user
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
);

-- Create Indexes for optimization
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email_address);
CREATE INDEX IF NOT EXISTS idx_instagram_accounts_user_id ON instagram_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_youtube_accounts_user_id ON Youtube_accounts(user_id);

-- Daily Instagram account metrics (one row per account per IST day)
CREATE TABLE IF NOT EXISTS ig_daily_metrics (
    account_id BIGINT NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
    metric_date DATE NOT NULL,
    reach BIGINT,
    views BIGINT,
    likes BIGINT,
    comments BIGINT,
    saves BIGINT,
    shares BIGINT,
    total_interactions BIGINT,
    accounts_engaged BIGINT,
    profile_links_taps BIGINT,
    follower_change BIGINT,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, metric_date)
);

-- Daily YouTube channel metrics
CREATE TABLE IF NOT EXISTS yt_daily_metrics (
    account_id BIGINT NOT NULL REFERENCES Youtube_accounts(id) ON DELETE CASCADE,
    metric_date DATE NOT NULL,
    views BIGINT,
    likes BIGINT,
    comments BIGINT,
    shares BIGINT,
    minutes_watched BIGINT,
    subs_gained BIGINT,
    subs_lost BIGINT,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, metric_date)
);

-- Per-post / per-video metric snapshots, one row per item per capture day
CREATE TABLE IF NOT EXISTS media_snapshots (
    platform VARCHAR(20) NOT NULL,
    account_id BIGINT NOT NULL,
    media_id VARCHAR(100) NOT NULL,
    captured_on DATE NOT NULL,
    title TEXT,
    media_type VARCHAR(40),
    permalink TEXT,
    thumbnail_url TEXT,
    published_at TIMESTAMPTZ,
    reach BIGINT,
    views BIGINT,
    likes BIGINT,
    comments BIGINT,
    saves BIGINT,
    shares BIGINT,
    PRIMARY KEY (platform, account_id, media_id, captured_on)
);

CREATE INDEX IF NOT EXISTS idx_ig_daily_date ON ig_daily_metrics(metric_date);
CREATE INDEX IF NOT EXISTS idx_yt_daily_date ON yt_daily_metrics(metric_date);
CREATE INDEX IF NOT EXISTS idx_media_snapshots_acct ON media_snapshots(platform, account_id, captured_on);

-- ---------------------------------------------------------------------------
-- Deeper metrics (additive; safe to re-run)
-- ---------------------------------------------------------------------------
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS total_interactions BIGINT;
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS reposts BIGINT;
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS profile_visits BIGINT;
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS follows BIGINT;
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS replies BIGINT;
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS link_clicks BIGINT;
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS skip_rate NUMERIC;            -- percent of plays skipped in the first 3 seconds (reels)
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS avg_watch_seconds NUMERIC;    -- reels average watch time
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS total_watch_seconds NUMERIC;  -- reels total play time incl. replays
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;     -- YouTube video length
ALTER TABLE media_snapshots ADD COLUMN IF NOT EXISTS extra JSONB;                  -- breakdowns, YouTube per-video analytics, anything else

ALTER TABLE ig_daily_metrics ADD COLUMN IF NOT EXISTS replies BIGINT;
ALTER TABLE ig_daily_metrics ADD COLUMN IF NOT EXISTS reposts BIGINT;

ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS engaged_views BIGINT;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS avg_view_duration NUMERIC;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS avg_view_percentage NUMERIC;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS playlist_adds BIGINT;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS playlist_removes BIGINT;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS dislikes BIGINT;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS card_impressions BIGINT;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS card_clicks BIGINT;
ALTER TABLE yt_daily_metrics ADD COLUMN IF NOT EXISTS premium_views BIGINT;

-- ---------------------------------------------------------------------------
-- Instagram keyword auto-replies
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS automation_rules (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id BIGINT NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    triggers TEXT[] NOT NULL DEFAULT ARRAY['comment','dm'],
    keywords TEXT[] NOT NULL,
    match_type VARCHAR(20) NOT NULL DEFAULT 'contains',
    media_id VARCHAR(40),
    reply_text TEXT NOT NULL DEFAULT '',
    link_url TEXT NOT NULL DEFAULT '',
    comment_reply_text TEXT,
    disclose_automation BOOLEAN NOT NULL DEFAULT TRUE,
    cooldown_hours INTEGER NOT NULL DEFAULT 24,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One row per handled comment / message: doubles as the dedupe key (webhooks are retried) and the activity log
CREATE TABLE IF NOT EXISTS automation_events (
    id BIGSERIAL PRIMARY KEY,
    account_id BIGINT NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
    rule_id BIGINT REFERENCES automation_rules(id) ON DELETE SET NULL,
    source VARCHAR(10) NOT NULL,
    event_key VARCHAR(120) NOT NULL,
    sender_id VARCHAR(60),
    sender_username VARCHAR(120),
    trigger_text TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'processing',
    skip_reason VARCHAR(60),
    error_code INTEGER,
    error_message TEXT,
    message_id VARCHAR(120),
    message_text TEXT,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (account_id, source, event_key)
);

-- Instagram webhooks identify the account by its professional account id (user_id), not the id the API returns as `id`
ALTER TABLE instagram_accounts ADD COLUMN IF NOT EXISTS ig_user_id VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_instagram_accounts_ig_user_id ON instagram_accounts(ig_user_id);

CREATE INDEX IF NOT EXISTS idx_automation_rules_account ON automation_rules(account_id);
CREATE INDEX IF NOT EXISTS idx_automation_events_cooldown ON automation_events(rule_id, sender_id, created_at);
CREATE INDEX IF NOT EXISTS idx_automation_events_account_time ON automation_events(account_id, created_at DESC);

-- Rules can target everything, all reels, all posts, or one specific reel/post
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS scope VARCHAR(10) NOT NULL DEFAULT 'all';
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS media_label TEXT;
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS media_permalink TEXT;
UPDATE automation_rules SET scope = 'specific' WHERE media_id IS NOT NULL AND scope = 'all';

-- ---------------------------------------------------------------------------
-- LinkedIn accounts (connected with the "Connect LinkedIn" button, refreshed automatically)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS linkedin_accounts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    member_id VARCHAR(100) NOT NULL,             -- the company page URN, e.g. urn:li:organization:12345
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    picture_url TEXT,
    access_token TEXT NOT NULL,
    access_token_expires_at TIMESTAMPTZ NOT NULL,
    refresh_token TEXT,                          -- only issued when LinkedIn enables refresh tokens for the app
    refresh_token_expires_at TIMESTAMPTZ,
    scope TEXT,
    last_refresh_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_linkedin_accounts_user_id ON linkedin_accounts(user_id);
ALTER TABLE linkedin_accounts ADD COLUMN IF NOT EXISTS vanity_name VARCHAR(255);  -- linkedin.com/company/<vanity_name>

-- Daily LinkedIn company page metrics (LinkedIn day buckets are UTC days; it keeps 12 months)
CREATE TABLE IF NOT EXISTS li_daily_metrics (
    account_id BIGINT NOT NULL REFERENCES linkedin_accounts(id) ON DELETE CASCADE,
    metric_date DATE NOT NULL,
    impressions BIGINT,
    unique_impressions BIGINT,
    clicks BIGINT,
    likes BIGINT,                 -- all reactions
    comments BIGINT,
    shares BIGINT,                -- reposts
    page_views BIGINT,
    unique_page_views BIGINT,
    desktop_page_views BIGINT,
    mobile_page_views BIGINT,
    organic_follower_gain BIGINT,
    paid_follower_gain BIGINT,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, metric_date)
);
CREATE INDEX IF NOT EXISTS idx_li_daily_date ON li_daily_metrics(metric_date);

-- ---------------------------------------------------------------------------
-- Social Post: publishing to Instagram, Facebook, LinkedIn and YouTube
-- ---------------------------------------------------------------------------
-- Facebook Pages, connected with the "Connect Facebook" button. Page tokens made from a long-lived user token do not expire.
CREATE TABLE IF NOT EXISTS facebook_pages (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_id VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    picture_url TEXT,
    page_access_token TEXT NOT NULL,
    ig_user_id VARCHAR(100),                    -- the Instagram professional account linked to this page, if any
    scope TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, page_id)
);
CREATE INDEX IF NOT EXISTS idx_facebook_pages_user_id ON facebook_pages(user_id);

-- LinkedIn can now hold personal profiles (urn:li:person:...) as well as company pages
ALTER TABLE linkedin_accounts ADD COLUMN IF NOT EXISTS account_type VARCHAR(20) NOT NULL DEFAULT 'organization';

-- Lets us tell whether a stored YouTube refresh token is allowed to upload
ALTER TABLE Youtube_accounts ADD COLUMN IF NOT EXISTS scope TEXT;
ALTER TABLE Youtube_accounts ADD COLUMN IF NOT EXISTS channel_id VARCHAR(100);
ALTER TABLE Youtube_accounts ADD COLUMN IF NOT EXISTS picture_url TEXT;

-- Files uploaded for posts (stored in Google Cloud Storage)
CREATE TABLE IF NOT EXISTS media_assets (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    gcs_key TEXT NOT NULL,
    public_url TEXT NOT NULL,
    file_name TEXT,
    mime VARCHAR(100) NOT NULL,
    bytes BIGINT,
    width INTEGER,
    height INTEGER,
    duration_s NUMERIC,
    uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_media_assets_user ON media_assets(user_id);

-- One post made in the wizard; it fans out to one target per platform account
CREATE TABLE IF NOT EXISTS posts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'draft',          -- draft | scheduled | publishing | done | partial | failed
    wizard_state JSONB NOT NULL DEFAULT '{}'::jsonb,      -- everything the wizard needs to reopen the draft
    schedule_at TIMESTAMPTZ,
    timezone VARCHAR(60),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS post_targets (
    id BIGSERIAL PRIMARY KEY,
    post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    platform VARCHAR(20) NOT NULL,                         -- instagram | facebook | linkedin | youtube
    account_id BIGINT NOT NULL,
    post_type VARCHAR(30) NOT NULL,
    fields JSONB NOT NULL DEFAULT '{}'::jsonb,             -- the final per-platform payload
    status VARCHAR(20) NOT NULL DEFAULT 'pending',         -- pending | scheduled | publishing | done | failed
    step VARCHAR(20),                                      -- upload | container | poll | publish | done
    schedule_at TIMESTAMPTZ,
    native_scheduled BOOLEAN NOT NULL DEFAULT FALSE,       -- the platform itself holds the schedule (Facebook, YouTube)
    external_id TEXT,
    permalink TEXT,
    error_code INTEGER,
    error_message TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_post_targets_post ON post_targets(post_id);
CREATE INDEX IF NOT EXISTS idx_post_targets_due ON post_targets(status, schedule_at);

-- Auto-replies made for one post in the wizard
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS post_target_id BIGINT REFERENCES post_targets(id) ON DELETE SET NULL;
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS public_reply_variants TEXT[];
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS send_dm BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS dm_buttons JSONB;               -- [{ title, url }]
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS quick_replies JSONB;            -- [{ title }]
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS require_follow BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS active_from TIMESTAMPTZ;
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS active_until TIMESTAMPTZ;
ALTER TABLE automation_events ADD COLUMN IF NOT EXISTS keyword_matched TEXT;
ALTER TABLE automation_events ADD COLUMN IF NOT EXISTS public_reply_text TEXT;
ALTER TABLE automation_events ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ;
ALTER TABLE automation_events ADD COLUMN IF NOT EXISTS comment_id VARCHAR(120);
ALTER TABLE post_targets ADD COLUMN IF NOT EXISTS note TEXT;           -- e.g. "Thumbnail not set: …" when the post itself succeeded
ALTER TABLE automation_events ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;

-- Instagram long-lived tokens are renewed automatically (every 7 days, each renewal lasts 60 days)
ALTER TABLE instagram_accounts ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;
ALTER TABLE instagram_accounts ADD COLUMN IF NOT EXISTS token_refreshed_at TIMESTAMPTZ;
ALTER TABLE instagram_accounts ADD COLUMN IF NOT EXISTS last_refresh_error TEXT;
ALTER TABLE instagram_accounts ADD COLUMN IF NOT EXISTS last_refresh_failed_at TIMESTAMPTZ;

-- LinkedIn: wait before retrying a failed token renewal
ALTER TABLE linkedin_accounts ADD COLUMN IF NOT EXISTS last_refresh_failed_at TIMESTAMPTZ;
-- Set when LinkedIn rejects the token and renewing with the refresh token fails too: the user must reconnect
ALTER TABLE linkedin_accounts ADD COLUMN IF NOT EXISTS token_invalid_at TIMESTAMPTZ;
-- The LinkedIn app (client id) that issued the stored tokens. A refresh token only works with that app, so a copy of
-- this site running with a different LinkedIn app (sharing the database) must not try to renew or flag them.
ALTER TABLE linkedin_accounts ADD COLUMN IF NOT EXISTS client_id VARCHAR(100);
ALTER TABLE instagram_accounts ADD COLUMN IF NOT EXISTS profile_picture_url TEXT;

-- Step-by-step log of Connect Instagram / Connect Facebook attempts, shown on the Accounts page.
-- In the database (not a file) so a sign-in started on one server and finished on another reads as one story.
CREATE TABLE IF NOT EXISTS oauth_log (
    id BIGSERIAL PRIMARY KEY,
    flow_id VARCHAR(32) NOT NULL,
    platform VARCHAR(20) NOT NULL,
    user_id BIGINT,
    seq INTEGER NOT NULL,
    step TEXT NOT NULL,
    details JSONB,
    server VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS oauth_log_user_idx ON oauth_log (user_id, id DESC);

-- ---------------------------------------------------------------------------
-- Facebook Page insights: one row per Page per day (same idea as ig_/yt_/li_daily_metrics).
-- NULL = Facebook did not return that metric; 0 = it did, and nothing happened that day.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fb_daily_metrics (
    account_id BIGINT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
    metric_date DATE NOT NULL,
    views BIGINT,                  -- page_media_view
    reach BIGINT,                  -- page_total_media_view_unique
    engagements BIGINT,            -- page_post_engagements
    reactions BIGINT,              -- page_actions_post_reactions_total (all types)
    follows BIGINT,
    unfollows BIGINT,
    followers_total BIGINT,        -- running total at the end of the day
    page_visits BIGINT,
    actions BIGINT,                -- clicks on contact info / call-to-action button
    new_conversations BIGINT,
    video_views BIGINT,
    video_views_organic BIGINT,
    video_views_paid BIGINT,
    video_autoplayed BIGINT,
    video_click_to_play BIGINT,
    video_complete_30s BIGINT,
    video_repeat_views BIGINT,
    watch_minutes NUMERIC,
    views_followers BIGINT,        -- page_media_view broken down by is_from_followers
    views_non_followers BIGINT,
    views_organic BIGINT,          -- page_media_view broken down by is_from_ads
    views_ads BIGINT,
    reactions_by_type JSONB,       -- e.g. {"like": 3, "love": 1}
    synced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, metric_date)
);
CREATE INDEX IF NOT EXISTS idx_fb_daily_date ON fb_daily_metrics(metric_date);

-- Waiting list sign-ups from the login page. One row per email; signing up again updates it.
CREATE TABLE IF NOT EXISTS waitlist (
    id BIGSERIAL PRIMARY KEY,
    email_address VARCHAR(255) NOT NULL UNIQUE,
    phone_number VARCHAR(20) NOT NULL,
    instagram_accounts SMALLINT NOT NULL DEFAULT 0 CHECK (instagram_accounts BETWEEN 0 AND 50),
    facebook_pages SMALLINT NOT NULL DEFAULT 0 CHECK (facebook_pages BETWEEN 0 AND 50),
    linkedin_pages SMALLINT NOT NULL DEFAULT 0 CHECK (linkedin_pages BETWEEN 0 AND 50),
    youtube_channels SMALLINT NOT NULL DEFAULT 0 CHECK (youtube_channels BETWEEN 0 AND 50),
    profile_links TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------------
-- Scripts workspace (ported from the ScriptVault app): scripts, categories,
-- goals, to-dos, and the AI assistant (per-user provider keys, niches, daily idea).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS script_categories (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    color VARCHAR(7) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_script_categories_name ON script_categories(user_id, lower(name));

CREATE TABLE IF NOT EXISTS script_goals (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    target_value INT NOT NULL DEFAULT 10 CHECK (target_value >= 1),
    current_progress INT NOT NULL DEFAULT 0 CHECK (current_progress >= 0),
    deadline DATE,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_script_goals_user ON script_goals(user_id);

CREATE TABLE IF NOT EXISTS scripts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    reference TEXT NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed')),
    deadline DATE,
    goal_id BIGINT REFERENCES script_goals(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    modified_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_scripts_user ON scripts(user_id, modified_at DESC);
CREATE INDEX IF NOT EXISTS idx_scripts_deadline ON scripts(user_id, deadline);

-- Folders group scripts by project (one level: a folder holds scripts, not other folders).
CREATE TABLE IF NOT EXISTS script_folders (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL,
    color VARCHAR(7) NOT NULL DEFAULT '#6366F1',
    description TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_script_folders_name ON script_folders(user_id, lower(name));
ALTER TABLE scripts ADD COLUMN IF NOT EXISTS folder_id BIGINT REFERENCES script_folders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_scripts_folder ON scripts(user_id, folder_id);

CREATE TABLE IF NOT EXISTS script_category_links (
    script_id BIGINT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
    category_id BIGINT NOT NULL REFERENCES script_categories(id) ON DELETE CASCADE,
    PRIMARY KEY (script_id, category_id)
);
CREATE INDEX IF NOT EXISTS idx_script_category_links_cat ON script_category_links(category_id);

CREATE TABLE IF NOT EXISTS script_todos (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text VARCHAR(500) NOT NULL,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    priority VARCHAR(6) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
    due_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_script_todos_user ON script_todos(user_id);

CREATE TABLE IF NOT EXISTS script_niches (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(120) NOT NULL,
    language VARCHAR(40) NOT NULL DEFAULT 'English',
    description TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_script_niches_user ON script_niches(user_id);

-- Per-user Scripts settings: which AI providers are on and their model, the order of the AI buttons,
-- saved custom prompts, the active niche, and whether the default categories were added once already.
CREATE TABLE IF NOT EXISTS script_settings (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    categories_seeded BOOLEAN NOT NULL DEFAULT FALSE,
    active_provider VARCHAR(20),
    providers JSONB NOT NULL DEFAULT '{}',
    action_prefs JSONB NOT NULL DEFAULT '{}',
    active_niche_id BIGINT REFERENCES script_niches(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- The user's own AI provider keys, AES-256-GCM encrypted (server/utils/secretBox.js). Never sent back to the browser.
CREATE TABLE IF NOT EXISTS script_ai_keys (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider VARCHAR(20) NOT NULL,
    ciphertext TEXT NOT NULL,
    iv TEXT NOT NULL,
    tag TEXT NOT NULL,
    last4 VARCHAR(4) NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, provider)
);

CREATE TABLE IF NOT EXISTS script_daily_ideas (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    niche_id BIGINT NOT NULL REFERENCES script_niches(id) ON DELETE CASCADE,
    idea_date DATE NOT NULL,
    payload JSONB NOT NULL,
    accepted_script_id BIGINT REFERENCES scripts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, niche_id, idea_date)
);

-- Long-lived sign-in sessions: one row per signed-in device, kept until logout.
-- Only SHA-256 hashes of refresh tokens are stored. The previous hash stays valid for a short
-- grace window so two requests refreshing at the same moment don't sign the device out.
CREATE TABLE IF NOT EXISTS user_sessions (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL UNIQUE,
    prev_token_hash CHAR(64),
    rotated_at TIMESTAMPTZ,
    device VARCHAR(200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_prev_hash ON user_sessions (prev_token_hash);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions (user_id);

-- AI video reports: one row per analysis (a published video's Update, or a video checked before upload).
-- Viewing a report reads the latest row; only Update / Analyze calls the AI. The video itself is never stored.
CREATE TABLE IF NOT EXISTS video_ai_reports (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(12) NOT NULL CHECK (kind IN ('published', 'preupload')),
    platform VARCHAR(20),
    account_id BIGINT,
    media_id VARCHAR(100),
    title TEXT,
    thumbnail_url TEXT,
    provider VARCHAR(20) NOT NULL,
    model VARCHAR(80) NOT NULL,
    score SMALLINT,
    report JSONB NOT NULL,
    metrics_used JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_video_ai_reports_media ON video_ai_reports (user_id, platform, media_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_video_ai_reports_recent ON video_ai_reports (user_id, created_at DESC);

-- Scheduled jobs: which run is done, so the nightly update happens once a day even with several server instances,
-- a restart, or both the built-in timer and Cloud Scheduler asking for it.
CREATE TABLE IF NOT EXISTS job_runs (
    name VARCHAR(50) PRIMARY KEY,
    period VARCHAR(20) NOT NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ
);

-- "Update data" is limited to once an hour per user; this is when the last one started.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_manual_sync_at TIMESTAMPTZ;

-- Personal API keys for AI agents (the MCP server at /mcp). Only a sha256 hash is stored; the key is shown once.
CREATE TABLE IF NOT EXISTS api_keys (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    key_prefix VARCHAR(12) NOT NULL,
    key_hash CHAR(64) NOT NULL UNIQUE,
    can_write BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys (user_id);

-- Messenger policy events from Meta (warning / block / unblock), received at /api/webhooks/facebook.
-- source_id is the id Meta sent (normally a Facebook Page id); ig_user_id is the Instagram account it was matched to.
-- No foreign keys: several users can connect the same account, and events for unknown Pages are kept too.
CREATE TABLE IF NOT EXISTS account_policy_events (
    id BIGSERIAL PRIMARY KEY,
    source_id VARCHAR(100) NOT NULL,
    ig_user_id VARCHAR(100),
    action VARCHAR(30) NOT NULL,
    reason TEXT,
    event_time TIMESTAMPTZ NOT NULL,
    raw_payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (source_id, event_time, action)          -- Meta retries deliveries
);
CREATE INDEX IF NOT EXISTS idx_account_policy_events_ig ON account_policy_events (ig_user_id, event_time DESC);

-- ---------------------------------------------------------------------------
-- Account health: what Meta tells us about restrictions and content, plus what we notice ourselves
-- ---------------------------------------------------------------------------
-- One row per problem or change. source: page_integrity | facebook_feed | missing_media | publish_error | copyright.
-- status: pending (seen once, not reported yet) | open | resolved | info (history only, nothing to act on).
-- source_id is the Facebook Page id or the Instagram user id. No foreign keys, same as account_policy_events.
CREATE TABLE IF NOT EXISTS account_health_events (
    id BIGSERIAL PRIMARY KEY,
    source VARCHAR(30) NOT NULL,
    platform VARCHAR(20) NOT NULL,
    source_id VARCHAR(100) NOT NULL,
    ig_user_id VARCHAR(100),
    event_key VARCHAR(250) NOT NULL,
    event_type VARCHAR(40) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'open',
    message TEXT,
    content_id VARCHAR(100),
    permalink TEXT,
    details JSONB,
    event_time TIMESTAMPTZ NOT NULL,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (source, source_id, event_key)
);
CREATE INDEX IF NOT EXISTS idx_account_health_events_source ON account_health_events (source_id, event_time DESC);
CREATE INDEX IF NOT EXISTS idx_account_health_events_ig ON account_health_events (ig_user_id, event_time DESC);

-- The latest answer of Meta's page_status API, one row per Facebook Page
CREATE TABLE IF NOT EXISTS page_integrity_status (
    page_id VARCHAR(100) PRIMARY KEY,
    status VARCHAR(20),                              -- ok | warning | restricted | suspended; NULL = never read
    violations JSONB NOT NULL DEFAULT '[]'::jsonb,
    restrictions JSONB NOT NULL DEFAULT '[]'::jsonb,
    recommended_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    action_events JSONB NOT NULL DEFAULT '[]'::jsonb,
    checked_at TIMESTAMPTZ,                          -- last successful read
    last_error TEXT,                                 -- why the most recent read failed, if it did
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- "Delete my data" requests sent by Facebook / Instagram. `deleted` holds how much of each thing was removed, never the data.
CREATE TABLE IF NOT EXISTS data_deletion_requests (
    id BIGSERIAL PRIMARY KEY,
    confirmation_code VARCHAR(40) NOT NULL UNIQUE,
    provider VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'completed',
    deleted JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Whose Facebook login connected the Page: deauthorize and data deletion requests name that person, not the Page
ALTER TABLE facebook_pages ADD COLUMN IF NOT EXISTS fb_user_id VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_facebook_pages_fb_user ON facebook_pages (fb_user_id);
CREATE INDEX IF NOT EXISTS idx_facebook_pages_page ON facebook_pages (page_id);
-- Set when the person removed our app; nothing is synced or sent for the account until it is connected again
ALTER TABLE facebook_pages ADD COLUMN IF NOT EXISTS deauthorized_at TIMESTAMPTZ;
ALTER TABLE instagram_accounts ADD COLUMN IF NOT EXISTS deauthorized_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- Agencies: a separate, view-only login that sees the account health of the CMS users mapped to it
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agencies (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,              -- the login, always lower case
    password_hash VARCHAR(255) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Which CMS users' accounts an agency can see. Only the owner (user 1) edits this.
CREATE TABLE IF NOT EXISTS agency_users (
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (agency_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_agency_users_user ON agency_users (user_id);
-- Single accounts an agency unmapped from itself. It can't undo that; the owner deletes the row to give the account back.
CREATE TABLE IF NOT EXISTS agency_unmapped_accounts (
    id BIGSERIAL PRIMARY KEY,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    platform VARCHAR(20) NOT NULL,
    source_id VARCHAR(100) NOT NULL,                 -- as in account_daily_checks, so connecting the account again doesn't bring it back
    name VARCHAR(255),
    unmapped_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (agency_id, platform, source_id)
);

-- The morning check: one row per account per day. source_id is the Facebook Page id or the Instagram user id, as in
-- account_health_events. The flags are attention | clear | unchecked | not_applicable. Rows are kept for 30 days.
CREATE TABLE IF NOT EXISTS account_daily_checks (
    platform VARCHAR(20) NOT NULL,
    source_id VARCHAR(100) NOT NULL,
    check_date DATE NOT NULL,                        -- the day in India
    checked_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    features VARCHAR(20) NOT NULL,
    removed_content VARCHAR(20) NOT NULL,
    recommendations VARCHAR(20) NOT NULL,
    reasons JSONB NOT NULL DEFAULT '[]'::jsonb,      -- the problems found, in words
    numbers JSONB NOT NULL DEFAULT '{}'::jsonb,      -- followers, posts, reach and the rest of what was read
    error VARCHAR(20),                               -- connection | temporary; NULL = the account could be read
    PRIMARY KEY (platform, source_id, check_date)
);

-- ---------------------------------------------------------------------------
-- Agency teams: employees with their own login, the producer of each client, and the approval of scripts
-- ---------------------------------------------------------------------------
-- The agency's own login is its admin. Members are never deleted, only made inactive, so their work keeps its author.
CREATE TABLE IF NOT EXISTS agency_members (
    id BIGSERIAL PRIMARY KEY,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    employee_no INTEGER NOT NULL,                    -- counts up per agency, shown as EMP-001
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,              -- the login, always lower case; never the same as an agency's
    password_hash VARCHAR(255) NOT NULL,
    phone VARCHAR(20) NOT NULL DEFAULT '',
    role VARCHAR(12) NOT NULL CHECK (role IN ('producer', 'writer', 'cameraman', 'finance')),
    employment_type VARCHAR(12) NOT NULL DEFAULT 'internal' CHECK (employment_type IN ('internal', 'outsourced')),
    joining_date DATE,
    producer_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL,
    skills VARCHAR(500) NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (agency_id, employee_no),
    CHECK (role <> 'producer' OR producer_id IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_agency_members_producer ON agency_members (producer_id);
-- The finance role came later: tables from before it get the wider check, once.
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'agency_members'::regclass AND conname = 'agency_members_role_check' AND pg_get_constraintdef(oid) NOT LIKE '%finance%') THEN
        ALTER TABLE agency_members DROP CONSTRAINT agency_members_role_check,
            ADD CONSTRAINT agency_members_role_check CHECK (role IN ('producer', 'writer', 'cameraman', 'finance'));
    END IF;
END $$;
-- The one producer who looks after a client; empty = only the admin does.
ALTER TABLE agency_users ADD COLUMN IF NOT EXISTS producer_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL;

-- Picks the drawing on their card; empty = not chosen yet. No photos are stored.
ALTER TABLE agency_members ADD COLUMN IF NOT EXISTS gender VARCHAR(6) CHECK (gender IN ('female', 'male'));
ALTER TABLE agency_users ADD COLUMN IF NOT EXISTS gender VARCHAR(6) CHECK (gender IN ('female', 'male'));

-- What the admin lets the client see in their own CMS and app; off until turned on (server/services/clientAccess.js).
ALTER TABLE agency_users ADD COLUMN IF NOT EXISTS see_health BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE agency_users ADD COLUMN IF NOT EXISTS see_changes BOOLEAN NOT NULL DEFAULT FALSE;

-- What the team writes about an employee (member_id) or a client (user_id). Clients never read these.
CREATE TABLE IF NOT EXISTS agency_notes (
    id BIGSERIAL PRIMARY KEY,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    member_id BIGINT REFERENCES agency_members(id) ON DELETE CASCADE,
    user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
    author_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL,    -- NULL = the admin
    person VARCHAR(100) NOT NULL,
    text TEXT NOT NULL,
    shown BOOLEAN NOT NULL DEFAULT FALSE,            -- a remark the employee may read
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((member_id IS NULL) <> (user_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_agency_notes_member ON agency_notes (member_id, id) WHERE member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agency_notes_user ON agency_notes (agency_id, user_id, id) WHERE user_id IS NOT NULL;

-- Only approved scripts exist for the client. What a client writes, and everything from before this column, is approved.
ALTER TABLE scripts ADD COLUMN IF NOT EXISTS approved_status VARCHAR(12) NOT NULL DEFAULT 'approved'
    CHECK (approved_status IN ('draft', 'in_review', 'changes', 'approved'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_scripts_approved ON scripts (id, approved_status);
CREATE INDEX IF NOT EXISTS idx_scripts_unapproved ON scripts (user_id) WHERE approved_status <> 'approved';

-- Who works on a script. The second foreign key keeps approved_status the same as in scripts by itself.
CREATE TABLE IF NOT EXISTS script_assignments (
    id BIGSERIAL PRIMARY KEY,
    script_id BIGINT NOT NULL UNIQUE,
    approved_status VARCHAR(12) NOT NULL,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,       -- the client
    producer_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL,
    writer_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL,
    cameraman_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (script_id, approved_status) REFERENCES scripts(id, approved_status) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_script_assignments_writer ON script_assignments (writer_id);

-- Every step of a script's approval, with the feedback.
CREATE TABLE IF NOT EXISTS script_reviews (
    id BIGSERIAL PRIMARY KEY,
    script_id BIGINT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    member_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL,    -- NULL = the admin
    person VARCHAR(100) NOT NULL,
    action VARCHAR(12) NOT NULL CHECK (action IN ('submitted', 'approved', 'changes')),
    comment TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_script_reviews_script ON script_reviews (script_id, id);

-- Money of the agency's clients, in whole rupees. Only the admin and Finance read these (server/services/agencyFinance.js).
-- `received` is a list of {"amount": 12000, "date": "2026-12-03"}; together never more than `amount`.
CREATE TABLE IF NOT EXISTS client_payments (
    id BIGSERIAL PRIMARY KEY,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,       -- the client
    month DATE NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),              -- the month that is paid for
    amount INTEGER NOT NULL CHECK (amount > 0),
    received JSONB NOT NULL DEFAULT '[]',
    created_by VARCHAR(100) NOT NULL,
    updated_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (agency_id, user_id, month)
);
-- One per script. When the client deletes the script, the record stays with its title.
CREATE TABLE IF NOT EXISTS script_payments (
    id BIGSERIAL PRIMARY KEY,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,       -- the client
    script_id BIGINT REFERENCES scripts(id) ON DELETE SET NULL,
    title VARCHAR(200) NOT NULL,
    amount INTEGER CHECK (amount > 0),               -- what the client pays; NULL = not entered
    received JSONB NOT NULL DEFAULT '[]',
    created_by VARCHAR(100) NOT NULL,
    updated_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (agency_id, script_id)
);
CREATE INDEX IF NOT EXISTS idx_script_payments_user ON script_payments (agency_id, user_id);
CREATE INDEX IF NOT EXISTS idx_script_payments_script ON script_payments (script_id);

-- What the agency spent, day by day. For a script, for a client, or for neither (rent). Never shown to the team or a client.
CREATE TABLE IF NOT EXISTS agency_expenses (
    id BIGSERIAL PRIMARY KEY,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,                -- the client; NULL = general
    script_id BIGINT REFERENCES scripts(id) ON DELETE SET NULL,
    title VARCHAR(200),                              -- the script's, kept for when the client deletes it
    spent_on DATE NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    what VARCHAR(12) NOT NULL CHECK (what IN ('travel', 'studio', 'food', 'equipment', 'other')),
    note VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(100) NOT NULL,
    updated_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agency_expenses_day ON agency_expenses (agency_id, spent_on);
CREATE INDEX IF NOT EXISTS idx_agency_expenses_user ON agency_expenses (agency_id, user_id);
CREATE INDEX IF NOT EXISTS idx_agency_expenses_script ON agency_expenses (script_id);
-- Before this table a script had one spent amount. Moves it over, once.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'script_payments' AND column_name = 'spent') THEN
    INSERT INTO agency_expenses (agency_id, user_id, script_id, title, spent_on, amount, what, note, created_by, updated_by)
      SELECT agency_id, user_id, script_id, title, COALESCE(spent_on, created_at::date), spent, 'other', note, created_by, updated_by FROM script_payments WHERE spent > 0;
    DELETE FROM script_payments WHERE amount IS NULL AND received = '[]' AND (spent > 0 OR note = '');
    ALTER TABLE script_payments DROP COLUMN spent, DROP COLUMN spent_on;
    IF EXISTS (SELECT 1 FROM script_payments WHERE note <> '') THEN RAISE NOTICE 'script_payments.note keeps earlier finance notes'; ELSE ALTER TABLE script_payments DROP COLUMN note; END IF;
  END IF;
END $$;

-- Shoots: one visit of a cameraman to a client, for any number of approved scripts. Never deleted, only cancelled.
CREATE TABLE IF NOT EXISTS agency_shoots (
    id BIGSERIAL PRIMARY KEY,
    agency_id BIGINT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,       -- the client
    cameraman_id BIGINT REFERENCES agency_members(id) ON DELETE SET NULL,
    shoot_date DATE NOT NULL,
    start_time TIME,
    place VARCHAR(300) NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',                  -- from the producer to the cameraman
    status VARCHAR(12) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
    footage_links TEXT[] NOT NULL DEFAULT '{}',      -- links only; the app never stores footage
    remarks TEXT NOT NULL DEFAULT '',                -- from the cameraman after the shoot
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agency_shoots_user ON agency_shoots (agency_id, user_id, shoot_date);
CREATE INDEX IF NOT EXISTS idx_agency_shoots_cameraman ON agency_shoots (cameraman_id, shoot_date);

CREATE TABLE IF NOT EXISTS agency_shoot_scripts (
    shoot_id BIGINT NOT NULL REFERENCES agency_shoots(id) ON DELETE CASCADE,
    script_id BIGINT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
    PRIMARY KEY (shoot_id, script_id)
);
CREATE INDEX IF NOT EXISTS idx_agency_shoot_scripts_script ON agency_shoot_scripts (script_id);

-- ---------------------------------------------------------------------------
-- Auto DM counts, and room for Instagram's long message ids
-- ---------------------------------------------------------------------------
-- Instagram's message ids are longer than 120 letters. Saving one failed after the DM had gone out, so it was marked failed.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'automation_events'
              AND column_name = 'message_id' AND data_type <> 'text') THEN
    ALTER TABLE automation_events ALTER COLUMN message_id TYPE TEXT, ALTER COLUMN event_key TYPE TEXT, ALTER COLUMN comment_id TYPE TEXT;
  END IF;
END $$;
UPDATE automation_events SET status = 'sent', error_code = NULL, error_message = NULL, note = 'Sent. The first save failed because the message id was too long.'
 WHERE status = 'failed' AND error_code = 500 AND error_message = 'value too long for type character varying(120)';

-- One row per Instagram account per month (India time), kept for 12 months (server/services/autoDmCounts.js).
CREATE TABLE IF NOT EXISTS auto_dm_months (
    account_id BIGINT NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
    month DATE NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),
    sent INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, month)
);

-- ---------------------------------------------------------------------------
-- Sync with the ScriptVault app. The database itself notes what changed, so edits from the web, an agency and AI tools
-- are all caught. One row per item: fifty edits of a script are still one row with the latest number.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS script_sync_state (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    seq BIGINT NOT NULL DEFAULT 0,                   -- the number of the user's latest change
    pruned_seq BIGINT NOT NULL DEFAULT 0             -- deletions up to this number are forgotten
);
CREATE TABLE IF NOT EXISTS script_changes (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(8) NOT NULL,                        -- script, folder, category, goal or todo
    item_id BIGINT NOT NULL,
    seq BIGINT NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    device VARCHAR(64),                              -- the phone that made the change; NULL = the web
    changed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, kind, item_id)
);
CREATE INDEX IF NOT EXISTS idx_script_changes_seq ON script_changes (user_id, seq);
-- Which row an item made on a phone became, so sending it twice doesn't add it twice.
CREATE TABLE IF NOT EXISTS script_sync_ids (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(8) NOT NULL,
    client_key VARCHAR(160) NOT NULL,
    item_id BIGINT NOT NULL,
    progress INT NOT NULL DEFAULT 0,                 -- goals: how much of the phone's own +1s is already added
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, kind, client_key)
);
ALTER TABLE script_sync_ids ADD COLUMN IF NOT EXISTS progress INT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION script_note_change(p_user BIGINT, p_kind TEXT, p_id BIGINT, p_deleted BOOLEAN) RETURNS VOID AS $$
DECLARE n BIGINT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_user) THEN RETURN; END IF; -- the whole user is being deleted
    INSERT INTO script_sync_state AS s (user_id, seq) VALUES (p_user, 1)
        ON CONFLICT (user_id) DO UPDATE SET seq = s.seq + 1 RETURNING s.seq INTO n;
    INSERT INTO script_changes (user_id, kind, item_id, seq, deleted, device)
        VALUES (p_user, p_kind, p_id, n, p_deleted, NULLIF(current_setting('cms.device', TRUE), ''))
        ON CONFLICT (user_id, kind, item_id) DO UPDATE
        SET seq = EXCLUDED.seq, deleted = EXCLUDED.deleted, device = EXCLUDED.device, changed_at = NOW();
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION script_item_changed() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN PERFORM script_note_change(OLD.user_id, TG_ARGV[0], OLD.id, TRUE);
    ELSIF TG_OP = 'INSERT' OR NEW IS DISTINCT FROM OLD THEN PERFORM script_note_change(NEW.user_id, TG_ARGV[0], NEW.id, FALSE);
    END IF;
    RETURN NULL;
END $$ LANGUAGE plpgsql;

-- Scripts that aren't approved don't exist for the client, so they leave no trace here either.
CREATE OR REPLACE FUNCTION script_row_changed() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.approved_status = 'approved' THEN PERFORM script_note_change(OLD.user_id, 'script', OLD.id, TRUE); END IF;
    ELSIF NEW.approved_status = 'approved' THEN
        IF TG_OP = 'INSERT' OR NEW IS DISTINCT FROM OLD THEN PERFORM script_note_change(NEW.user_id, 'script', NEW.id, FALSE); END IF;
    ELSIF TG_OP = 'UPDATE' AND OLD.approved_status = 'approved' THEN
        PERFORM script_note_change(OLD.user_id, 'script', OLD.id, TRUE);
    END IF;
    RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION script_link_changed() RETURNS TRIGGER AS $$
DECLARE l script_category_links; u BIGINT;
BEGIN
    IF TG_OP = 'DELETE' THEN l := OLD; ELSE l := NEW; END IF;
    -- A deleted category is one change of its own, not one for every script that had it.
    IF NOT EXISTS (SELECT 1 FROM script_categories WHERE id = l.category_id) THEN RETURN NULL; END IF;
    SELECT user_id INTO u FROM scripts WHERE id = l.script_id AND approved_status = 'approved';
    IF u IS NOT NULL THEN PERFORM script_note_change(u, 'script', l.script_id, FALSE); END IF;
    RETURN NULL;
END $$ LANGUAGE plpgsql;

-- Deferred to the commit: the user's counter is locked only for a moment, after every other row, so writers can't deadlock on it.
DO $$
DECLARE t RECORD;
BEGIN
    FOR t IN SELECT * FROM (VALUES
        ('scripts', 'script_row_changed()', 'INSERT OR UPDATE OR DELETE'),
        ('script_category_links', 'script_link_changed()', 'INSERT OR DELETE'),
        ('script_folders', 'script_item_changed(''folder'')', 'INSERT OR UPDATE OR DELETE'),
        ('script_categories', 'script_item_changed(''category'')', 'INSERT OR UPDATE OR DELETE'),
        ('script_goals', 'script_item_changed(''goal'')', 'INSERT OR UPDATE OR DELETE'),
        ('script_todos', 'script_item_changed(''todo'')', 'INSERT OR UPDATE OR DELETE')) AS v(tbl, fn, ops)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_sync_' || t.tbl AND tgrelid = t.tbl::regclass) THEN
            EXECUTE format('CREATE CONSTRAINT TRIGGER %I AFTER %s ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION %s', 'trg_sync_' || t.tbl, t.ops, t.tbl, t.fn);
        END IF;
    END LOOP;
END $$;

-- When the owner marked this person as done; they then sit in the archive. Joining again brings them back.
ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS done_at TIMESTAMPTZ;

-- Comments on a connected Facebook Page, as its webhook delivers them. Shown on the Page's "Live events" tab, kept for 30 days.
CREATE TABLE IF NOT EXISTS facebook_page_events (
    id BIGSERIAL PRIMARY KEY,
    fb_page_id BIGINT NOT NULL REFERENCES facebook_pages(id) ON DELETE CASCADE,
    event_key TEXT NOT NULL,
    action VARCHAR(20) NOT NULL,                -- added | edited | deleted | hidden | shown
    comment_id TEXT NOT NULL,
    post_id TEXT,
    is_reply BOOLEAN NOT NULL DEFAULT FALSE,
    from_name TEXT,
    by_page BOOLEAN NOT NULL DEFAULT FALSE,
    message TEXT,
    permalink TEXT,
    event_time TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (fb_page_id, event_key)
);
CREATE INDEX IF NOT EXISTS idx_facebook_page_events_recent ON facebook_page_events(fb_page_id, received_at DESC);

-- Facebook gives post links without the domain ("/reel/123/"); older rows were saved like that.
UPDATE post_targets SET permalink = 'https://www.facebook.com' || permalink WHERE platform = 'facebook' AND permalink LIKE '/%';

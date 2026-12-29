CREATE TABLE IF NOT EXISTS customer_accounts (
    id VARCHAR(36) PRIMARY KEY,
    email VARCHAR(254) NOT NULL UNIQUE,
    display_name VARCHAR(80) NOT NULL,
    password_hash VARCHAR(100) NOT NULL
);

CREATE TABLE IF NOT EXISTS executor_profiles (
    account_id VARCHAR(36) PRIMARY KEY REFERENCES customer_accounts(id),
    profile_json CLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS executor_profile_drafts (
    account_id VARCHAR(36) PRIMARY KEY REFERENCES customer_accounts(id),
    profile_json CLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_provider_controls (
    account_id VARCHAR(36) PRIMARY KEY REFERENCES customer_accounts(id),
    suspended INTEGER NOT NULL,
    note VARCHAR(230) NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS executor_assets (
    account_id VARCHAR(36) NOT NULL REFERENCES customer_accounts(id),
    kind VARCHAR(16) NOT NULL,
    content_type VARCHAR(30) NOT NULL,
    encrypted_content BLOB,
    status VARCHAR(20) NOT NULL,
    note VARCHAR(400) NOT NULL,
    revision VARCHAR(36) NOT NULL,
    PRIMARY KEY (account_id, kind)
);

CREATE TABLE IF NOT EXISTS executor_jobs (
    id VARCHAR(36) PRIMARY KEY,
    account_id VARCHAR(36) NOT NULL REFERENCES executor_profiles(account_id),
    start_at BIGINT NOT NULL,
    end_at BIGINT NOT NULL,
    status VARCHAR(18) NOT NULL,
    progress INTEGER NOT NULL,
    equipment_hold INTEGER NOT NULL,
    plan_json CLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS executor_jobs_calendar ON executor_jobs(account_id, start_at, end_at);

CREATE TABLE IF NOT EXISTS executor_job_completions (
    job_id VARCHAR(36) PRIMARY KEY REFERENCES executor_jobs(id),
    completed_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS executor_job_messages (
    id VARCHAR(36) PRIMARY KEY,
    job_id VARCHAR(36) NOT NULL REFERENCES executor_jobs(id),
    kind VARCHAR(20) NOT NULL,
    message VARCHAR(800) NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS executor_notifications (
    id VARCHAR(36) PRIMARY KEY,
    account_id VARCHAR(36) NOT NULL REFERENCES customer_accounts(id),
    job_id VARCHAR(36) REFERENCES executor_jobs(id),
    title VARCHAR(120) NOT NULL,
    message VARCHAR(300) NOT NULL,
    created_at BIGINT NOT NULL,
    seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS executor_notifications_account ON executor_notifications(account_id, created_at);
CREATE INDEX IF NOT EXISTS executor_notifications_job_title ON executor_notifications(account_id, job_id, title, created_at);

CREATE TABLE IF NOT EXISTS customer_conversations (
    id VARCHAR(36) PRIMARY KEY,
    account_id VARCHAR(36) NOT NULL REFERENCES customer_accounts(id),
    original_request VARCHAR(2000) NOT NULL,
    answers_json CLOB NOT NULL DEFAULT '{}',
    messages_json CLOB NOT NULL DEFAULT '[]',
    planner_result CLOB,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS conversations_by_account
    ON customer_conversations(account_id, updated_at);

CREATE TABLE IF NOT EXISTS customer_chat_operations (
    account_id VARCHAR(36) NOT NULL REFERENCES customer_accounts(id),
    operation_id VARCHAR(36) NOT NULL,
    conversation_id VARCHAR(36) NOT NULL REFERENCES customer_conversations(id),
    payload_hash VARCHAR(64) NOT NULL,
    response_json CLOB NOT NULL,
    PRIMARY KEY (account_id, operation_id)
);

CREATE TABLE IF NOT EXISTS customer_workspaces (
    work_case_id VARCHAR(100) PRIMARY KEY,
    account_id VARCHAR(36) NOT NULL REFERENCES customer_accounts(id),
    job_order_id VARCHAR(100) NOT NULL,
    planner_result CLOB NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);
CREATE INDEX IF NOT EXISTS workspaces_by_account
    ON customer_workspaces(account_id, updated_at);

CREATE TABLE IF NOT EXISTS customer_job_photos (
    id VARCHAR(36) PRIMARY KEY,
    work_case_id VARCHAR(100) NOT NULL REFERENCES customer_workspaces(work_case_id) ON DELETE CASCADE,
    file_name VARCHAR(250) NOT NULL,
    content_type VARCHAR(30) NOT NULL,
    size_bytes INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    task_id VARCHAR(160) NOT NULL,
    question_id VARCHAR(160) NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    content_hash VARCHAR(64) NOT NULL,
    encrypted_content BLOB NOT NULL,
    UNIQUE (work_case_id, task_id, question_id, content_hash)
);
CREATE INDEX IF NOT EXISTS job_photos_by_case
    ON customer_job_photos(work_case_id, created_at);

CREATE TABLE IF NOT EXISTS customer_job_photo_analyses (
    photo_id VARCHAR(36) NOT NULL REFERENCES customer_job_photos(id) ON DELETE CASCADE,
    context_hash VARCHAR(64) NOT NULL,
    question_id VARCHAR(160) NOT NULL,
    lease_id VARCHAR(36) NOT NULL,
    lease_expires_at BIGINT NOT NULL,
    completed_at BIGINT,
    observation VARCHAR(650),
    suggested_answer VARCHAR(300),
    needs_confirmation VARCHAR(400),
    PRIMARY KEY (photo_id, context_hash)
);

CREATE TABLE IF NOT EXISTS customer_workspace_operations (
    account_id VARCHAR(36) NOT NULL REFERENCES customer_accounts(id),
    operation_id VARCHAR(250) NOT NULL,
    payload_hash VARCHAR(64) NOT NULL,
    response_json CLOB NOT NULL,
    PRIMARY KEY (account_id, operation_id)
);

CREATE TABLE IF NOT EXISTS customer_work_orders (
    public_reference VARCHAR(100) PRIMARY KEY,
    account_id VARCHAR(36) NOT NULL REFERENCES customer_accounts(id),
    work_case_id VARCHAR(100) NOT NULL REFERENCES customer_workspaces(work_case_id)
);

CREATE TABLE IF NOT EXISTS customer_work_order_snapshots (
    public_reference VARCHAR(100) PRIMARY KEY REFERENCES customer_work_orders(public_reference),
    snapshot_json CLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_order_queue (
    work_case_id VARCHAR(100) PRIMARY KEY REFERENCES customer_workspaces(work_case_id),
    queue_status VARCHAR(24) NOT NULL CHECK (queue_status IN ('open', 'needs_attention', 'resolved'))
);

CREATE TABLE IF NOT EXISTS admin_order_notes (
    id VARCHAR(36) PRIMARY KEY,
    work_case_id VARCHAR(100) NOT NULL REFERENCES customer_workspaces(work_case_id),
    body VARCHAR(800) NOT NULL,
    created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_order_notes_by_case ON admin_order_notes(work_case_id, created_at);

CREATE TABLE IF NOT EXISTS admin_equipment (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    category VARCHAR(80) NOT NULL,
    source VARCHAR(12) NOT NULL CHECK (source IN ('owned', 'rental')),
    partner VARCHAR(120) NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    daily_rate_cents INTEGER NOT NULL CHECK (daily_rate_cents >= 0),
    notes VARCHAR(800) NOT NULL,
    active INTEGER NOT NULL CHECK (active IN (0, 1)),
    updated_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_activity (
    id VARCHAR(36) PRIMARY KEY,
    action VARCHAR(80) NOT NULL,
    target_type VARCHAR(24) NOT NULL,
    target_label VARCHAR(160) NOT NULL,
    detail VARCHAR(800) NOT NULL,
    created_at BIGINT NOT NULL,
    actor VARCHAR(254) NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_activity_by_time ON admin_activity(created_at);

CREATE TABLE IF NOT EXISTS rental_supplier_sites (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    supplier_type VARCHAR(12) NOT NULL CHECK (supplier_type IN ('owned', 'partner')),
    pickup_address VARCHAR(250) NOT NULL,
    area VARCHAR(120) NOT NULL,
    contact VARCHAR(250) NOT NULL,
    hours VARCHAR(400) NOT NULL,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    active INTEGER NOT NULL CHECK (active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS rental_listings (
    id VARCHAR(36) PRIMARY KEY,
    supplier_id VARCHAR(36) REFERENCES rental_supplier_sites(id),
    owner_account_id VARCHAR(36) REFERENCES customer_accounts(id),
    name VARCHAR(120) NOT NULL,
    category VARCHAR(80) NOT NULL,
    specs VARCHAR(1200) NOT NULL,
    condition_state VARCHAR(24) NOT NULL CHECK (condition_state IN ('ready', 'inspection_due', 'maintenance')),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    rate_cents INTEGER NOT NULL CHECK (rate_cents >= 0),
    rate_unit VARCHAR(6) NOT NULL CHECK (rate_unit IN ('day', 'hour')),
    deposit_cents INTEGER NOT NULL CHECK (deposit_cents >= 0),
    pickup_address VARCHAR(250) NOT NULL,
    pickup_contact VARCHAR(250) NOT NULL,
    area VARCHAR(120) NOT NULL,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    available_from BIGINT,
    available_until BIGINT,
    blackouts_json CLOB NOT NULL,
    active INTEGER NOT NULL CHECK (active IN (0, 1)),
    CHECK ((supplier_id IS NULL AND owner_account_id IS NOT NULL)
        OR (supplier_id IS NOT NULL AND owner_account_id IS NULL))
);
CREATE INDEX IF NOT EXISTS rental_listings_by_owner ON rental_listings(owner_account_id);

CREATE TABLE IF NOT EXISTS rental_bookings (
    id VARCHAR(36) PRIMARY KEY,
    work_order_reference VARCHAR(100) NOT NULL REFERENCES customer_work_orders(public_reference),
    listing_id VARCHAR(36) NOT NULL REFERENCES rental_listings(id),
    item_name VARCHAR(120) NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    pickup_at BIGINT NOT NULL,
    return_at BIGINT NOT NULL,
    collector VARCHAR(120) NOT NULL,
    collector_account_id VARCHAR(36) REFERENCES executor_profiles(account_id),
    status VARCHAR(16) NOT NULL CHECK (status IN ('held', 'confirmed', 'picked_up', 'returned', 'cancelled', 'expired')),
    hold_expires_at BIGINT NOT NULL,
    rate_total_cents BIGINT NOT NULL,
    deposit_total_cents BIGINT NOT NULL,
    pickup_address VARCHAR(250) NOT NULL,
    pickup_contact VARCHAR(250) NOT NULL,
    pickup_condition VARCHAR(800) NOT NULL,
    return_condition VARCHAR(800) NOT NULL,
    note VARCHAR(800) NOT NULL,
    created_at BIGINT NOT NULL,
    picked_up_at BIGINT,
    returned_at BIGINT,
    CHECK (return_at > pickup_at)
);
CREATE INDEX IF NOT EXISTS rental_bookings_availability ON rental_bookings(listing_id, status, pickup_at, return_at);
CREATE INDEX IF NOT EXISTS rental_bookings_by_order ON rental_bookings(work_order_reference, created_at);

-- Checkout approves a requirement and estimate. A hold proposes a specific unit
-- and its final terms. Only the owner of the linked order may authorize those.
CREATE TABLE IF NOT EXISTS rental_booking_terms (
    booking_id VARCHAR(36) PRIMARY KEY REFERENCES rental_bookings(id),
    equipment_item_id VARCHAR(120) NOT NULL,
    equipment_name VARCHAR(1200) NOT NULL,
    estimate_cents BIGINT NOT NULL,
    contract_ref VARCHAR(250) NOT NULL,
    listing_specs VARCHAR(1200) NOT NULL,
    rate_cents INTEGER NOT NULL,
    rate_unit VARCHAR(16) NOT NULL,
    approved_at BIGINT,
    declined_at BIGINT,
    CHECK (approved_at IS NULL OR declined_at IS NULL)
);
CREATE INDEX IF NOT EXISTS rental_booking_terms_item ON rental_booking_terms(equipment_item_id);

CREATE TABLE IF NOT EXISTS rental_booking_commands (
    booking_id VARCHAR(36) NOT NULL REFERENCES rental_bookings(id),
    action VARCHAR(24) NOT NULL,
    condition_note VARCHAR(500) NOT NULL,
    handoff_note VARCHAR(500) NOT NULL,
    inspection_required INTEGER NOT NULL CHECK (inspection_required IN (0, 1)),
    PRIMARY KEY (booking_id, action)
);

CREATE TABLE IF NOT EXISTS order_purchases (
    id VARCHAR(36) PRIMARY KEY,
    work_order_reference VARCHAR(100) NOT NULL REFERENCES customer_work_orders(public_reference),
    operation_id VARCHAR(100) NOT NULL,
    equipment_item_id VARCHAR(120) NOT NULL DEFAULT '',
    item_name VARCHAR(160) NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    reason VARCHAR(500) NOT NULL,
    max_total_cents INTEGER NOT NULL CHECK (max_total_cents >= 0),
    status VARCHAR(20) NOT NULL CHECK (status IN ('pending_approval', 'approved', 'purchased', 'declined', 'cancelled', 'refunded')),
    approved_at BIGINT,
    receipt_reference VARCHAR(250),
    actual_total_cents INTEGER CHECK (actual_total_cents >= 0 AND actual_total_cents <= max_total_cents),
    refund_receipt_reference VARCHAR(250),
    refund_total_cents INTEGER CHECK (refund_total_cents >= 0 AND refund_total_cents <= actual_total_cents),
    created_at BIGINT NOT NULL,
    UNIQUE (work_order_reference, operation_id),
    UNIQUE (work_order_reference, receipt_reference),
    UNIQUE (work_order_reference, refund_receipt_reference)
);
CREATE INDEX IF NOT EXISTS order_purchases_by_order ON order_purchases(work_order_reference, created_at);

CREATE TABLE IF NOT EXISTS rate_catalog (
    id VARCHAR(100) PRIMARY KEY,
    kind VARCHAR(24) NOT NULL CHECK (kind IN ('labor_default', 'customer_benchmark', 'worker_wage', 'rental_benchmark')),
    category VARCHAR(100) NOT NULL,
    label VARCHAR(180) NOT NULL,
    region VARCHAR(120) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    unit VARCHAR(16) NOT NULL CHECK (unit IN ('hour', 'day', 'week', 'weekend', 'visit')),
    low_cents INTEGER NOT NULL CHECK (low_cents >= 0),
    high_cents INTEGER NOT NULL CHECK (high_cents >= low_cents),
    minimum_minutes INTEGER CHECK (minimum_minutes > 0),
    source_name VARCHAR(140),
    source_url VARCHAR(600),
    observed_on DATE NOT NULL,
    notes VARCHAR(600) NOT NULL
);

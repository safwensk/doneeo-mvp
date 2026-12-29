CREATE TABLE simulation_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE simulation_locations (
    id TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    postal_code TEXT NOT NULL,
    borough TEXT NOT NULL,
    latitude REAL NOT NULL CHECK (latitude BETWEEN 45.35 AND 45.75),
    longitude REAL NOT NULL CHECK (longitude BETWEEN -74.05 AND -73.44),
    UNIQUE (address, postal_code),
    UNIQUE (latitude, longitude)
);

CREATE INDEX simulation_location_by_borough ON simulation_locations(borough);

CREATE TABLE simulation_provider_facts (
    account_id TEXT PRIMARY KEY REFERENCES executor_profiles(account_id),
    location_id TEXT NOT NULL REFERENCES simulation_locations(id),
    role TEXT NOT NULL CHECK (role IN ('helper', 'professional')),
    specialty TEXT NOT NULL,
    radius_km INTEGER NOT NULL CHECK (radius_km BETWEEN 1 AND 150),
    hourly_rate_cents INTEGER NOT NULL CHECK (hourly_rate_cents > 0),
    completed_jobs INTEGER NOT NULL CHECK (completed_jobs >= 0),
    rating REAL CHECK (rating BETWEEN 1 AND 5),
    years_experience REAL NOT NULL CHECK (years_experience >= 0),
    driver_licensed INTEGER NOT NULL CHECK (driver_licensed IN (0, 1)),
    active INTEGER NOT NULL CHECK (active IN (0, 1)),
    CHECK ((completed_jobs = 0 AND rating IS NULL) OR (completed_jobs > 0 AND rating IS NOT NULL))
);

CREATE INDEX simulation_provider_by_role_location ON simulation_provider_facts(role, location_id);

CREATE TABLE simulation_provider_languages (
    account_id TEXT NOT NULL REFERENCES simulation_provider_facts(account_id),
    language_code TEXT NOT NULL,
    PRIMARY KEY (account_id, language_code)
);

CREATE TABLE simulation_provider_skills (
    account_id TEXT NOT NULL REFERENCES simulation_provider_facts(account_id),
    skill TEXT NOT NULL,
    ability TEXT NOT NULL CHECK (ability IN ('assist', 'independent')),
    PRIMARY KEY (account_id, skill)
);

CREATE INDEX simulation_provider_by_skill ON simulation_provider_skills(skill, ability);

CREATE TABLE simulation_provider_tools (
    account_id TEXT NOT NULL REFERENCES simulation_provider_facts(account_id),
    tool TEXT NOT NULL,
    PRIMARY KEY (account_id, tool)
);

CREATE TABLE simulation_provider_hours (
    account_id TEXT NOT NULL REFERENCES simulation_provider_facts(account_id),
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_minute INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
    end_minute INTEGER NOT NULL CHECK (end_minute BETWEEN 1 AND 1440 AND end_minute > start_minute),
    PRIMARY KEY (account_id, weekday, start_minute)
);

CREATE TABLE simulation_provider_days_off (
    account_id TEXT NOT NULL REFERENCES simulation_provider_facts(account_id),
    local_date TEXT NOT NULL,
    PRIMARY KEY (account_id, local_date)
);

CREATE TABLE simulation_credential_expiry (
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    expires_on TEXT,
    PRIMARY KEY (account_id, kind),
    FOREIGN KEY (account_id, kind) REFERENCES executor_assets(account_id, kind)
);

CREATE TABLE simulation_rental_locations (
    listing_id TEXT PRIMARY KEY REFERENCES rental_listings(id),
    location_id TEXT NOT NULL REFERENCES simulation_locations(id)
);

CREATE VIEW simulation_providers AS
SELECT f.*, a.display_name, l.address, l.postal_code, l.borough, l.latitude, l.longitude,
    json_extract(p.profile_json, '$.qualifications.trade') AS trade,
    json_extract(p.profile_json, '$.setup.vehicle.type') AS vehicle_type,
    json_extract(p.profile_json, '$.setup.vehicle.cargo') AS cargo,
    p.profile_json
FROM simulation_provider_facts f
JOIN customer_accounts a ON a.id=f.account_id
JOIN executor_profiles p ON p.account_id=f.account_id
JOIN simulation_locations l ON l.id=f.location_id;

CREATE VIEW simulation_helpers AS SELECT * FROM simulation_providers WHERE role='helper';
CREATE VIEW simulation_professionals AS SELECT * FROM simulation_providers WHERE role='professional';

CREATE VIEW simulation_equipment AS
SELECT r.*, l.postal_code, l.borough, p.location_id,
    CASE WHEN r.owner_account_id IS NOT NULL THEN 'individual' ELSE s.supplier_type END AS source_type,
    COALESCE(a.display_name, s.name) AS source_name
FROM rental_listings r
JOIN simulation_rental_locations p ON p.listing_id=r.id
JOIN simulation_locations l ON l.id=p.location_id
LEFT JOIN rental_supplier_sites s ON s.id=r.supplier_id
LEFT JOIN customer_accounts a ON a.id=r.owner_account_id;

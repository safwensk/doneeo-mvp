package com.doneeo.api;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import static com.doneeo.api.ExecutorProfiles.text;
import static com.doneeo.api.RentalRecords.*;

@Service
class RentalCatalog {
    private static final Set<String> CONDITIONS = Set.of("ready", "inspection_due", "maintenance");
    private static final TypeReference<List<Window>> WINDOWS = new TypeReference<>() {};
    private static final String LISTINGS = """
            SELECT l.*, COALESCE(a.display_name,s.name) AS owner_name,
                   COALESCE(NULLIF(l.pickup_address,''),s.pickup_address,'') AS effective_address,
                   COALESCE(NULLIF(l.pickup_contact,''),NULLIF(s.contact,''),a.display_name,'') AS effective_contact,
                   COALESCE(NULLIF(l.area,''),s.area,'') AS effective_area,
                   COALESCE(l.latitude,CASE WHEN l.pickup_address='' OR l.pickup_address=s.pickup_address
                       THEN s.latitude END) AS effective_latitude,
                   COALESCE(l.longitude,CASE WHEN l.pickup_address='' OR l.pickup_address=s.pickup_address
                       THEN s.longitude END) AS effective_longitude
            FROM rental_listings l
            LEFT JOIN rental_supplier_sites s ON s.id=l.supplier_id
            LEFT JOIN customer_accounts a ON a.id=l.owner_account_id
            """;

    private final JdbcTemplate database;
    private final ObjectMapper json;
    private final AdminAudit audit;

    RentalCatalog(JdbcTemplate database, ObjectMapper json, AdminAudit audit) {
        this.database = database;
        this.json = json;
        this.audit = audit;
    }

    List<Supplier> suppliers() {
        return database.query("SELECT * FROM rental_supplier_sites ORDER BY active DESC,LOWER(name),id",
                (row, index) -> supplier(row));
    }

    Supplier requireSupplier(String id) {
        if (id == null || id.isBlank()) throw invalid("Choose a supplier site.");
        return database.query("SELECT * FROM rental_supplier_sites WHERE id=?", (row, index) -> supplier(row), id)
                .stream().findFirst().orElseThrow(() -> missing("This supplier site no longer exists."));
    }

    @Transactional
    public Supplier saveSupplier(String id, Supplier input) {
        Supplier previous = id == null ? null : requireSupplier(id);
        if (!"owned".equals(input.type()) && !"partner".equals(input.type())) {
            throw invalid("Choose a Doneeo site or an external rental partner.");
        }
        coordinates(input.latitude(), input.longitude());
        var draft = new Supplier(id == null ? UUID.randomUUID().toString() : id,
                text(input.name(), "a supplier name", 120, true), input.type(),
                text(input.address(), "a pickup address", 250, true), text(input.area(), "a pickup area", 120, false),
                text(input.contact(), "pickup contact details", 250, false), text(input.hours(), "pickup and return hours", 400, false),
                input.latitude(), input.longitude(), input.active() == null ? previous == null || previous.active() : input.active());
        Object[] values = {draft.name(), draft.type(), draft.address(), draft.area(), draft.contact(), draft.hours(),
                draft.latitude(), draft.longitude(), draft.active() ? 1 : 0, draft.id()};
        if (previous == null) {
            database.update("""
                    INSERT INTO rental_supplier_sites(name,supplier_type,pickup_address,area,contact,hours,latitude,longitude,active,id)
                    VALUES (?,?,?,?,?,?,?,?,?,?)
                    """, values);
        } else {
            database.update("""
                    UPDATE rental_supplier_sites SET name=?,supplier_type=?,pickup_address=?,area=?,contact=?,
                    hours=?,latitude=?,longitude=?,active=? WHERE id=?
                    """, values);
        }
        audit.record(previous == null ? "Rental supplier added" : "Rental supplier updated", "rental supplier",
                draft.name(), draft.active() ? "Supplier site is active." : "Supplier site is paused for new rentals.");
        return draft;
    }

    List<Listing> listings(String ownerAccountId) {
        String order = " ORDER BY l.active DESC,LOWER(l.name),l.id";
        if (ownerAccountId == null) return database.query(LISTINGS + order, (row, index) -> listing(row));
        return database.query(LISTINGS + " WHERE l.owner_account_id=?" + order,
                (row, index) -> listing(row), ownerAccountId);
    }

    Listing requireListing(String id, String ownerAccountId) {
        if (id == null || id.isBlank()) throw invalid("Choose an equipment listing.");
        var matches = ownerAccountId == null
                ? database.query(LISTINGS + " WHERE l.id=?", (row, index) -> listing(row), id)
                : database.query(LISTINGS + " WHERE l.id=? AND l.owner_account_id=?",
                        (row, index) -> listing(row), id, ownerAccountId);
        return matches.stream().findFirst().orElseThrow(() -> missing("This equipment listing was not found."));
    }

    Listing lockListing(String id, String ownerAccountId) {
        if (id == null || id.isBlank()) throw invalid("Choose an equipment listing.");
        int updated = ownerAccountId == null
                ? database.update("UPDATE rental_listings SET id=id WHERE id=?", id)
                : database.update("UPDATE rental_listings SET id=id WHERE id=? AND owner_account_id=?", id, ownerAccountId);
        if (updated == 0) throw missing("This equipment listing was not found.");
        return requireListing(id, ownerAccountId);
    }

    @Transactional
    public Listing saveListing(String id, String actorOwnerId, Listing input) {
        if (actorOwnerId != null && input.supplierId() != null && !input.supplierId().isBlank()) {
            throw invalid("Individual listings use the signed-in owner and their pickup location.");
        }
        var previous = id == null ? null : lockListing(id, actorOwnerId);
        String owner = previous == null ? actorOwnerId : previous.ownerAccountId();
        String supplier = owner == null
                ? requireSupplier(input.supplierId() != null ? input.supplierId() : previous == null ? null : previous.supplierId()).id()
                : null;
        if (previous != null && !Objects.equals(previous.supplierId(), supplier)) {
            throw invalid("Keep the original supplier site. Add another listing for a different site.");
        }

        var draft = validateListing(id == null ? UUID.randomUUID().toString() : id, input, supplier, owner, previous);
        Object[] values = {draft.supplierId(), draft.ownerAccountId(), draft.name(), draft.category(), draft.specs(),
                draft.condition(), draft.quantity(), draft.rateCents(), draft.rateUnit(), draft.depositCents(),
                draft.pickupAddress(), draft.pickupContact(), draft.area(), draft.latitude(), draft.longitude(),
                instant(draft.availableFrom(), "availability start"), instant(draft.availableUntil(), "availability end"),
                json.writeValueAsString(draft.blackouts()), draft.active() ? 1 : 0, draft.id()};
        if (previous == null) {
            database.update("""
                    INSERT INTO rental_listings(supplier_id,owner_account_id,name,category,specs,condition_state,quantity,
                    rate_cents,rate_unit,deposit_cents,pickup_address,pickup_contact,area,latitude,longitude,available_from,
                    available_until,blackouts_json,active,id)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """, values);
        } else {
            requireQuantityForCommitments(id, draft.quantity());
            database.update("""
                    UPDATE rental_listings SET supplier_id=?,owner_account_id=?,name=?,category=?,specs=?,condition_state=?,
                    quantity=?,rate_cents=?,rate_unit=?,deposit_cents=?,pickup_address=?,pickup_contact=?,area=?,latitude=?,
                    longitude=?,available_from=?,available_until=?,blackouts_json=?,active=? WHERE id=?
                    """, values);
        }
        audit.record(previous == null ? "Rental listing added" : "Rental listing updated", "rental equipment", draft.name(),
                draft.quantity() + " serviceable unit(s) recorded. "
                        + (draft.active() ? "Listing enabled." : "Listing paused for new rentals."));
        return requireListing(draft.id(), actorOwnerId);
    }

    @Transactional
    public Listing updateOwnerStock(String ownerAccountId, String id, Integer quantity, String condition, Boolean active) {
        var listing = lockListing(id, ownerAccountId);
        int units = integer(quantity, "a serviceable quantity", 0, 100_000);
        if (condition == null || !CONDITIONS.contains(condition)) {
            throw invalid("Choose ready, inspection due, or maintenance.");
        }
        if (active == null) throw invalid("Choose whether to enable rentals.");
        requireQuantityForCommitments(id, units);
        database.update("""
                UPDATE rental_listings SET quantity=?,condition_state=?,active=? WHERE id=? AND owner_account_id=?
                """, units, condition, active ? 1 : 0, id, ownerAccountId);
        audit.record("Rental stock updated", "rental equipment", listing.name(),
                units + " unit(s) recorded. Rentals " + (active ? "on." : "off."));
        return requireListing(id, ownerAccountId);
    }

    private void requireQuantityForCommitments(String id, int quantity) {
        if (committedQuantity(id, Long.MIN_VALUE, Long.MAX_VALUE, System.currentTimeMillis(), null) > quantity) {
            throw conflict("Keep enough units for existing holds and reservations before reducing the quantity.");
        }
    }

    private static Listing validateListing(String id, Listing input, String supplier, String owner, Listing previous) {
        if (input.condition() == null || !CONDITIONS.contains(input.condition())) {
            throw invalid("Choose ready, inspection due, or maintenance.");
        }
        if (!"day".equals(input.rateUnit()) && !"hour".equals(input.rateUnit())) {
            throw invalid("Choose an hourly or daily rental rate.");
        }
        coordinates(input.latitude(), input.longitude());
        Long from = instant(input.availableFrom(), "availability start");
        Long until = instant(input.availableUntil(), "availability end");
        if (from != null && until != null && from >= until) throw invalid("Availability must end after it starts.");
        List<Window> blackouts = input.blackouts() == null ? List.of() : input.blackouts();
        if (blackouts.size() > 60) throw invalid("Use 60 or fewer unavailable windows per listing.");
        var windows = blackouts.stream().map(window -> {
            if (window == null) throw invalid("Enter the start and end of each unavailable window.");
            long start = requiredInstant(window.start(), "unavailable window start");
            long end = requiredInstant(window.end(), "unavailable window end");
            if (end <= start) throw invalid("An unavailable window must end after it starts.");
            return new Window(iso(start), iso(end));
        }).toList();
        return new Listing(id, supplier, owner, "", text(input.name(), "an item name", 120, true),
                text(input.category(), "an equipment category", 80, true), text(input.specs(), "item specifications", 1200, false),
                input.condition(), integer(input.quantity(), "a serviceable quantity", 0, 100_000),
                integer(input.rateCents(), "a rate in cents", 0, 10_000_000), input.rateUnit(),
                integer(input.depositCents() == null ? 0 : input.depositCents(), "a deposit in cents", 0, 10_000_000),
                text(input.pickupAddress(), "a pickup address", 250, owner != null),
                text(input.pickupContact(), "pickup contact details", 250, false),
                text(input.area(), "a pickup area", 120, false), input.latitude(), input.longitude(),
                iso(from), iso(until), windows,
                input.active() == null ? previous == null ? owner == null : previous.active() : input.active());
    }

    String executorName(String accountId) {
        return database.query("""
                SELECT a.display_name FROM executor_profiles p JOIN customer_accounts a ON a.id=p.account_id
                WHERE p.account_id=?
                """, (row, index) -> row.getString(1), accountId).stream().findFirst()
                .orElseThrow(() -> invalid("Choose an account with a saved executor profile."));
    }

    void requireInspection(String listingId) {
        database.update("UPDATE rental_listings SET condition_state='inspection_due' WHERE id=?", listingId);
    }

    int available(Listing listing, Period period, long now, String excludeBooking) {
        if (!listing.active() || !"ready".equals(listing.condition())
                || listing.supplierId() != null && !requireSupplier(listing.supplierId()).active()) return 0;
        Long from = instant(listing.availableFrom(), "availability start");
        Long until = instant(listing.availableUntil(), "availability end");
        if (from != null && period.start() < from || until != null && period.end() > until) return 0;
        if (listing.blackouts().stream().anyMatch(window ->
                requiredInstant(window.start(), "unavailable window start") < period.end()
                        && requiredInstant(window.end(), "unavailable window end") > period.start())) return 0;
        return unitsFree(listing, period.start(), period.end(), now, excludeBooking);
    }

    int unitsFree(Listing listing, long start, long end, long now, String excludeBooking) {
        int ownerCommitments = ownerJobUsesListing(listing, start, end) ? 1 : 0;
        return Math.max(0, listing.quantity() - ownerCommitments
                - committedQuantity(listing.id(), start, end, now, excludeBooking));
    }

    /** Called in the worker's offer-acceptance transaction before the calendar slot is committed. */
    void requireOwnKitAvailable(String account, List<String> kit, long start, long end, long now) {
        if (kit.isEmpty()) return;
        var items = listings(account);
        for (String tool : kit) {
            var sameItems = items.stream().filter(item -> sameKit(item.name(), tool)).toList();
            if (sameItems.isEmpty()) continue;
            boolean ready = false;
            for (Listing item : sameItems) {
                Listing locked = lockListing(item.id(), account);
                if ("ready".equals(locked.condition()) && unitsFree(locked, start, end, now, null) > 0) ready = true;
            }
            if (!ready) throw conflict("Your listed " + tool + " is rented out or unavailable during this job. Review the equipment plan before accepting.");
        }
    }

    private boolean ownerJobUsesListing(Listing listing, long start, long end) {
        if (listing.ownerAccountId() == null) return false;
        var plans = database.query("""
                SELECT plan_json FROM executor_jobs WHERE account_id=?
                AND status IN ('UPCOMING','IN_PROGRESS','REVIEW') AND start_at<? AND end_at>?
                """, (row, index) -> json.readTree(row.getString("plan_json")), listing.ownerAccountId(), end, start);
        for (var plan : plans) {
            for (var tool : plan.path("workerKit")) {
                if (sameKit(listing.name(), tool.asText())) return true;
            }
        }
        return false;
    }

    private static boolean sameKit(String listing, String required) {
        String left = RentalBookings.searchTerm(listing);
        String right = RentalBookings.searchTerm(required);
        if (left.isBlank() || right.isBlank()) return false;
        return (" " + left + " ").contains(" " + right + " ") || (" " + right + " ").contains(" " + left + " ");
    }

    private int committedQuantity(String id, long start, long end, long now, String excludeBooking) {
        var edges = new java.util.TreeMap<Long, Integer>();
        var intervals = database.query("""
                SELECT id,pickup_at,return_at,picked_up_at,quantity,status FROM rental_bookings
                WHERE listing_id=? AND (status IN ('confirmed','picked_up') OR (status='held' AND hold_expires_at>?))
                """, (row, index) -> {
            long pickup = row.getLong("pickup_at");
            Long actualPickup = time(row, "picked_up_at");
            long expectedReturn = row.getLong("return_at");
            long endAt = "picked_up".equals(row.getString("status")) && expectedReturn <= now ? Long.MAX_VALUE : expectedReturn;
            return new Block(row.getString("id"), actualPickup == null ? pickup : Math.min(pickup, actualPickup),
                    endAt, row.getInt("quantity"));
        }, id, now);
        for (var item : intervals) {
            if (item.id().equals(excludeBooking) || item.end() <= now || item.end() <= start || item.start() >= end) continue;
            edges.merge(Math.max(start, item.start()), item.quantity(), Integer::sum);
            edges.merge(Math.min(end, item.end()), -item.quantity(), Integer::sum);
        }
        int current = 0;
        int peak = 0;
        for (int change : edges.values()) {
            current += change;
            peak = Math.max(peak, current);
        }
        return peak;
    }

    private record Block(String id, long start, long end, int quantity) {}

    private Supplier supplier(ResultSet row) throws SQLException {
        return new Supplier(row.getString("id"), row.getString("name"), row.getString("supplier_type"),
                row.getString("pickup_address"), row.getString("area"), row.getString("contact"), row.getString("hours"),
                coordinate(row, "latitude"), coordinate(row, "longitude"), row.getInt("active") != 0);
    }

    private Listing listing(ResultSet row) throws SQLException {
        return new Listing(row.getString("id"), row.getString("supplier_id"), row.getString("owner_account_id"),
                row.getString("owner_name"), row.getString("name"), row.getString("category"), row.getString("specs"),
                row.getString("condition_state"), row.getInt("quantity"), row.getInt("rate_cents"), row.getString("rate_unit"),
                row.getInt("deposit_cents"), row.getString("effective_address"), row.getString("effective_contact"),
                row.getString("effective_area"), coordinate(row, "effective_latitude"), coordinate(row, "effective_longitude"),
                iso(time(row, "available_from")), iso(time(row, "available_until")),
                json.readValue(row.getString("blackouts_json"), WINDOWS), row.getInt("active") != 0);
    }
}

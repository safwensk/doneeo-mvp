package com.doneeo.api;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static com.doneeo.api.ExecutorProfiles.text;
import static com.doneeo.api.RentalRecords.*;

@Service
class RentalBookings {
    private static final long HOLD_MILLIS = Duration.ofMinutes(15).toMillis();
    private static final String SELECT = """
            SELECT b.*,o.work_case_id,l.owner_account_id,t.approved_at AS rental_approval_at,
                COALESCE(a.display_name,s.name) AS source_name,
                CASE WHEN l.owner_account_id IS NOT NULL THEN 'individual' ELSE s.supplier_type END AS source_type
            FROM rental_bookings b
            JOIN customer_work_orders o ON o.public_reference=b.work_order_reference
            JOIN rental_listings l ON l.id=b.listing_id
            LEFT JOIN rental_booking_terms t ON t.booking_id=b.id
            LEFT JOIN customer_accounts a ON a.id=l.owner_account_id
            LEFT JOIN rental_supplier_sites s ON s.id=l.supplier_id
            """;

    private final JdbcTemplate database;
    private final RentalCatalog catalog;
    private final AdminAudit audit;
    private final ExecutorNotifications notifications;
    private final ObjectMapper json;

    RentalBookings(JdbcTemplate database, RentalCatalog catalog, AdminAudit audit, ExecutorNotifications notifications, ObjectMapper json) {
        this.database = database;
        this.catalog = catalog;
        this.audit = audit;
        this.notifications = notifications;
        this.json = json;
    }

    List<Booking> bookings(String account, String caseId) {
        long now = System.currentTimeMillis();
        String order = " ORDER BY b.created_at DESC,b.id LIMIT 200";
        if (account != null) {
            return database.query(SELECT + " WHERE l.owner_account_id=? OR b.collector_account_id=?" + order,
                    (row, index) -> read(row, account, now), account, account);
        }
        if (caseId != null && !caseId.isBlank()) {
            return database.query(SELECT + " WHERE o.work_case_id=?" + order,
                    (row, index) -> read(row, null, now), caseId);
        }
        return database.query(SELECT + order, (row, index) -> read(row, null, now));
    }

    List<Match> search(Search input) {
        Period period = Period.rental(input.pickupAt(), input.returnAt());
        long now = System.currentTimeMillis();
        requireFuture(period, now);
        int quantity = integer(input.quantity(), "a requested quantity", 1, 10_000);
        coordinates(input.latitude(), input.longitude());
        String name = searchTerm(text(input.name(), "an equipment name", 120, false));
        String category = searchTerm(text(input.category(), "an equipment category", 80, false));
        List<String> specs = requiredSpecs(input.requiredSpecs());
        return catalog.listings(null).stream()
                .filter(item -> matchesName(item, name) && searchTerm(item.category()).contains(category))
                .filter(item -> matchesSpecs(item, specs))
                .map(item -> new Match(item, catalog.available(item, period, now, null),
                        rate(item, period, quantity), distance(input, item)))
                .filter(match -> match.availableQuantity() >= quantity)
                .sorted(Comparator.comparing(Match::distanceKm, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparingLong(Match::rateTotalCents).thenComparing(match -> match.listing().name()))
                .limit(50).toList();
    }

    private JsonNode orderSnapshot(String reference, String account, boolean lock) {
        String owner = account == null ? "" : " AND account_id=?";
        Object[] args = account == null ? new Object[]{reference} : new Object[]{reference, account};
        if (lock && database.update("UPDATE customer_work_orders SET public_reference=public_reference WHERE public_reference=?"
                + owner, args) == 0) throw missing("Order not found.");
        var rows = database.query("""
                SELECT s.snapshot_json FROM customer_work_orders o LEFT JOIN customer_work_order_snapshots s
                ON o.public_reference=s.public_reference WHERE o.public_reference=?
                """ + owner, (row, n) -> row.getString(1), args);
        if (rows.isEmpty()) throw missing("Order not found.");
        return rows.getFirst() == null ? json.createObjectNode() : json.readTree(rows.getFirst());
    }

    List<RentalLine> rentalLines(String reference) {
        return lines(orderSnapshot(reference, null, false));
    }

    private List<RentalLine> lines(JsonNode snapshot) {
        if (List.of("completed", "fully_completed", "partially_completed", "closed", "cancelled", "canceled")
                .contains(snapshot.path("executionStatus").asText(""))) return List.of();
        var lines = new java.util.ArrayList<RentalLine>();
        for (JsonNode item : snapshot.path("equipment")) {
            if (!"Rental".equals(item.path("source").asText()) || !item.path("approved").asBoolean(false)
                    || item.path("customerSupplied").asBoolean(false) || !item.path("cost").isNumber()) continue;
            String id = item.path("id").asText("");
            String name = item.path("name").asText("");
            int count = item.has("quantity") ? item.path("quantity").asInt(0) : 1;
            if (count < 1 || id.isBlank() || name.isBlank()) continue;
            try {
                long cents = item.path("cost").decimalValue().movePointRight(2).longValueExact();
                if (cents >= 0) lines.add(new RentalLine(id, name, count, cents,
                        snapshot.path("requirementContractRef").asText(snapshot.path("quoteId").asText(""))));
            } catch (ArithmeticException ignored) { /* A malformed price cannot authorize a rental. */ }
        }
        return lines;
    }

    private RentalLine approvedLine(String reference, String id, int quantity) {
        var matches = lines(orderSnapshot(reference, null, true)).stream().filter(line -> line.id().equals(id)).toList();
        if (matches.size() != 1 || matches.getFirst().quantity() != quantity)
            throw conflict("Choose an approved rental item and its exact quantity from the current order.");
        return matches.getFirst();
    }

    private void requireCurrentTerms(Booking current, Listing listing, Period period) {
        var terms = database.query("""
                SELECT * FROM rental_booking_terms WHERE booking_id=? AND declined_at IS NULL
                AND listing_specs=? AND rate_cents=? AND rate_unit=?
                """, (row, n) -> new RentalLine(row.getString("equipment_item_id"), row.getString("equipment_name"),
                current.quantity(), row.getLong("estimate_cents"), row.getString("contract_ref")),
                current.id(), listing.specs(), listing.rateCents(), listing.rateUnit());
        if (terms.isEmpty() || !terms.getFirst().equals(approvedLine(current.workOrderReference(),
                terms.getFirst().id(), current.quantity())) || !listing.name().equals(current.itemName())
                || rate(listing, period, current.quantity()) != current.rateTotalCents()
                || (long) listing.depositCents() * current.quantity() != current.depositTotalCents()
                || !Objects.equals(listing.pickupAddress(), current.pickupAddress())
                || !Objects.equals(listing.pickupContact(), current.pickupContact()))
            throw conflict("Rental terms changed. Cancel this hold and submit the updated terms for approval.");
    }

    List<RentalProposal> proposals(String reference, String account) {
        orderSnapshot(reference, account, false);
        return database.query("""
                SELECT b.*,t.equipment_name,t.listing_specs,t.estimate_cents,t.approved_at
                FROM rental_bookings b JOIN rental_booking_terms t ON t.booking_id=b.id
                WHERE b.work_order_reference=? AND b.status='held' AND b.hold_expires_at>? AND t.declined_at IS NULL
                ORDER BY b.created_at,b.id
                """, (row, n) -> new RentalProposal(row.getString("id"), row.getString("equipment_name"),
                row.getString("item_name"), row.getString("listing_specs"), row.getInt("quantity"),
                iso(row.getLong("pickup_at")), iso(row.getLong("return_at")), iso(row.getLong("hold_expires_at")),
                row.getLong("estimate_cents"), row.getLong("rate_total_cents"), row.getLong("deposit_total_cents"),
                time(row, "approved_at") != null), reference, System.currentTimeMillis());
    }

    @Transactional
    public List<RentalProposal> decide(String reference, String account, String id, String action) {
        orderSnapshot(reference, account, false);
        if (database.update("UPDATE rental_bookings SET id=id WHERE id=? AND work_order_reference=?", id, reference) == 0)
            throw missing("Reservation not found.");
        long now = System.currentTimeMillis();
        Booking current = requireBooking(id, now);
        requireStatus(current, "held");
        if ("approve".equals(action)) {
            Listing listing = catalog.lockListing(current.listingId(), null);
            requireCurrentTerms(current, listing, Period.rental(current.pickupAt(), current.returnAt()));
            database.update("UPDATE rental_booking_terms SET approved_at=? WHERE booking_id=? AND declined_at IS NULL", now, id);
        } else if ("decline".equals(action)) {
            database.update("UPDATE rental_booking_terms SET approved_at=NULL,declined_at=? WHERE booking_id=?", now, id);
            database.update("UPDATE rental_bookings SET status='cancelled' WHERE id=?", id);
        } else throw invalid("Choose approve or decline.");
        return proposals(reference, account);
    }

    @Transactional
    public Booking hold(Hold input) {
        if (!Boolean.TRUE.equals(input.compatibilityVerified())) {
            throw invalid("Verify the equipment specifications, pickup and return windows before placing a hold.");
        }
        Period period = Period.rental(input.pickupAt(), input.returnAt());
        int quantity = integer(input.quantity(), "a requested quantity", 1, 10_000);
        Listing listing = catalog.lockListing(input.listingId(), null);
        long now = System.currentTimeMillis();
        requireFuture(period, now);
        String reference = orderReference(input.workOrderReference(), input.workCaseId());
        String lineId = text(input.equipmentItemId(), "an equipment line", 120, true);
        RentalLine line = approvedLine(reference, lineId, quantity);
        String collectorId = text(input.collectorAccountId(), "a collector account", 36, false);
        String collector = collectorId.isBlank() ? text(input.collector(), "a collector name", 120, true) : catalog.executorName(collectorId);
        var duplicate = database.query(SELECT + """
                WHERE t.equipment_item_id=? AND b.work_order_reference=? AND b.listing_id=? AND b.quantity=? AND b.pickup_at=? AND b.return_at=?
                  AND b.collector=? AND COALESCE(b.collector_account_id,'')=?
                  AND (b.status IN ('confirmed','picked_up') OR (b.status='held' AND b.hold_expires_at>?))
                """, (row, index) -> read(row, null, now), lineId, reference, listing.id(), quantity, period.start(), period.end(),
                collector, collectorId, now).stream().findFirst();
        if (duplicate.isPresent()) return duplicate.get();
        Integer active = database.queryForObject("""
                SELECT COUNT(*) FROM rental_bookings b JOIN rental_booking_terms t ON t.booking_id=b.id
                WHERE b.work_order_reference=? AND t.equipment_item_id=? AND
                (b.status IN ('confirmed','picked_up','returned') OR (b.status='held' AND b.hold_expires_at>?))
                """, Integer.class, reference, lineId, now);
        if (active != null && active > 0) throw conflict("This order line already has an equipment reservation.");
        if (catalog.available(listing, period, now, null) < quantity) {
            throw conflict("This listing no longer has enough units for that window. Refresh the search.");
        }
        String id = UUID.randomUUID().toString();
        long total = rate(listing, period, quantity);
        long deposit = (long) listing.depositCents() * quantity;
        database.update("""
                INSERT INTO rental_bookings(id,work_order_reference,listing_id,item_name,quantity,pickup_at,return_at,
                    collector,collector_account_id,status,hold_expires_at,rate_total_cents,deposit_total_cents,
                    pickup_address,pickup_contact,pickup_condition,return_condition,note,created_at)
                VALUES (?,?,?,?,?,?,?,?,?,'held',?,?,?,?,?,'','','',?)
                """, id, reference, listing.id(), listing.name(), quantity, period.start(), period.end(), collector,
                collectorId.isBlank() ? null : collectorId, Math.min(now + HOLD_MILLIS, period.start()), total, deposit,
                listing.pickupAddress(), listing.pickupContact(), now);
        database.update("""
                INSERT INTO rental_booking_terms(booking_id,equipment_item_id,equipment_name,estimate_cents,
                  contract_ref,listing_specs,rate_cents,rate_unit) VALUES (?,?,?,?,?,?,?,?)
                """, id, lineId, line.name(), line.estimateCents(), line.contractRef(), listing.specs(), listing.rateCents(), listing.rateUnit());
        audit.record("Equipment hold placed", "rental reservation", reference,
                quantity + " × " + listing.name() + " · " + listing.ownerName());
        return requireBooking(id, now);
    }

    @Transactional
    public Booking transition(String id, BookingChange change) {
        // Acquire the write lock before reading, so concurrent confirm/cancel requests cannot both advance the same hold.
        if (database.update("UPDATE rental_bookings SET id=id WHERE id=?", id) == 0) {
            throw missing("This reservation was not found.");
        }
        long now = System.currentTimeMillis();
        Booking current = requireBooking(id, now);
        String event = text(change.action(), "a reservation action", 24, true);
        String note = text(change.note(), "a handoff note", 500, false);
        String condition = text(change.condition(), "the condition at handoff", 500, false);
        int inspection = Boolean.TRUE.equals(change.inspectionRequired()) ? 1 : 0;
        var replay = database.query("""
                SELECT condition_note,handoff_note,inspection_required FROM rental_booking_commands
                WHERE booking_id=? AND action=?
                """, (row, index) -> List.of(row.getString(1), row.getString(2), row.getInt(3)), id, event);
        if (!replay.isEmpty()) {
            if (!replay.getFirst().equals(List.of(condition, note, inspection))) {
                throw conflict("This reservation action has already been recorded with different details.");
            }
            return current;
        }
        String next;
        String activity;
        switch (event) {
            case "confirm" -> {
                requireStatus(current, "held");
                Listing listing = catalog.lockListing(current.listingId(), null);
                Period period = Period.rental(current.pickupAt(), current.returnAt());
                requireCurrentTerms(current, listing, period);
                if (!Boolean.TRUE.equals(current.customerApproved())) {
                    throw conflict("The customer must approve this rental, total and deposit before confirmation.");
                }
                if (catalog.available(listing, period, now, current.id()) < current.quantity()) {
                    throw conflict("The equipment can no longer be confirmed for this window. Cancel the hold and find another source.");
                }
                next = "confirmed";
                activity = "Rental reservation confirmed";
                notifyCollector(current, "Equipment pickup confirmed",
                        "Your pickup for work order " + current.workOrderReference() + " is confirmed. Open Equipment & transport to see the handoff details.");
            }
            case "pick_up" -> {
                requireStatus(current, "confirmed");
                if (condition.isBlank()) throw invalid("Record the condition at pickup.");
                Listing listing = catalog.lockListing(current.listingId(), null);
                long pickup = requiredInstant(current.pickupAt(), "pickup time");
                long returns = requiredInstant(current.returnAt(), "return time");
                if (now >= returns) throw conflict("The original return window passed. Cancel and arrange a new reservation.");
                if (!"ready".equals(listing.condition()) || catalog.unitsFree(listing, Math.min(now, pickup), returns, now, id) < current.quantity()) {
                    throw conflict("These units are unavailable for this handoff. Check the listing or move the pickup to its booked window.");
                }
                database.update("UPDATE rental_bookings SET pickup_condition=?,picked_up_at=? WHERE id=?", condition, now, id);
                next = "picked_up";
                activity = "Equipment pickup recorded";
            }
            case "return" -> {
                requireStatus(current, "picked_up");
                if (condition.isBlank()) throw invalid("Record the condition at return.");
                if (inspection == 1) catalog.requireInspection(current.listingId());
                database.update("UPDATE rental_bookings SET return_condition=?,returned_at=? WHERE id=?", condition, now, id);
                next = "returned";
                activity = Boolean.TRUE.equals(change.inspectionRequired()) ? "Equipment returned for inspection" : "Equipment return recorded";
            }
            case "cancel" -> {
                if (!"held".equals(current.status()) && !"confirmed".equals(current.status())) {
                    throw conflict("Only a current hold or a reservation awaiting pickup can be cancelled.");
                }
                if ("confirmed".equals(current.status())) notifyCollector(current, "Equipment pickup cancelled",
                        "The equipment pickup for work order " + current.workOrderReference() + " was cancelled.");
                next = "cancelled";
                activity = "Rental reservation cancelled";
            }
            default -> throw invalid("Choose confirm, pickup, return or cancel.");
        }
        database.update("UPDATE rental_bookings SET status=?,note=? WHERE id=?", next, note.isBlank() ? current.note() : note, id);
        database.update("""
                INSERT INTO rental_booking_commands(booking_id,action,condition_note,handoff_note,inspection_required)
                VALUES (?,?,?,?,?)
                """, id, event, condition, note, inspection);
        audit.record(activity, "rental reservation", current.workOrderReference(), current.quantity() + " × " + current.itemName());
        return requireBooking(id, now);
    }

    private void notifyCollector(Booking booking, String title, String message) {
        if (booking.collectorAccountId() != null) notifications.send(booking.collectorAccountId(), null, title, message);
    }

    private String orderReference(String reference, String caseId) {
        String ref = text(reference, "a work order reference", 100, false);
        String workCaseId = text(caseId, "a work case", 100, false);
        if (ref.isEmpty() && workCaseId.isEmpty()) throw invalid("Link the reservation to a saved work order.");
        var refs = database.query("""
                SELECT public_reference FROM customer_work_orders
                WHERE (?='' OR public_reference=?) AND (?='' OR work_case_id=?) ORDER BY public_reference
                """, (row, index) -> row.getString(1), ref, ref, workCaseId, workCaseId);
        if (refs.isEmpty()) throw missing("No saved work order matches this request. Confirm the order before placing an equipment hold.");
        if (refs.size() > 1) throw conflict("More than one work order uses this request. Enter the exact work order reference.");
        return refs.getFirst();
    }

    private Booking requireBooking(String id, long now) {
        return database.query(SELECT + " WHERE b.id=?", (row, index) -> read(row, null, now), id).stream()
                .findFirst().orElseThrow(() -> missing("This reservation was not found."));
    }

    private static Booking read(ResultSet row, String account, long now) throws SQLException {
        long hold = row.getLong("hold_expires_at");
        long due = row.getLong("return_at");
        String status = row.getString("status");
        String collectorId = row.getString("collector_account_id");
        boolean expired = "held".equals(status) && hold <= now;
        boolean owner = account != null && account.equals(row.getString("owner_account_id"));
        boolean assignedCollector = account != null && account.equals(collectorId);
        boolean sharedPickup = account == null || owner || assignedCollector && List.of("confirmed", "picked_up").contains(status);
        boolean sharedSource = sharedPickup || assignedCollector && "returned".equals(status);
        return new Booking(row.getString("id"), row.getString("work_order_reference"), row.getString("work_case_id"),
                row.getString("listing_id"), row.getString("item_name"), row.getInt("quantity"), iso(row.getLong("pickup_at")),
                iso(due), row.getString("collector"), collectorId, expired ? "expired" : status,
                "held".equals(status) && !expired ? iso(hold) : null,
                row.getLong("rate_total_cents"), row.getLong("deposit_total_cents"),
                sharedPickup ? row.getString("pickup_address") : null, sharedPickup ? row.getString("pickup_contact") : null,
                row.getString("pickup_condition"), row.getString("return_condition"), sharedPickup ? row.getString("note") : "",
                iso(time(row, "picked_up_at")), iso(time(row, "returned_at")), "picked_up".equals(status) && due <= now,
                sharedSource ? row.getString("source_name") : null, sharedSource ? row.getString("source_type") : null,
                account == null ? time(row, "rental_approval_at") != null : null);
    }

    private static void requireStatus(Booking booking, String status) {
        if (!status.equals(booking.status())) throw conflict("This reservation changed or the hold expired. Refresh before continuing.");
    }

    private static void requireFuture(Period period, long now) {
        if (period.start() <= now) throw invalid("Choose a pickup time in the future.");
    }

    private static long rate(Listing item, Period period, int quantity) {
        long interval = "hour".equals(item.rateUnit()) ? Duration.ofHours(1).toMillis() : Duration.ofDays(1).toMillis();
        long units = 1 + (period.end() - period.start() - 1) / interval;
        return units * item.rateCents() * quantity;
    }

    static String searchTerm(String value) {
        return java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
    }

    private static boolean matchesName(Listing item, String query) {
        if (query.isEmpty()) return true;
        String searchable = searchTerm(item.name() + " " + item.specs());
        return java.util.Arrays.stream(query.split(" or ")).anyMatch(phrase -> searchable.contains(phrase));
    }

    private static List<String> requiredSpecs(List<String> values) {
        if (values == null) return List.of();
        if (values.size() > 12) throw invalid("Enter up to twelve equipment specifications.");
        return values.stream().map(value -> searchTerm(text(value, "an equipment specification", 100, true)))
                .filter(value -> !value.isBlank()).distinct().toList();
    }

    private static boolean matchesSpecs(Listing item, List<String> specs) {
        String searchable = " " + searchTerm(item.name() + " " + item.specs()) + " ";
        return specs.stream().allMatch(spec -> searchable.contains(" " + spec + " "));
    }

    private static Double distance(Search input, Listing listing) {
        if (input.latitude() == null || listing.latitude() == null) return null;
        double a = Math.toRadians(input.latitude()), b = Math.toRadians(listing.latitude());
        double latitude = b - a, longitude = Math.toRadians(listing.longitude() - input.longitude());
        double h = Math.pow(Math.sin(latitude / 2), 2) + Math.cos(a) * Math.cos(b) * Math.pow(Math.sin(longitude / 2), 2);
        return Math.round(12742 * Math.asin(Math.sqrt(Math.min(1, h))) * 10) / 10.0;
    }
}

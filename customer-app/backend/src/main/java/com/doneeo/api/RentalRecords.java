package com.doneeo.api;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

public final class RentalRecords {
    private RentalRecords() {}

    public record Window(String start, String end) {}

    public record Supplier(String id, String name, String type, String address, String area, String contact,
                           String hours, Double latitude, Double longitude, Boolean active) {}

    public record Listing(String id, String supplierId, String ownerAccountId, String ownerName, String name,
                          String category, String specs, String condition, Integer quantity,
                          Integer rateCents, String rateUnit, Integer depositCents, String pickupAddress,
                          String pickupContact, String area, Double latitude, Double longitude, String availableFrom,
                          String availableUntil, List<Window> blackouts, Boolean active) {}

    public record StockUpdate(Integer quantity, String condition, Boolean active) {}

    public record Booking(String id, String workOrderReference, String workCaseId, String listingId, String itemName,
                          int quantity, String pickupAt, String returnAt, String collector, String collectorAccountId,
                          String status, String holdExpiresAt, long rateTotalCents, long depositTotalCents,
                          String pickupAddress, String pickupContact, String pickupCondition, String returnCondition,
                          String note, String pickedUpAt, String returnedAt, boolean overdue,
                          String sourceName, String sourceType, Boolean customerApproved) {}

    public record Workspace(List<Supplier> suppliers, List<Listing> listings, List<Booking> bookings) {}

    public record Search(String name, String category, Integer quantity, String pickupAt, String returnAt,
                         Double latitude, Double longitude, List<String> requiredSpecs) {
        Search(String name, String category, Integer quantity, String pickupAt, String returnAt,
               Double latitude, Double longitude) {
            this(name, category, quantity, pickupAt, returnAt, latitude, longitude, null);
        }
    }

    public record Match(Listing listing, int availableQuantity, long rateTotalCents, Double distanceKm) {}

    public record Hold(String workOrderReference, String workCaseId, String listingId, Integer quantity,
                       String pickupAt, String returnAt, String collector, String collectorAccountId,
                       String equipmentItemId, Boolean compatibilityVerified) {}

    public record RentalLine(String id, String name, int quantity, long estimateCents, String contractRef) {}
    public record RentalProposal(String id, String equipmentName, String itemName, String specs, int quantity,
                                 String pickupAt, String returnAt, String expiresAt, long estimateCents,
                                 long rateTotalCents, long depositTotalCents, boolean approved) {}

    public record BookingChange(String action, String condition, String note, Boolean inspectionRequired) {}

    record Period(long start, long end) {
        static Period rental(String start, String end) {
            var period = new Period(requiredInstant(start, "pickup time"), requiredInstant(end, "return time"));
            if (period.end <= period.start) throw invalid("Return must be after pickup.");
            if (period.end - period.start > Duration.ofDays(90).toMillis()) {
                throw invalid("Choose a rental period of 90 days or less.");
            }
            return period;
        }
    }

    static Long instant(String input, String label) {
        if (input == null || input.isBlank()) return null;
        try {
            long value = Instant.parse(input).toEpochMilli();
            if (value < 0 || value >= 32_503_680_000_000L) throw invalid("Enter a valid " + label + ".");
            return value;
        } catch (DateTimeParseException | ArithmeticException error) {
            throw invalid("Enter a valid " + label + " with a time zone.");
        }
    }

    static long requiredInstant(String input, String label) {
        Long result = instant(input, label);
        if (result == null) throw invalid("Enter the " + label + ".");
        return result;
    }

    static String iso(Long value) { return value == null ? null : Instant.ofEpochMilli(value).toString(); }

    static Long time(ResultSet row, String column) throws SQLException {
        long value = row.getLong(column);
        return row.wasNull() ? null : value;
    }

    static Double coordinate(ResultSet row, String column) throws SQLException {
        double value = row.getDouble(column);
        return row.wasNull() ? null : value;
    }

    static void coordinates(Double latitude, Double longitude) {
        if (latitude == null && longitude == null) return;
        if (latitude == null || longitude == null || !Double.isFinite(latitude) || !Double.isFinite(longitude)
                || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
            throw invalid("Enter both valid latitude and longitude, or leave both blank.");
        }
    }

    static int integer(Integer value, String label, int min, int max) {
        if (value == null || value < min || value > max) throw invalid("Enter " + label + " from " + min + " to " + max + ".");
        return value;
    }

    static ResponseStatusException invalid(String message) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, message); }
    static ResponseStatusException conflict(String message) { return new ResponseStatusException(HttpStatus.CONFLICT, message); }
    static ResponseStatusException missing(String message) { return new ResponseStatusException(HttpStatus.NOT_FOUND, message); }
}

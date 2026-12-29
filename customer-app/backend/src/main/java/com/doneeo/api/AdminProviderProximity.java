package com.doneeo.api;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@RestController
class AdminProviderProximity {
    record Request(String jobAddress, List<String> accountIds, String startAt, String endAt) {}
    record Match(String accountId, String name, String status, BigDecimal distanceKm, Integer driveMinutes,
                 Integer serviceRadiusKm, String message) {}
    private record Window(Instant start, Instant end) {}

    private final AdminProviders providers;
    private final ExecutorJobs jobs;
    private final PlannerGateway planner;
    private final ObjectMapper json;

    AdminProviderProximity(AdminProviders providers, ExecutorJobs jobs, PlannerGateway planner, ObjectMapper json) {
        this.providers = providers;
        this.jobs = jobs;
        this.planner = planner;
        this.json = json;
    }

    @PostMapping("/api/admin/providers/compare-proximity")
    List<Match> compare(@RequestBody Request request) {
        String jobAddress = ExecutorProfiles.text(request.jobAddress(), "the job address", 250, true);
        if (jobAddress.length() < 5) throw invalid("Enter a complete job address.");
        if (request.accountIds() == null || request.accountIds().isEmpty() || request.accountIds().size() > 3) {
            throw invalid("Choose one to three provider profiles to compare.");
        }
        List<String> accountIds = request.accountIds().stream()
                .map(id -> ExecutorProfiles.text(id, "a provider profile", 36, true))
                .distinct().toList();
        Window window = window(request.startAt(), request.endAt());
        return accountIds.stream()
                .map(account -> decide(providers.proximityProfile(account), jobAddress, window))
                .sorted(Comparator.comparing((Match option) -> !"eligible".equals(option.status()))
                        .thenComparing(Match::distanceKm, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(Match::driveMinutes, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
    }

    private Match decide(AdminProviders.ProximityProfile candidate, String jobAddress, Window window) {
        var summary = candidate.summary();
        var profile = candidate.profile();
        var setup = profile.setup();
        Integer radius = setup != null && setup.radiusKm() > 0 ? setup.radiusKm() : null;
        if (!summary.submitted() || !"verified".equals(summary.verificationStatus())) {
            return result(summary, "not_eligible", radius, "Finish the provider’s profile and credentials before matching.");
        }
        if (summary.suspended()) {
            return result(summary, "not_eligible", radius, "Matching is paused for this provider.");
        }
        var origin = setup == null ? null : setup.address();
        if (origin == null || Stream.of(origin.street(), origin.city(), origin.region(), origin.postalCode(), origin.country())
                .anyMatch(part -> part == null || part.isBlank()) || radius == null) {
            return result(summary, "address_missing", radius, "A complete matching address and travel radius are required.");
        }
        if (!summary.matchingReady()) {
            return result(summary, "not_eligible", radius, "The provider needs to set calendar availability before matching.");
        }
        if (window != null && !available(profile, summary.accountId(), window)) {
            return result(summary, "unavailable", radius, "The provider’s calendar cannot cover the full job window.");
        }

        // Unit or suite numbers are part of the staff record but do not affect the road estimate.
        String start = String.join(", ", origin.street(), origin.city(), origin.region(), origin.postalCode(), origin.country());
        var payload = json.createObjectNode();
        payload.putArray("addresses").add(start).add(jobAddress);
        try {
            var route = planner.call("/api/route", payload, Duration.ofSeconds(6));
            var distance = route.path("distanceKm");
            var minutes = route.path("trafficMinutes");
            if (distance.isNumber() && distance.decimalValue().signum() >= 0
                    && minutes.isIntegralNumber() && minutes.canConvertToInt() && minutes.asInt() >= 0) {
                boolean withinRadius = distance.decimalValue().compareTo(BigDecimal.valueOf(radius)) <= 0;
                String message = withinRadius
                        ? window == null ? "Within travel radius by road. A specific job window was not checked."
                        : "Within travel radius by road and available for this job window."
                        : "The drive exceeds this provider’s travel radius.";
                return new Match(summary.accountId(), summary.name(), withinRadius ? "eligible" : "outside_radius",
                        distance.decimalValue(), minutes.asInt(), radius, message);
            }
        } catch (ResponseStatusException failure) {
            // The map provider can return raw upstream error text. Keep that out of staff results.
        }
        return result(summary, "route_unavailable", radius,
                "No road estimate is available. Check the address and the routing service configuration.");
    }

    private boolean available(ExecutorProfiles.Profile profile, String account, Window window) {
        if (profile.timeZone() == null || profile.setup().blockedDates() == null
                || !ZoneId.getAvailableZoneIds().contains(profile.timeZone())) return false;
        var zone = ZoneId.of(profile.timeZone());
        return ExecutorJobs.available(profile, window.start().atZone(zone), window.end().atZone(zone))
                && !jobs.overlaps(account, window.start().toEpochMilli(), window.end().toEpochMilli());
    }

    private static Match result(AdminProviders.Summary provider, String status, Integer radius, String message) {
        return new Match(provider.accountId(), provider.name(), status, null, null, radius, message);
    }

    private static Window window(String startAt, String endAt) {
        if ((startAt == null || startAt.isBlank()) && (endAt == null || endAt.isBlank())) return null;
        if (startAt == null || startAt.isBlank() || endAt == null || endAt.isBlank()) {
            throw invalid("Enter both the start and end of the job window.");
        }
        try {
            Instant start = Instant.parse(startAt);
            Instant end = Instant.parse(endAt);
            if (!start.isBefore(end) || end.isBefore(Instant.now())) {
                throw invalid("Choose a current or upcoming job window with an end after its start.");
            }
            start.toEpochMilli();
            end.toEpochMilli();
            return new Window(start, end);
        } catch (DateTimeParseException | ArithmeticException error) {
            throw invalid("Enter a valid start and end time for the job window.");
        }
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}

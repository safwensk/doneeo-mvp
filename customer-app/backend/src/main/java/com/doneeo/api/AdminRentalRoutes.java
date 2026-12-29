package com.doneeo.api;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static com.doneeo.api.RentalRecords.*;
import static com.doneeo.api.ExecutorProfiles.text;

@RestController
class AdminRentalRoutes {
    record Request(String startAddress, String destinationAddress, List<String> listingIds) {}
    record Estimate(String listingId, int extraMinutes, BigDecimal addedKm) {}
    record NearbyRequest(String name, String category, Integer quantity, String pickupAt, String returnAt,
                         String startAddress, String destinationAddress, List<String> requiredSpecs,
                         String returnStartAddress, String returnEndAddress,
                         Integer extraKmRateCents, Integer extraMinuteRateCents) {}
    record NearbyMatch(Listing listing, int availableQuantity, long rateTotalCents, Double distanceKm,
                       BigDecimal driveDistanceKm, Integer driveMinutes, Integer extraMinutes, BigDecimal addedKm,
                       Integer returnExtraMinutes, BigDecimal returnAddedKm,
                       Long logisticsEstimateCents, Long landedEstimateCents) {}
    record NearbyResult(List<NearbyMatch> matches, String routingStatus, long comparedCount, long costComparedCount) {}
    private record Drive(BigDecimal distance, int minutes) {}
    private record PickupRoute(Drive firstLeg, Drive total) {}
    private record CostBasis(String returnStart, String returnEnd, int kilometreCents, int minuteCents) {}
    private static final Drive SAME_ADDRESS = new Drive(BigDecimal.ZERO, 0);
    private static final Duration LOOKUP_TIMEOUT = Duration.ofSeconds(5);

    private final RentalCatalog catalog;
    private final ObjectMapper json;
    private final PlannerGateway planner;
    private final RentalBookings bookings;

    AdminRentalRoutes(RentalCatalog catalog, ObjectMapper json, PlannerGateway planner, RentalBookings bookings) {
        this.catalog = catalog;
        this.json = json;
        this.planner = planner;
        this.bookings = bookings;
    }

    @PostMapping("/api/admin/rentals/route-preview")
    List<Estimate> preview(@RequestBody Request request) {
        String origin = address(request.startAddress(), "the collector's starting address");
        String jobSite = address(request.destinationAddress(), "the first job stop address");
        if (request.listingIds() == null || request.listingIds().isEmpty() || request.listingIds().size() > 3) {
            throw invalid("Choose between one and three rental listings to compare.");
        }
        var listings = request.listingIds().stream().distinct().map(id -> catalog.requireListing(id, null)).toList();
        JsonNode direct = route(List.of(origin, jobSite));
        return listings.stream().map(listing -> {
            String pickup = address(listing.pickupAddress(), "the listing pickup address");
            JsonNode viaRental = route(List.of(origin, pickup, jobSite));
            BigDecimal added = viaRental.path("distanceKm").decimalValue().subtract(direct.path("distanceKm").decimalValue());
            return new Estimate(listing.id(), viaRental.path("trafficMinutes").asInt() - direct.path("trafficMinutes").asInt(),
                    added.setScale(1, RoundingMode.HALF_UP));
        }).toList();
    }

    @PostMapping("/api/admin/rentals/search-nearby")
    NearbyResult nearby(@RequestBody NearbyRequest request) {
        String origin = address(request.startAddress(), "the collector's starting address");
        String destination = request.destinationAddress() == null || request.destinationAddress().isBlank()
                ? null : address(request.destinationAddress(), "the first job stop address");
        CostBasis costs = costBasis(request, destination);
        List<Match> available = bookings.search(new Search(request.name(), request.category(), request.quantity(),
                request.pickupAt(), request.returnAt(), null, null, request.requiredSpecs()));
        if (available.isEmpty()) return new NearbyResult(List.of(), "no_matches", 0, 0);

        // Listings at the same pickup address share one route calculation.
        var pickups = new LinkedHashSet<String>();
        available.stream().map(match -> match.listing().pickupAddress())
                .filter(pickup -> pickup.length() >= 5).forEach(pickups::add);
        var addresses = new LinkedHashSet<>(pickups);
        if (destination != null) addresses.add(destination);
        var routes = comparePickupRoutes(origin, destination, List.copyOf(addresses));
        var direct = routes.get(destination);
        Drive baseline = direct == null ? null : direct.total();
        var returns = costs == null ? Map.<String, PickupRoute>of() : returnRoutes(costs, pickups);
        Drive returnBaseline = costs == null || returns.get(costs.returnEnd()) == null
                ? null : returns.get(costs.returnEnd()).total();
        var results = available.stream().map(match -> {
                    String site = match.listing().pickupAddress();
                    return nearbyMatch(match, routes.get(site), baseline, returns.get(site), returnBaseline, costs);
                })
                .sorted(Comparator.comparing(NearbyMatch::landedEstimateCents, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(destination == null
                        ? Comparator.comparing(NearbyMatch::driveDistanceKm, Comparator.nullsLast(Comparator.naturalOrder()))
                                .thenComparing(NearbyMatch::driveMinutes, Comparator.nullsLast(Comparator.naturalOrder()))
                        : Comparator.comparing(NearbyMatch::extraMinutes, Comparator.nullsLast(Comparator.naturalOrder()))
                                .thenComparing(NearbyMatch::addedKm, Comparator.nullsLast(Comparator.naturalOrder())))
                        .thenComparingLong(NearbyMatch::rateTotalCents).thenComparing(match -> match.listing().id()))
                .toList();
        long compared = results.stream().filter(match -> destination == null
                ? match.driveDistanceKm() != null : match.extraMinutes() != null).count();
        String status = compared == 0 ? "unavailable" : compared == results.size() ? "complete" : "partial";
        return new NearbyResult(results, status, compared,
                results.stream().filter(match -> match.landedEstimateCents() != null).count());
    }

    private static CostBasis costBasis(NearbyRequest request, String destination) {
        if (request.extraKmRateCents() == null && request.extraMinuteRateCents() == null) return null;
        if (destination == null) throw invalid("Enter the first job stop for the full rental estimate.");
        String returnStart = address(request.returnStartAddress(), "the collector's starting address for the return");
        String returnEnd = address(request.returnEndAddress(), "the collector's destination after the return");
        int kilometreCents = request.extraKmRateCents() == null ? 0
                : integer(request.extraKmRateCents(), "a cost in cents per added kilometre", 0, 100_000);
        int minuteCents = request.extraMinuteRateCents() == null ? 0
                : integer(request.extraMinuteRateCents(), "a cost in cents per added minute", 0, 100_000);
        return new CostBasis(returnStart, returnEnd, kilometreCents, minuteCents);
    }

    private Map<String, PickupRoute> returnRoutes(CostBasis costs, LinkedHashSet<String> pickups) {
        pickups.add(costs.returnEnd());
        return comparePickupRoutes(costs.returnStart(), costs.returnEnd(), List.copyOf(pickups));
    }

    private Map<String, PickupRoute> comparePickupRoutes(String origin, String destination, List<String> pickups) {
        List<Callable<PickupRoute>> tasks = pickups.stream().map(pickup -> (Callable<PickupRoute>)
                () -> pickupRoute(origin, pickup, destination)).toList();
        var routes = new HashMap<String, PickupRoute>();
        // Bound both concurrent lookups and time spent on a search. Keep inventory matches if routing times out.
        try (var executor = Executors.newFixedThreadPool(6, Thread.ofVirtual().factory())) {
            var pending = executor.invokeAll(tasks, 7, TimeUnit.SECONDS);
            for (int i = 0; i < pending.size(); i++) {
                var future = pending.get(i);
                if (future.isCancelled()) continue;
                try {
                    PickupRoute route = future.get();
                    if (route != null) routes.put(pickups.get(i), route);
                } catch (ExecutionException failure) {
                    // Other pickup addresses can still have valid estimates.
                }
            }
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
        }
        return routes;
    }

    private PickupRoute pickupRoute(String origin, String pickup, String destination) {
        try {
            if (origin.equalsIgnoreCase(pickup)) {
                Drive total = destination == null || origin.equalsIgnoreCase(destination) ? SAME_ADDRESS
                        : drive(route(List.of(origin, destination), LOOKUP_TIMEOUT));
                return new PickupRoute(SAME_ADDRESS, total);
            }
            if (destination == null || pickup.equalsIgnoreCase(destination)) {
                Drive route = drive(route(List.of(origin, pickup), LOOKUP_TIMEOUT));
                return new PickupRoute(route, route);
            }
            var via = route(List.of(origin, pickup, destination), LOOKUP_TIMEOUT);
            return new PickupRoute(drive(via.path("legs").path(0)), drive(via));
        } catch (ResponseStatusException failure) {
            return null;
        }
    }

    private static NearbyMatch nearbyMatch(Match match, PickupRoute route, Drive baseline,
                                           PickupRoute returns, Drive returnBaseline, CostBasis costs) {
        Drive first = route == null ? null : route.firstLeg();
        Drive total = route == null ? null : route.total();
        Drive outwardDetour = detour(total, baseline);
        Drive returnDetour = detour(returns == null ? null : returns.total(), returnBaseline);
        Long logistics = costs == null || outwardDetour == null || returnDetour == null ? null
                : costOf(outwardDetour, returnDetour, costs);
        return new NearbyMatch(match.listing(), match.availableQuantity(), match.rateTotalCents(), match.distanceKm(),
                first == null ? null : first.distance(), first == null ? null : first.minutes(),
                outwardDetour == null ? null : outwardDetour.minutes(), outwardDetour == null ? null : outwardDetour.distance(),
                returnDetour == null ? null : returnDetour.minutes(), returnDetour == null ? null : returnDetour.distance(),
                logistics, logistics == null ? null : match.rateTotalCents() + logistics);
    }

    private static Drive detour(Drive total, Drive baseline) {
        return total == null || baseline == null ? null : new Drive(
                total.distance().subtract(baseline.distance()).max(BigDecimal.ZERO),
                Math.max(0, total.minutes() - baseline.minutes()));
    }

    private static long costOf(Drive pickup, Drive returns, CostBasis costs) {
        return pickup.distance().add(returns.distance()).multiply(BigDecimal.valueOf(costs.kilometreCents()))
                .setScale(0, RoundingMode.HALF_UP).longValue()
                + ((long) pickup.minutes() + returns.minutes()) * costs.minuteCents();
    }

    private static Drive drive(JsonNode value) {
        var distance = value.path("distanceKm");
        var minutes = value.path("trafficMinutes");
        if (!distance.isNumber() || distance.decimalValue().signum() < 0 || !minutes.isIntegralNumber()
                || !minutes.canConvertToInt() || minutes.asInt() < 0) return null;
        return new Drive(distance.decimalValue(), minutes.asInt());
    }

    private JsonNode route(List<String> addresses) {
        return route(addresses, Duration.ofSeconds(10));
    }

    private JsonNode route(List<String> addresses, Duration timeout) {
        var payload = json.createObjectNode();
        var stops = payload.putArray("addresses");
        addresses.forEach(stops::add);
        JsonNode result = planner.call("/api/route", payload, timeout);
        if (drive(result) == null) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The route service returned no drive estimate.");
        }
        return result;
    }

    private static String address(String value, String field) {
        String address = text(value, field, 250, true);
        if (address.length() < 5) throw invalid("Enter a complete address for the route comparison.");
        return address;
    }
}

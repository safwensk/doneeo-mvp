package com.doneeo.api;

import java.security.Principal;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import static com.doneeo.api.RentalRecords.*;

@RestController
class RentalController {
    private final RentalCatalog catalog;
    private final RentalBookings bookings;

    RentalController(RentalCatalog catalog, RentalBookings bookings) {
        this.catalog = catalog;
        this.bookings = bookings;
    }

    @GetMapping("/api/admin/rentals")
    Workspace admin(@RequestParam(required = false) String workCaseId) {
        return new Workspace(catalog.suppliers(), catalog.listings(null), bookings.bookings(null, workCaseId));
    }

    @GetMapping("/api/admin/rentals/bookings")
    List<Booking> adminBookings(@RequestParam(required = false) String workCaseId) {
        return bookings.bookings(null, workCaseId);
    }

    @PostMapping("/api/admin/rentals/suppliers")
    @ResponseStatus(HttpStatus.CREATED)
    Supplier createSupplier(@RequestBody Supplier input) { return catalog.saveSupplier(null, input); }

    @PostMapping("/api/admin/rentals/suppliers/{id}")
    Supplier updateSupplier(@PathVariable String id, @RequestBody Supplier input) { return catalog.saveSupplier(id, input); }

    @PostMapping("/api/admin/rentals/listings")
    @ResponseStatus(HttpStatus.CREATED)
    Listing createListing(@RequestBody Listing input) { return catalog.saveListing(null, null, input); }

    @PostMapping("/api/admin/rentals/listings/{id}")
    Listing updateListing(@PathVariable String id, @RequestBody Listing input) { return catalog.saveListing(id, null, input); }

    @PostMapping("/api/admin/rentals/listings/{id}/stock")
    Listing updateOwnerStock(@PathVariable String id, @RequestBody StockUpdate input) {
        Listing listing = catalog.requireListing(id, null);
        if (listing.ownerAccountId() == null) throw invalid("Use the supplier listing form to update this equipment.");
        return catalog.updateOwnerStock(listing.ownerAccountId(), id, input.quantity(), input.condition(), input.active());
    }

    @PostMapping("/api/admin/rentals/search")
    List<Match> search(@RequestBody Search input) { return bookings.search(input); }

    @GetMapping("/api/admin/rentals/lines")
    List<RentalLine> lines(@RequestParam String reference) { return bookings.rentalLines(reference); }

    @GetMapping("/api/workspace/orders/{reference}/rental-proposals")
    List<RentalProposal> proposals(Principal principal, @PathVariable String reference) {
        return bookings.proposals(reference, principal.getName());
    }

    @PostMapping("/api/workspace/orders/{reference}/rental-proposals/{id}/{action}")
    List<RentalProposal> decide(Principal principal, @PathVariable String reference, @PathVariable String id,
                                @PathVariable String action) {
        return bookings.decide(reference, principal.getName(), id, action);
    }

    @PostMapping("/api/admin/rentals/bookings")
    @ResponseStatus(HttpStatus.CREATED)
    Booking hold(@RequestBody Hold input) { return bookings.hold(input); }

    @PostMapping("/api/admin/rentals/bookings/{id}")
    Booking transition(@PathVariable String id, @RequestBody BookingChange change) { return bookings.transition(id, change); }

    @GetMapping({"/api/rentals/owner", "/api/executor/rentals"})
    Workspace owner(Principal principal) {
        String owner = principal.getName();
        return new Workspace(List.of(), catalog.listings(owner), bookings.bookings(owner, null));
    }

    @PostMapping({"/api/rentals/owner/listings", "/api/executor/rentals/listings"})
    @ResponseStatus(HttpStatus.CREATED)
    Listing createOwnerListing(Principal principal, @RequestBody Listing input) {
        return catalog.saveListing(null, principal.getName(), input);
    }

    @PostMapping({"/api/rentals/owner/listings/{id}", "/api/executor/rentals/listings/{id}"})
    Listing updateOwnerListing(Principal principal, @PathVariable String id, @RequestBody Listing input) {
        return catalog.saveListing(id, principal.getName(), input);
    }
}

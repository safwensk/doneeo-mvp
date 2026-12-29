package com.doneeo.api;

import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import static com.doneeo.api.RentalRecords.Listing;
import static com.doneeo.api.RentalRecords.StockUpdate;
import static com.doneeo.api.RentalRecords.invalid;

@RestController
@RequestMapping("/api/admin/providers/{accountId}/equipment")
class AdminProviderEquipment {
    private final RentalCatalog catalog;

    AdminProviderEquipment(RentalCatalog catalog) {
        this.catalog = catalog;
    }

    @GetMapping
    List<Listing> equipment(@PathVariable String accountId) {
        return catalog.listings(accountId);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Listing createDraft(@PathVariable String accountId, @RequestBody Listing input) {
        if (Boolean.TRUE.equals(input.active())) throw invalid("Save the equipment as a rental draft before turning rentals on.");
        catalog.executorName(accountId);
        return catalog.saveListing(null, accountId, input);
    }

    @PostMapping("/{listingId}")
    Listing update(@PathVariable String accountId, @PathVariable String listingId, @RequestBody StockUpdate input) {
        return catalog.updateOwnerStock(accountId, listingId, input.quantity(), input.condition(), input.active());
    }
}

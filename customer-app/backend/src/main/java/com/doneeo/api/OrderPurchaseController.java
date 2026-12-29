package com.doneeo.api;

import java.security.Principal;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import static com.doneeo.api.OrderPurchases.Purchase;

@RestController
class OrderPurchaseController {
    private final OrderPurchases purchases;

    OrderPurchaseController(OrderPurchases purchases) {
        this.purchases = purchases;
    }

    @GetMapping("/api/workspace/orders/{reference}/purchases")
    List<Purchase> customer(@PathVariable String reference, Principal principal) {
        return purchases.list(reference, principal.getName());
    }

    @PostMapping("/api/workspace/orders/{reference}/purchases/{id}/approve")
    Purchase approve(@PathVariable String reference, @PathVariable String id, Principal principal) {
        return purchases.decision(reference, id, principal.getName(), true);
    }

    @PostMapping("/api/workspace/orders/{reference}/purchases/{id}/decline")
    Purchase decline(@PathVariable String reference, @PathVariable String id, Principal principal) {
        return purchases.decision(reference, id, principal.getName(), false);
    }

    @GetMapping("/api/admin/orders/{reference}/purchases")
    List<Purchase> admin(@PathVariable String reference) {
        return purchases.list(reference, null);
    }

    @PostMapping("/api/admin/orders/{reference}/purchases")
    Purchase propose(@PathVariable String reference, @RequestBody OrderPurchases.Request request) {
        return purchases.propose(reference, request);
    }

    @PostMapping("/api/admin/orders/{reference}/purchases/{id}/receipt")
    Purchase receipt(@PathVariable String reference, @PathVariable String id, @RequestBody OrderPurchases.Receipt receipt) {
        return purchases.receipt(reference, id, receipt);
    }

    @PostMapping("/api/admin/orders/{reference}/purchases/{id}/cancel")
    Purchase cancel(@PathVariable String reference, @PathVariable String id) {
        return purchases.cancel(reference, id);
    }

    @PostMapping("/api/admin/orders/{reference}/purchases/{id}/refund")
    Purchase refund(@PathVariable String reference, @PathVariable String id, @RequestBody OrderPurchases.Receipt receipt) {
        return purchases.refund(reference, id, receipt);
    }
}

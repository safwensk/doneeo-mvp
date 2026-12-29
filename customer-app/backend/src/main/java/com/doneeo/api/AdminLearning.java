package com.doneeo.api;

import java.util.Set;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@RestController
public class AdminLearning {
    private static final Set<String> ACTIONS = Set.of("list", "review", "export", "backfill", "reopen",
            "overview", "attempts", "listSheets", "importSheets", "simulate");
    private final PlannerGateway planner;

    public AdminLearning(PlannerGateway planner) {
        this.planner = planner;
    }

    @PostMapping("/api/admin/learning")
    public ResponseEntity<JsonNode> learning(@RequestBody JsonNode input) {
        if (input == null || !input.isObject() || !ACTIONS.contains(input.path("action").asText(""))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a supported learning action.");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(planner.learning(input));
    }
}

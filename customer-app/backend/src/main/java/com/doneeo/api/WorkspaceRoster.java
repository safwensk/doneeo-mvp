package com.doneeo.api;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Local preview only. Evaluate the saved plan without copying the roster into the planner. */
@Service
final class WorkspaceRoster {
    private final ObjectMapper json;
    private final String python;
    private final String jdbcUrl;
    private final Path script;
    private final Semaphore slots = new Semaphore(2);

    WorkspaceRoster(ObjectMapper json, @Value("${DONEEO_ROSTER_PYTHON:}") String python,
                    @Value("${spring.datasource.url}") String jdbcUrl,
                    @Value("${DONEEO_ROSTER_SCRIPT:}") String script) {
        this.json = json;
        this.python = python;
        this.jdbcUrl = jdbcUrl;
        this.script = script.isBlank() ? null : Path.of(script);
    }

    ObjectNode check(JsonNode saved, JsonNode quote) {
        var unavailable = json.createObjectNode().put("status", "catalogue_unavailable").put("optionCount", 0);
        if (!saved.path("planConfirmed").asBoolean(false) || !saved.path("requirementReady").asBoolean(false)) {
            return unavailable.put("status", "plan_not_confirmed");
        }
        if (script == null || python.isBlank() || !jdbcUrl.startsWith("jdbc:sqlite:") ||
                !Files.isRegularFile(script) || !slots.tryAcquire()) return unavailable;
        Process process = null;
        try {
            Path database = Path.of(jdbcUrl.substring("jdbc:sqlite:".length()).split("\\?", 2)[0]).toAbsolutePath().normalize();
            if (!Files.isRegularFile(database)) return unavailable;
            var input = json.createObjectNode();
            var analysis = input.putObject("analysis");
            for (var key : Set.of("planConfirmed","intelligence","rulesGate","equipment","routeNodes","scheduleWindow",
                    "visitSchedule","recurrence","handlingAndDelivery","extractedAnswers")) {
                if (saved.path("analysis").has(key)) analysis.set(key, saved.path("analysis").path(key));
            }
            var option = quote.path("option");
            input.set("timing", option.path("timing"));
            input.set("equipmentRows", option.path("equipmentRows"));
            input.put("customerParticipation", option.path("customerParticipation").asBoolean(false));
            byte[] encoded = json.writeValueAsBytes(input);
            if (encoded.length > 500000) return unavailable;

            // Paths are supplied by the local launcher. No request values enter a command line.
            ProcessBuilder builder = new ProcessBuilder(python, "-I", "-B", "-X", "utf8",
                    script.toString(), database.toString()).redirectError(ProcessBuilder.Redirect.DISCARD);
            builder.environment().keySet().removeIf(name -> !Set.of("SYSTEMROOT","WINDIR","TEMP","TMP","LOCALAPPDATA")
                    .contains(name.toUpperCase(java.util.Locale.ROOT)));
            process = builder.start();
            try (var stdin = process.getOutputStream()) { stdin.write(encoded); }
            if (!process.waitFor(8, TimeUnit.SECONDS) || process.exitValue() != 0) return unavailable;
            try (var stdout = process.getInputStream()) {
                var result = json.readTree(stdout.readNBytes(2048));
                String status = result.path("status").asText("");
                if (!Set.of("plan_not_confirmed","unresolved_location","schedule_needs_review","travel_time_needs_review",
                        "unclassified_skill_or_trade","missing_executable_task_detail","no_complete_roster",
                        "requires_customer_approval","feasible_in_fixture").contains(status)) return unavailable;
                return json.createObjectNode().put("status", status)
                        .put("optionCount", Math.clamp(result.path("optionCount").asInt(0), 0, 3))
                        .put("requiresApproval", result.path("requiresApproval").asBoolean(false));
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return unavailable;
        } catch (IOException | RuntimeException problem) {
            return unavailable;
        } finally {
            if (process != null && process.isAlive()) process.destroyForcibly();
            slots.release();
        }
    }
}

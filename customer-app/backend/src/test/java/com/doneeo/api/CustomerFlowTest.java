package com.doneeo.api;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import com.sun.net.httpserver.HttpServer;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(classes = DoneeoApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.port=0",
        "spring.datasource.url=jdbc:h2:mem:customer-flow;DB_CLOSE_DELAY=-1",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "DONEEO_EXECUTOR_DEMO=true",
        "DONEEO_EXECUTOR_DOCUMENT_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
})
class CustomerFlowTest {
    @Value("${local.server.port}") int port;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate database;
    static final AtomicInteger calls = new AtomicInteger();
    static final ObjectMapper fixtureJson = JsonMapper.builder().build();
    static HttpServer plannerStub;
    static JsonNode lastCommand;
    static final String ADMIN_EMAIL = "staff@example.test";
    static final String ADMIN_PASSWORD = UUID.randomUUID().toString();

    @DynamicPropertySource
    static void plannerAddress(DynamicPropertyRegistry properties) throws Exception {
        plannerStub = HttpServer.create(new java.net.InetSocketAddress("localhost", 0), 0);
        plannerStub.createContext("/api/plan", exchange -> {
            calls.incrementAndGet();
            lastCommand = fixtureJson.readTree(exchange.getRequestBody());
            boolean answered = lastCommand.path("answers").has("customer_help");
            ObjectNode result = fixtureJson.createObjectNode()
                    .put("workCaseId", lastCommand.path("workCaseId").asText("WC-" + lastCommand.path("correlationId").asText()))
                    .put("jobOrderId", "JOB-test")
                    .put("state", "INTELLIGENCE_IN_PROGRESS").put("currentLayerId", "L02")
                    .put("correlationId", lastCommand.path("correlationId").asText())
                    .put("stateVersion", answered ? 3 : 2)
                    .put("requirementReady", answered).put("mode", "safe-fallback+rules");
            ObjectNode analysis = result.putObject("analysis");
            analysis.put("title", "Move and assemble").put("summary", "Two tasks preserved.");
            analysis.put("sourceText", lastCommand.path("request").asText("Move a sofa and assemble a desk."));
            analysis.putObject("extractedAnswers");
            result.set("answers", lastCommand.path("answers"));
            analysis.putArray("tasks").add("Move the sofa").add("Assemble the desk");
            analysis.putObject("intelligence").put("version", "original-engine");
            analysis.putArray("questions").addObject().put("id", "customer_help")
                    .put("label", "Can you help with the lifting?")
                    .put("type", "boolean").put("required", true);
            byte[] data = fixtureJson.writeValueAsBytes(result);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, data.length);
            try (var stream = exchange.getResponseBody()) { stream.write(data); }
        });
        plannerStub.createContext("/api/route", exchange -> {
            var addresses = fixtureJson.readTree(exchange.getRequestBody()).path("addresses");
            if ("10 Dispatch Test Avenue".equals(addresses.path(0).asText())) {
                String stop = addresses.path(1).asText();
                var estimate = switch (stop) {
                    case "30 Dispatch Test Depot" -> new int[]{3, 8, 11, 24};
                    case "40 Dispatch Test Branch" -> new int[]{6, 12, 9, 18};
                    case "50 Dispatch Test Job Site" -> new int[]{8, 15, 8, 15};
                    default -> null;
                };
                if (estimate != null) {
                    boolean via = addresses.size() == 3;
                    var route = fixtureJson.createObjectNode().put("distanceKm", estimate[via ? 2 : 0])
                            .put("trafficMinutes", estimate[via ? 3 : 1]);
                    route.putArray("legs").addObject().put("distanceKm", estimate[0]).put("trafficMinutes", estimate[1]);
                    byte[] data = fixtureJson.writeValueAsBytes(route);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, data.length);
                    try (var stream = exchange.getResponseBody()) { stream.write(data); }
                    return;
                }
            }
            if ("101 Rental Test Avenue".equals(addresses.path(0).asText())) {
                boolean direct = addresses.size() == 2;
                byte[] route = fixtureJson.writeValueAsBytes(Map.of("distanceKm", direct ? 4 : 6, "trafficMinutes", direct ? 10 : 17));
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, route.length);
                try (var stream = exchange.getResponseBody()) { stream.write(route); }
                return;
            }
            var origin = addresses.path(0).asText();
            if ("15 Job Test Street, Montréal, QC, H2X 1X1".equals(addresses.path(1).asText())
                    && origin.matches("([123]0) Proximity Test Avenue, Montréal, QC, H2X 1X1, Canada")) {
                int distance = Integer.parseInt(origin.substring(0, 2));
                byte[] route = fixtureJson.writeValueAsBytes(Map.of("distanceKm", distance, "trafficMinutes", distance + 5));
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, route.length);
                try (var stream = exchange.getResponseBody()) { stream.write(route); }
                return;
            }
            byte[] data = "{\"error\":\"Route provider credentials need configuration\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(401, data.length);
            try (var stream = exchange.getResponseBody()) { stream.write(data); }
        });
        plannerStub.createContext("/api/operations", exchange -> {
            var command = fixtureJson.readTree(exchange.getRequestBody());
            var result = fixtureJson.createObjectNode().put("ok", true)
                    .put("reference", command.path("payload").path("public_reference").asText());
            result.putObject("control").put("state", "FULFILLING")
                    .put("currentLayerId", "L04").put("stateVersion", 4);
            byte[] data = fixtureJson.writeValueAsBytes(result);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, data.length);
            try (var stream = exchange.getResponseBody()) { stream.write(data); }
        });
        plannerStub.start();
        properties.add("doneeo.planner.url", () -> "http://localhost:" + plannerStub.getAddress().getPort());
        String adminHash = new BCryptPasswordEncoder(10).encode(ADMIN_PASSWORD);
        properties.add("DONEEO_ADMIN_EMAIL", () -> ADMIN_EMAIL);
        properties.add("DONEEO_ADMIN_PASSWORD_HASH", () -> adminHash);
    }

    @AfterAll
    static void stopPlanner() {
        if (plannerStub != null) plannerStub.stop(0);
    }

    @Test
    void operatorAccessRequiresDedicatedCredentialsAndFreshCsrf() throws Exception {
        Client operator = new Client();
        assertEquals(401, operator.request("GET", "/api/admin/equipment", null, false).statusCode());
        operator.refreshCsrf();
        var credentials = Map.of("email", ADMIN_EMAIL, "password", ADMIN_PASSWORD);
        assertEquals(403, operator.request("POST", "/api/admin/login", credentials, false).statusCode());

        String customerPassword = UUID.randomUUID().toString();
        assertEquals(200, operator.request("POST", "/api/auth/register", Map.of(
                "name", "Separate customer account", "email", ADMIN_EMAIL,
                "password", customerPassword), true).statusCode());
        operator.refreshCsrf();
        assertEquals(403, operator.request("GET", "/api/admin/equipment", null, false).statusCode());
        assertEquals(401, operator.request("POST", "/api/admin/login", Map.of(
                "email", ADMIN_EMAIL, "password", customerPassword), true).statusCode());
        var login = operator.request("POST", "/api/admin/login", credentials, true);
        assertEquals(200, login.statusCode(), login.body());
        assertTrue(json.readTree(login.body()).path("admin").asBoolean());
        assertEquals(403, operator.request("POST", "/api/auth/logout", Map.of(), true).statusCode());
        var session = json.readTree(operator.request("GET", "/api/auth/session", null, false).body());
        assertTrue(session.path("admin").asBoolean());
        assertTrue(session.path("user").isEmpty());
        assertEquals(200, operator.request("GET", "/api/admin/equipment", null, false).statusCode());
        assertEquals(403, operator.request("GET", "/api/workspace/latest", null, false).statusCode());
        operator.refreshCsrf();
        assertEquals(204, operator.request("POST", "/api/auth/logout", Map.of(), true).statusCode());
        assertEquals(401, operator.request("GET", "/api/admin/equipment", null, false).statusCode());
    }

    @Test
    void loginOwnershipAnswerContinuityAndRetry() throws Exception {
        Client owner = new Client();
        assertEquals(401, owner.request("GET", "/api/chat/latest", null, false).statusCode());
        owner.refreshCsrf();
        String email = UUID.randomUUID() + "@example.test";
        Map<String, String> credentials = Map.of("name", "Test customer", "email", email,
                "password", "A-test-only-password-2026");
        assertEquals(403, owner.request("POST", "/api/auth/register", credentials, false).statusCode());
        var registration = owner.request("POST", "/api/auth/register", credentials, true);
        assertEquals(200, registration.statusCode(), registration.body());
        assertNotEquals(credentials.get("password"), database.queryForObject(
                "SELECT password_hash FROM customer_accounts WHERE email=?", String.class, email));
        owner.refreshCsrf();

        String conversation = UUID.randomUUID().toString();
        String operation = UUID.randomUUID().toString();
        Map<String, Object> first = Map.of("conversationId", conversation, "operationId", operation,
                "message", "Move a sofa and assemble a desk.");
        int beforeInitial = calls.get();
        var firstResponse = owner.request("POST", "/api/chat", first, true);
        assertEquals(200, firstResponse.statusCode(), firstResponse.body());
        String workCaseId = json.readTree(firstResponse.body()).path("control").path("workCaseId").asText();
        var replay = owner.request("POST", "/api/chat", first, true);
        assertEquals(firstResponse.body(), replay.body());
        assertEquals(beforeInitial + 1, calls.get(), "A retry must not re-run the planner.");

        Client other = new Client();
        other.refreshCsrf();
        assertEquals(200, other.request("POST", "/api/auth/register",
                Map.of("name", "Other customer", "email", UUID.randomUUID() + "@example.test",
                        "password", "Another-test-password-2026"), true).statusCode());
        other.refreshCsrf();
        JsonNode otherLatest = json.readTree(other.request("GET", "/api/chat/latest", null, false).body());
        assertTrue(otherLatest.path("conversation").isNull());
        var forbidden = other.request("POST", "/api/chat", Map.of(
                "conversationId", conversation, "operationId", UUID.randomUUID().toString(),
                "message", "Try to read another customer's request"), true);
        assertEquals(404, forbidden.statusCode());

        var answer = owner.request("POST", "/api/chat", Map.of(
                "conversationId", conversation, "operationId", UUID.randomUUID().toString(),
                "message", "No", "questionId", "customer_help", "answer", false), true);
        assertEquals(200, answer.statusCode(), answer.body());
        JsonNode updated = json.readTree(answer.body());
        assertEquals("PLAN_READY", updated.path("stage").asText());
        assertEquals(workCaseId, updated.path("control").path("workCaseId").asText());
        assertEquals(4, updated.path("history").size());
        assertEquals(workCaseId, lastCommand.path("workCaseId").asText());
        assertTrue(lastCommand.path("answers").path("customer_help").isBoolean());
        assertFalse(lastCommand.path("answers").path("customer_help").asBoolean());
        assertEquals(2, lastCommand.path("expectedStateVersion").asInt());
        assertEquals(204, owner.request("POST", "/api/auth/logout", Map.of(), true).statusCode());
        assertEquals(401, owner.request("GET", "/api/chat/latest", null, false).statusCode());
        owner.refreshCsrf();
        assertEquals(200, owner.request("POST", "/api/auth/login", credentials, true).statusCode());
        JsonNode restored = json.readTree(owner.request("GET", "/api/chat/latest", null, false).body());
        assertEquals(conversation, restored.path("conversation").path("conversationId").asText());
        assertEquals(4, restored.path("conversation").path("history").size());

        // The native GitHub workspace receives the complete engine payload,
        // including work saved by the previous chat UI.
        JsonNode workspace = json.readTree(owner.request("GET", "/api/workspace/latest", null, false).body());
        assertEquals(workCaseId, workspace.path("workCaseId").asText());
        assertEquals(2, workspace.path("analysis").path("tasks").size());
        assertEquals("original-engine", workspace.path("analysis").path("intelligence").path("version").asText());
        assertFalse(workspace.path("answers").path("customer_help").asBoolean());
        assertEquals("L02", workspace.path("currentLayerId").asText());
        assertTrue(json.readTree(other.request("GET", "/api/workspace/latest", null, false).body()).isEmpty());
        assertEquals(404, other.request("POST", "/api/plan", Map.of(
                "workCaseId", workCaseId, "resume", true, "operationId", "foreign-resume"), true).statusCode());
        assertEquals(403, owner.request("POST", "/api/plan", Map.of(
                "workCaseId", workCaseId, "operationId", "missing-csrf"), false).statusCode());
        var nativeAnswer = Map.of(
                "workCaseId", workCaseId, "expectedStateVersion", 3,
                "correlationId", conversation, "operationId", "answer-WC-test-v3-location",
                "answers", Map.of("customer_help", false, "service_address", "123 Example Street"));
        int before = calls.get();
        var nativeResponse = owner.request("POST", "/api/plan", nativeAnswer, true);
        assertEquals(200, nativeResponse.statusCode(), nativeResponse.body());
        assertEquals("123 Example Street", lastCommand.path("answers").path("service_address").asText());
        assertEquals(3, lastCommand.path("expectedStateVersion").asInt());
        assertEquals(nativeResponse.body(), owner.request("POST", "/api/plan", nativeAnswer, true).body());
        assertEquals(before + 1, calls.get());
        assertEquals(409, owner.request("POST", "/api/plan", Map.of(
                "workCaseId", workCaseId, "operationId", "answer-WC-test-v3-location",
                "answers", Map.of("service_address", "different")), true).statusCode());
        assertEquals(403, owner.request("POST", "/api/operations",
                Map.of("action", "reset_test_data"), true).statusCode());
        assertEquals(404, other.request("POST", "/api/operations", Map.of(
                "action", "create_work_order", "payload", Map.of(
                        "work_case_id", workCaseId, "public_reference", "DN-FOREIGN")), true).statusCode());
        assertEquals(502, owner.request("POST", "/api/route",
                Map.of("addresses", new String[]{"A", "B"}), true).statusCode());
        assertEquals(200, owner.request("GET", "/api/workspace/latest", null, false).statusCode(),
                "An upstream credential failure must not sign out the customer.");
    }

    @Test
    void discussionPersistsFromIntakeThroughClarificationWithoutDuplicateTurns() throws Exception {
        Client owner = new Client();
        owner.refreshCsrf();
        assertEquals(200, owner.request("POST", "/api/auth/register", Map.of(
                "name", "Conversation test", "email", UUID.randomUUID() + "@example.test",
                "password", "Local-discussion-test-2026!"), true).statusCode());
        owner.refreshCsrf();
        String correlation = UUID.randomUUID().toString();
        var intake = Map.of("request", "Move a sofa and assemble a desk.",
                "operationId", UUID.randomUUID().toString(), "correlationId", correlation);
        var first = owner.request("POST", "/api/plan", intake, true);
        assertEquals(200, first.statusCode(), first.body());
        JsonNode started = json.readTree(first.body());
        assertEquals(2, started.path("discussion").size());
        assertEquals("user", started.path("discussion").path(0).path("role").asText());
        assertEquals(intake.get("request"), started.path("discussion").path(0).path("text").asText());
        assertEquals("Two tasks preserved.", started.path("discussion").path(1).path("text").asText());
        assertFalse(started.path("requirementReady").asBoolean());
        assertEquals(first.body(), owner.request("POST", "/api/plan", intake, true).body());

        var reply = Map.of(
                "workCaseId", started.path("workCaseId").asText(), "expectedStateVersion", 2,
                "operationId", UUID.randomUUID().toString(), "correlationId", correlation,
                "answers", Map.of("customer_help", false), "discussionQuestionId", "customer_help");
        var answered = owner.request("POST", "/api/plan", reply, true);
        assertEquals(200, answered.statusCode(), answered.body());
        JsonNode completed = json.readTree(answered.body());
        assertEquals(4, completed.path("discussion").size());
        assertEquals("Can you help with the lifting?", completed.path("discussion").path(2).path("text").asText());
        assertEquals("Doneeo can handle it", completed.path("discussion").path(3).path("text").asText());
        assertTrue(completed.path("requirementReady").asBoolean());
        assertFalse(lastCommand.has("discussionQuestionId"), "Conversation metadata stays at the customer gateway.");
        assertEquals(answered.body(), owner.request("POST", "/api/plan", reply, true).body());
        JsonNode restored = json.readTree(owner.request("GET", "/api/workspace/latest", null, false).body());
        assertEquals(completed.path("discussion"), restored.path("discussion"));
        int beforeBadTurn = calls.get();
        assertEquals(400, owner.request("POST", "/api/plan", Map.of(
                "workCaseId", started.path("workCaseId").asText(), "expectedStateVersion", 3,
                "operationId", UUID.randomUUID().toString(), "discussionQuestionId", "unknown_question",
                "answers", Map.of("unknown_question", "anything")), true).statusCode());
        assertEquals(beforeBadTurn, calls.get());
    }

    @Test
    void executorProfilesStayPrivateAndValidateAvailabilityAndQualifications() throws Exception {
        String path = "/api/executor/profile";
        Client owner = new Client();
        assertEquals(401, owner.request("GET", path, null, false).statusCode());
        owner.refreshCsrf();
        var credentials = Map.of("name", "Preview worker", "email", UUID.randomUUID() + "@example.test",
                "password", "A-test-only-password-2026");
        var account = owner.request("POST", "/api/auth/register", credentials, true);
        assertEquals(200, account.statusCode(), account.body());
        String accountId = json.readTree(account.body()).path("id").asText();
        owner.refreshCsrf();
        assertEquals(204, owner.request("GET", path, null, false).statusCode());

        var profile = json.createObjectNode().put("role", "helper").put("serviceArea", " Toronto ")
                .put("skills", "Assembly and lifting").put("equipment", "Hand tools").put("timeZone", "America/Toronto");
        var monday = profile.putArray("availability").addObject().put("day", "MONDAY")
                .put("start", "09:00").put("end", "08:00");
        var update = Map.of("accountId", accountId, "profile", profile);
        assertEquals(403, owner.request("POST", path, update, false).statusCode());
        assertEquals(400, owner.request("POST", path, update, true).statusCode());
        monday.put("end", "17:00");
        var saved = owner.request("POST", path, update, true);
        assertEquals(200, saved.statusCode(), saved.body());
        assertEquals("Toronto", json.readTree(saved.body()).path("serviceArea").asText());

        Client other = new Client();
        other.refreshCsrf();
        assertEquals(200, other.request("POST", "/api/auth/register", Map.of("name", "Another worker",
                "email", UUID.randomUUID() + "@example.test", "password", "A-test-only-password-2026"), true).statusCode());
        other.refreshCsrf();
        assertEquals(204, other.request("GET", path, null, false).statusCode());
        assertEquals(409, other.request("POST", path, update, true).statusCode());

        assertEquals(204, owner.request("POST", "/api/auth/logout", Map.of(), true).statusCode());
        assertEquals(401, owner.request("GET", path, null, false).statusCode());
        owner.refreshCsrf();
        assertEquals(200, owner.request("POST", "/api/auth/login", credentials, true).statusCode());
        owner.refreshCsrf();
        assertEquals(json.readTree(saved.body()), json.readTree(owner.request("GET", path, null, false).body()));

        profile.put("role", "professional");
        profile.putArray("availability");
        assertEquals(400, owner.request("POST", path, update, true).statusCode());
        profile.putObject("qualifications").put("trade", "Electrician").put("region", "Ontario");
        var upgraded = owner.request("POST", path, update, true);
        assertEquals(200, upgraded.statusCode(), upgraded.body());
        var reloaded = json.readTree(owner.request("GET", path, null, false).body());
        assertEquals("professional", reloaded.path("role").asText());
        assertEquals("Electrician", reloaded.path("qualifications").path("trade").asText());
        assertEquals(0, reloaded.path("availability").size());
    }

    @Test
    void localWorkerDocumentsUsePersistentEncryptionWithoutDemo(@TempDir Path dataDirectory) throws Exception {
        String accountId = createWorker(new Client());
        var notifications = new ExecutorNotifications(database);
        byte[] fixture = "%PDF-1.4\nSynthetic worker verification\n%%EOF".getBytes(StandardCharsets.UTF_8);
        var identity = new ExecutorAssets.Upload(accountId, "identity", Base64.getEncoder().encodeToString(fixture), false);
        var unconfigured = new ExecutorAssets(database, notifications, false, false, "", "", dataDirectory.toString());
        var unavailable = assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> unconfigured.upload(() -> accountId, identity));
        assertEquals(503, unavailable.getStatusCode().value());
        assertTrue(unconfigured.documents(accountId).isEmpty());

        var local = new ExecutorAssets(database, notifications, false, true, "", "", dataDirectory.toString());
        var sample = new ExecutorAssets.Upload(accountId, "identity", null, true);
        var rejected = assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> local.upload(() -> accountId, sample));
        assertEquals(400, rejected.getStatusCode().value());
        var saved = local.upload(() -> accountId, identity).getFirst();
        assertTrue(saved.hasFile());
        assertEquals("IN_REVIEW", saved.status());
        assertEquals(32, Files.size(dataDirectory.resolve("executor-preview.key")));
        byte[] stored = database.queryForObject("SELECT encrypted_content FROM executor_assets WHERE account_id=? AND kind='identity'",
                byte[].class, accountId);
        assertFalse(Arrays.equals(fixture, stored));

        var restarted = new ExecutorAssets(database, notifications, false, true, "", "", dataDirectory.toString());
        assertArrayEquals(fixture, restarted.ownFile(() -> accountId, "identity").getBody());
    }

    @Test
    void workerOnboardingOfferAndCalendarUseTheSameAccountAndFullWindow() throws Exception {
        Client owner = new Client();
        String accountId = createWorker(owner);
        var profile = json.createObjectNode().put("role", "professional").put("timeZone", "America/Toronto")
                .put("serviceArea", "Downtown Toronto and the Junction");
        profile.putObject("qualifications").put("trade", "Electrician").put("region", "Ontario");
        var availability = profile.putArray("availability");
        Arrays.stream(java.time.DayOfWeek.values()).forEach(day -> availability.addObject()
                .put("day", day.name()).put("start", "08:00").put("end", "17:00"));
        var setup = profile.putObject("setup").put("radiusKm", 20).put("driverLicensed", true).put("about", "Example setup");
        setup.putObject("address").put("street", "100 Test Avenue").put("city", "Toronto").put("region", "Ontario")
                .put("postalCode", "M5V 1A1").put("country", "Canada");
        setup.putArray("workTypes").addObject().put("label", "Furniture assembly").put("level", "independent");
        setup.putArray("kit").add("Cordless drill and bits").add("Stud finder");
        setup.putObject("vehicle").put("type", "Cargo van").put("cargo", "Room for a six-foot ladder");
        setup.putArray("blockedDates");
        String base = "/api/executor";
        var update = Map.of("accountId", accountId, "profile", profile);
        assertEquals(200, owner.request("POST", base+"/profile/draft", update, true).statusCode());
        assertEquals(200, owner.request("GET", base+"/profile/draft", null, false).statusCode());
        assertEquals(400, owner.request("POST", base+"/profile", update, true).statusCode());
        String fixture = "%PDF-1.4\nDoneeo test fixture\n%%EOF";
        String fixtureBytes = Base64.getEncoder().encodeToString(fixture.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertEquals(200, owner.request("POST", base+"/assets", Map.of("accountId", accountId,"kind","identity","data",fixtureBytes), true).statusCode());
        assertEquals(fixture, owner.request("GET",base+"/assets/identity",null,false).body());
        byte[] encrypted=database.queryForObject("SELECT encrypted_content FROM executor_assets WHERE account_id=? AND kind='identity'",byte[].class,accountId);
        assertFalse(Arrays.equals(fixture.getBytes(java.nio.charset.StandardCharsets.UTF_8),encrypted));
        assertEquals(200, owner.request("POST", base+"/assets", Map.of("accountId", accountId,"kind","trade","sample",true), true).statusCode());
        assertEquals(400, owner.request("POST", base+"/profile", update, true).statusCode());
        assertEquals(200, owner.request("POST", base+"/assets", Map.of("accountId", accountId,"kind","driver","sample",true), true).statusCode());
        var saved = owner.request("POST", base+"/profile", update, true);
        assertEquals(200, saved.statusCode(), saved.body());
        JsonNode savedProfile = json.readTree(saved.body());
        assertEquals("Downtown Toronto and the Junction", savedProfile.path("serviceArea").asText());
        assertEquals(204, owner.request("GET", base+"/profile/draft", null, false).statusCode());
        assertEquals(403, owner.request("GET", base+"/reviews", null, false).statusCode());

        var location = json.createObjectNode().put("accountId", accountId).put("serviceArea", "Toronto west end").put("radiusKm", 25);
        location.putObject("address").put("street", "200 Test Avenue").put("unit", "8")
                .put("city", "Toronto").put("region", "Ontario").put("postalCode", "M6P 1A1").put("country", "Canada");
        var changedLocation = owner.request("POST", base+"/profile/location", location, true);
        assertEquals(200, changedLocation.statusCode(), changedLocation.body());
        JsonNode changedProfile = json.readTree(changedLocation.body());
        assertEquals("Toronto west end", changedProfile.path("serviceArea").asText());
        assertEquals("200 Test Avenue", changedProfile.at("/setup/address/street").asText());
        assertEquals("8", changedProfile.at("/setup/address/unit").asText());
        assertEquals(25, changedProfile.at("/setup/radiusKm").asInt());
        assertEquals(savedProfile.at("/setup/vehicle"), changedProfile.at("/setup/vehicle"));
        assertEquals(savedProfile.at("/setup/kit"), changedProfile.at("/setup/kit"));
        assertEquals(savedProfile.path("availability"), changedProfile.path("availability"));
        var cityFallback = owner.request("POST", base+"/profile/location", location.deepCopy().put("serviceArea", ""), true);
        assertEquals(200, cityFallback.statusCode(), cityFallback.body());
        assertEquals("Toronto", json.readTree(cityFallback.body()).path("serviceArea").asText());

        var startedDraft = profile.deepCopy();
        ((ObjectNode) startedDraft.path("setup")).put("about", "Unsaved profile edit");
        assertEquals(200, owner.request("POST", base+"/profile/draft", Map.of("accountId", accountId, "profile", startedDraft), true).statusCode());
        var kit = java.util.List.of("Cordless drill and bits", "Stud finder", "Panel cart");
        var kitEdit = Map.of("accountId", accountId, "kit", kit,
                "vehicle", Map.of("type", "Cargo van", "cargo", "Secured tool rack"));
        var savedKit = owner.request("POST", base+"/profile/kit", kitEdit, true);
        assertEquals(200, savedKit.statusCode(), savedKit.body());
        var withKit = json.readTree(savedKit.body());
        assertEquals("Panel cart", withKit.at("/setup/kit/2").asText());
        assertEquals("Secured tool rack", withKit.at("/setup/vehicle/cargo").asText());
        assertEquals("200 Test Avenue", withKit.at("/setup/address/street").asText());
        assertEquals(savedProfile.path("qualifications"), withKit.path("qualifications"));
        assertEquals(savedProfile.path("availability"), withKit.path("availability"));
        assertTrue(withKit.at("/setup/driverLicensed").asBoolean());
        assertEquals("Example setup", withKit.at("/setup/about").asText());
        var savedDraft = json.readTree(owner.request("GET", base+"/profile/draft", null, false).body());
        assertEquals("Unsaved profile edit", savedDraft.at("/setup/about").asText());
        assertEquals(withKit.at("/setup/kit"), savedDraft.at("/setup/kit"));

        var schedule = Map.of("accountId", accountId, "timeZone", "America/New_York",
                "availability", availability, "blockedDates", java.util.List.of("2099-01-01"));
        var calendarSaved = owner.request("POST", base+"/profile/availability", schedule, true);
        assertEquals(200, calendarSaved.statusCode(), calendarSaved.body());
        var withAvailability = json.readTree(calendarSaved.body());
        assertEquals("America/New_York", withAvailability.path("timeZone").asText());
        assertEquals("2099-01-01", withAvailability.at("/setup/blockedDates/0").asText());
        assertEquals(withKit.at("/setup/kit"), withAvailability.at("/setup/kit"));
        assertEquals(withKit.at("/setup/address"), withAvailability.at("/setup/address"));
        var calendarDraft = json.readTree(owner.request("GET", base+"/profile/draft", null, false).body());
        assertEquals("Unsaved profile edit", calendarDraft.at("/setup/about").asText());
        assertEquals(withAvailability.path("timeZone"), calendarDraft.path("timeZone"));
        assertEquals(withAvailability.at("/setup/blockedDates"), calendarDraft.at("/setup/blockedDates"));

        var offered = owner.request("POST", base+"/jobs/sample", Map.of("accountId",accountId), true);
        assertEquals(200, offered.statusCode(), offered.body());
        JsonNode job = json.readTree(offered.body());
        String jobId = job.path("id").asText();
        assertEquals(225 * 60000L, job.path("end").asLong()-job.path("start").asLong());
        assertEquals(2, job.path("plan").path("workerKit").size());
        assertTrue(json.readTree(owner.request("GET",base+"/workspace",null,false).body()).path("notifications").size()>0);
        Client other = new Client();
        createWorker(other);
        assertEquals(409, other.request("POST", base+"/profile/location", location, true).statusCode());
        assertEquals(409, other.request("POST", base+"/profile/kit", kitEdit, true).statusCode());
        assertEquals(409, other.request("POST", base+"/profile/availability", schedule, true).statusCode());
        assertEquals(404, other.request("GET",base+"/assets/identity",null,false).statusCode());
        assertEquals(404, other.request("GET", base+"/jobs/"+jobId, null, false).statusCode());
        String jobPath = base+"/jobs/"+jobId;
        assertEquals(400, owner.request("POST",jobPath,Map.of("accountId",accountId,"action","accept"),true).statusCode());
        assertEquals(200, owner.request("POST",jobPath,Map.of("accountId",accountId,"action","missing","message","Drill and bits"),true).statusCode());
        var acceptance = Map.of("accountId",accountId,"action","accept","bringConfirmed",true);
        assertEquals(409, owner.request("POST",jobPath,acceptance,true).statusCode());
        assertEquals(200, owner.request("POST",jobPath,Map.of("accountId",accountId,"action","resolve_sample_equipment"),true).statusCode());
        var accepted = owner.request("POST",jobPath,acceptance,true);
        assertEquals(200, accepted.statusCode(), accepted.body());
        assertEquals("UPCOMING", json.readTree(accepted.body()).path("job").path("status").asText());
        assertEquals(200, owner.request("POST",jobPath,acceptance,true).statusCode());

        String overlapping = UUID.randomUUID().toString();
        database.update("INSERT INTO executor_jobs SELECT ?,account_id,start_at,end_at,'OFFERED',0,0,plan_json FROM executor_jobs WHERE id=?",
                overlapping,jobId);
        assertEquals(409, owner.request("POST",base+"/jobs/"+overlapping,acceptance,true).statusCode());
        assertEquals(200, owner.request("POST",base+"/jobs/"+overlapping,Map.of("accountId",accountId,"action","decline"),true).statusCode());
        for(int i=0;i<4;i++) assertEquals(200, owner.request("POST",jobPath,Map.of("accountId",accountId,"action","advance","step",i),true).statusCode());
        var done = owner.request("POST",jobPath,Map.of("accountId",accountId,"action","complete_sample"),true);
        assertEquals(200,done.statusCode(),done.body());
        var finished = json.readTree(done.body()).path("job");
        assertEquals("COMPLETED", finished.path("status").asText());
        assertTrue(finished.path("completedAt").asLong() > 0);
        var retry = owner.request("POST", jobPath, Map.of("accountId", accountId, "action", "complete_sample"), true);
        assertEquals(finished.path("completedAt"), json.readTree(retry.body()).path("job").path("completedAt"));
        var performance = json.readTree(owner.request("GET", base+"/workspace", null, false).body()).path("stats");
        assertEquals(0, performance.path("completedJobs").asInt());
        assertEquals(0, performance.path("earnedTotalCents").asLong());
        assertTrue(performance.path("averageRating").isNull());
        assertEquals(1, performance.path("sample").path("completedJobs").asInt());
        assertEquals(14500, performance.path("sample").path("earnedTotalCents").asLong());
        assertEquals(14500, performance.path("sample").path("earnedThisWeekCents").asLong());
        var otherStats = json.readTree(other.request("GET", base+"/workspace", null, false).body()).path("stats");
        assertEquals(0, otherStats.path("sample").path("completedJobs").asInt());
    }

    @Test
    void customerPreviewRequiresOrderedChecksAndAllTaskOutcomes() throws Exception {
        Client customer = new Client(), visitor = new Client();
        String account = createWorker(customer);
        createWorker(visitor);
        String workCase = "WC-preview-" + UUID.randomUUID();
        String reference = "DN-preview-" + UUID.randomUUID(), liveReference = "DN-live-" + UUID.randomUUID();
        database.update("INSERT INTO customer_workspaces(work_case_id,account_id,job_order_id,planner_result,updated_at) VALUES (?,?,?,?,?)",
                workCase, account, "JOB-preview", json.writeValueAsString(json.createObjectNode()
                        .put("workCaseId", workCase).put("jobOrderId", "JOB-preview")), java.time.Instant.now().toString());
        var snapshot = json.createObjectNode().put("executionStatus", "assignment_pending");
        snapshot.putObject("proposedTeam").put("sample", true);
        var tasks = snapshot.putArray("tasks");
        tasks.addObject().put("sequence", 1).put("title", "Place the sofa");
        tasks.addObject().put("sequence", 2).put("title", "Deliver the TV");
        var live = snapshot.deepCopy();
        live.withObjectProperty("proposedTeam").put("sample", false);
        for (var order : Map.of(reference, snapshot, liveReference, live).entrySet()) {
            database.update("INSERT INTO customer_work_orders(public_reference,account_id,work_case_id) VALUES (?,?,?)",
                    order.getKey(), account, workCase);
            database.update("INSERT INTO customer_work_order_snapshots(public_reference,snapshot_json) VALUES (?,?)",
                    order.getKey(), json.writeValueAsString(order.getValue()));
        }
        String endpoint = "/api/operations";
        var complete = Map.of("action", "work_order_status", "status", "completed", "reference", reference);
        assertEquals(404, visitor.request("POST", endpoint,
                Map.of("action", "preview_execution", "reference", reference, "phase", "accept"), true).statusCode());
        assertEquals(403, customer.request("POST", endpoint,
                Map.of("action", "work_order_status", "status", "completed", "reference", liveReference), true).statusCode());
        assertEquals(409, customer.request("POST", endpoint, complete, true).statusCode());
        assertEquals(409, customer.request("POST", endpoint,
                Map.of("action", "preview_execution", "reference", reference, "phase", "dispatch"), true).statusCode());
        for (String phase : java.util.List.of("accept", "preflight", "dispatch", "arrive")) {
            var result = customer.request("POST", endpoint,
                    Map.of("action", "preview_execution", "reference", reference, "phase", phase), true);
            assertEquals(200, result.statusCode(), result.body());
        }
        var first = Map.of("action", "preview_execution", "reference", reference, "phase", "verify_task", "taskSequence", 1);
        var second = Map.of("action", "preview_execution", "reference", reference, "phase", "verify_task", "taskSequence", 2);
        assertEquals(409, customer.request("POST", endpoint, second, true).statusCode());
        assertEquals(200, customer.request("POST", endpoint, first, true).statusCode());
        assertEquals(200, customer.request("POST", endpoint, first, true).statusCode());
        assertEquals(409, customer.request("POST", endpoint, complete, true).statusCode());
        var orders = json.readTree(customer.request("GET", "/api/workspace/orders?workCaseId=" + workCase, null, false).body());
        for (var order : orders) {
            if (reference.equals(order.path("reference").asText())) {
                assertEquals("sample_verified", order.path("taskProgress").path(0).path("status").asText());
                assertEquals("pending", order.path("taskProgress").path(1).path("status").asText());
            }
        }
        assertEquals(200, customer.request("POST", endpoint, second, true).statusCode());
        assertEquals(200, customer.request("POST", endpoint, complete, true).statusCode());
        assertEquals(200, customer.request("POST", endpoint, complete, true).statusCode());
    }

    @Test
    void staffManageOrdersAndEquipmentWithoutChangingCanonicalWorkflow() throws Exception {
        Client customer = new Client();
        customer.refreshCsrf();
        assertEquals(200, customer.request("POST", "/api/auth/register", Map.of("name", "Admin QA customer",
                "email", UUID.randomUUID() + "@example.test", "password", UUID.randomUUID().toString()), true).statusCode());
        customer.refreshCsrf();
        var planning = customer.request("POST", "/api/plan", Map.of("request", "Move a sofa and assemble a desk.",
                "correlationId", UUID.randomUUID(), "operationId", UUID.randomUUID()), true);
        assertEquals(200, planning.statusCode(), planning.body());
        String workCaseId = json.readTree(planning.body()).path("workCaseId").asText();
        String reference = "DN-" + UUID.randomUUID().toString().substring(0, 8);
        var saved = customer.request("POST", "/api/operations", Map.of("action", "create_work_order", "payload", Map.of(
                "public_reference", reference, "work_case_id", workCaseId, "schedule_text", "Friday at 10:00 AM",
                "work_plan", Map.of("proposed_team", Map.of("sample", true,
                        "members", java.util.List.of(Map.of("name", "Sample helper", "role", "Assembly")))),
                "equipment_plan", Map.of("items", java.util.List.of(Map.of("name", "Drill", "source", "Customer",
                        "availability", "Confirmed by customer", "quantity", 1, "cost", 0, "customerSupplied", true))),
                "route_plan", Map.of("stops", java.util.List.of(Map.of("location", "100 Example Avenue",
                        "actions", java.util.List.of("Assemble the desk"), "access", Map.of("elevator", true)))),
                "pricing", Map.of("currency", "CAD", "total", 105, "breakdown", java.util.List.of("Labour $105")),
                "estimated_duration_min", 90)), true);
        assertEquals(200, saved.statusCode(), saved.body());

        Client operator = new Client();
        operator.refreshCsrf();
        assertEquals(200, operator.request("POST", "/api/admin/login", Map.of("email", ADMIN_EMAIL,
                "password", ADMIN_PASSWORD), true).statusCode());
        operator.refreshCsrf();
        String orderPath = "/api/admin/orders/" + workCaseId;
        var list = json.readTree(operator.request("GET", "/api/admin/orders?q=" + reference, null, false).body());
        assertEquals(1, list.size());
        assertEquals(reference, list.path(0).path("reference").asText());
        var order = json.readTree(operator.request("GET", orderPath, null, false).body());
        assertEquals("Sample helper", order.path("team").path(0).path("name").asText());
        assertEquals("Customer", order.path("equipment").path(0).path("source").asText());
        assertTrue(order.path("equipment").path(0).path("customerSupplied").asBoolean());
        assertEquals(1, order.path("equipment").path(0).path("quantity").asInt());
        assertEquals(90, order.path("estimatedMinutes").asInt());
        assertTrue(order.path("stops").path(0).path("elevator").asBoolean());
        assertEquals("100 Example Avenue", order.path("stops").path(0).path("location").asText());
        assertEquals(105, order.path("charges").path("total").asInt());
        assertEquals("Friday at 10:00 AM", order.path("schedule").asText());
        var notes = Map.of("queueStatus", "needs_attention", "note", "Confirm access with the customer.");
        assertEquals(403, customer.request("POST", orderPath, notes, true).statusCode());
        assertEquals(403, operator.request("POST", orderPath, notes, false).statusCode());
        assertEquals(200, operator.request("POST", orderPath, notes, true).statusCode());
        order = json.readTree(operator.request("GET", orderPath, null, false).body());
        assertEquals("needs_attention", order.path("queueStatus").asText());
        assertEquals("FULFILLING", order.path("state").asText());
        assertEquals("Confirm access with the customer.", order.path("notes").path(0).path("text").asText());
        assertEquals("FULFILLING", json.readTree(customer.request("GET", "/api/workspace/latest", null, false).body())
                .path("state").asText());

        String inventoryPath = "/api/admin/equipment";
        var equipment = json.createObjectNode().put("name", "Portable ramp").put("category", "Handling")
                .put("source", "rental").put("partner", "Equipment partner").put("quantity", 4).put("dailyRateCents", 1250);
        var created = operator.request("POST", inventoryPath, equipment, true);
        assertEquals(201, created.statusCode(), created.body());
        var item = json.readTree(created.body());
        String itemPath = inventoryPath + "/" + item.path("id").asText();
        assertTrue(item.path("active").asBoolean());
        equipment.put("quantity", -1);
        assertEquals(400, operator.request("POST", itemPath, equipment, true).statusCode());
        equipment.put("quantity", 3).put("active", false);
        assertEquals(200, operator.request("POST", itemPath, equipment, true).statusCode());
        var inventory = json.readTree(operator.request("GET", inventoryPath, null, false).body());
        assertEquals(1, inventory.size());
        assertEquals(3, inventory.path(0).path("quantity").asInt());
        assertFalse(inventory.path(0).path("active").asBoolean());
        String activity = operator.request("GET", "/api/admin/activity", null, false).body();
        assertTrue(activity.contains("Equipment archived"));
        assertTrue(activity.contains("Staff note added"));
        assertFalse(activity.contains(notes.get("note")), "The audit trail records the action without copying the note.");
    }

    @Test
    void adminCanReviewCredentialsAndPauseOnlyNewOffers() throws Exception {
        Client worker = new Client();
        String accountId = createWorker(worker);
        var profile = json.createObjectNode().put("role", "helper").put("timeZone", "America/Toronto");
        var availability = profile.putArray("availability");
        Arrays.stream(java.time.DayOfWeek.values()).forEach(day -> availability.addObject()
                .put("day", day.name()).put("start", "08:00").put("end", "17:00"));
        var setup = profile.putObject("setup").put("radiusKm", 20).put("driverLicensed", false).put("about", "Example setup");
        setup.putObject("address").put("street", "200 Example Avenue").put("city", "Toronto").put("region", "Ontario")
                .put("postalCode", "M5V 1A1").put("country", "Canada");
        setup.putArray("workTypes").addObject().put("label", "Furniture assembly").put("level", "independent");
        setup.putArray("kit");
        setup.putArray("blockedDates");
        var update = Map.of("accountId", accountId, "profile", profile);
        String executor = "/api/executor";
        assertEquals(200, worker.request("POST", executor + "/profile/draft", update, true).statusCode());
        String sample = "%PDF-1.4\nPreview credential test fixture\n%%EOF";
        String bytes = Base64.getEncoder().encodeToString(sample.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertEquals(200, worker.request("POST", executor + "/assets", Map.of("accountId", accountId,
                "kind", "identity", "data", bytes), true).statusCode());

        Client admin = new Client();
        admin.refreshCsrf();
        var signedIn = admin.request("POST", "/api/admin/login", Map.of("email", ADMIN_EMAIL, "password", ADMIN_PASSWORD), true);
        assertEquals(200, signedIn.statusCode(), signedIn.body());
        admin.refreshCsrf();
        String providers = "/api/admin/providers";
        String detail = providers + "/" + accountId;
        var draft = admin.request("GET", detail, null, false);
        assertEquals(200, draft.statusCode(), draft.body());
        assertEquals("draft", json.readTree(draft.body()).path("summary").path("verificationStatus").asText());
        assertEquals(403, worker.request("GET", detail, null, false).statusCode());
        assertEquals(200, worker.request("POST", executor + "/profile", update, true).statusCode());

        var listed = admin.request("GET", providers + "?q=Furniture%20assembly&role=helper&status=pending", null, false);
        assertEquals(200, listed.statusCode(), listed.body());
        assertEquals(accountId, json.readTree(listed.body()).path("items").path(0).path("accountId").asText());
        var applicant = json.readTree(admin.request("GET", detail, null, false).body());
        assertFalse(applicant.path("summary").path("matchingReady").asBoolean());
        var credential = detail + "/documents/identity";
        var downloaded = admin.request("GET", credential, null, false);
        assertEquals(200, downloaded.statusCode(), downloaded.body());
        assertEquals(sample, downloaded.body());
        assertTrue(downloaded.headers().firstValue("cache-control").orElse("").contains("no-store"));
        var decision = Map.of("revision", applicant.path("documents").path(0).path("revision").asText(),
                "status", "VERIFIED", "note", "");
        var approved = admin.request("POST", credential, decision, true);
        assertEquals(200, approved.statusCode(), approved.body());
        assertTrue(json.readTree(approved.body()).path("summary").path("matchingReady").asBoolean());
        assertEquals(409, admin.request("POST", credential, decision, true).statusCode());

        var offer = worker.request("POST", executor + "/jobs/sample", Map.of("accountId", accountId), true);
        assertEquals(200, offer.statusCode(), offer.body());
        String job = executor + "/jobs/" + json.readTree(offer.body()).path("id").asText();
        var accept = Map.of("accountId", accountId, "action", "accept", "bringConfirmed", true);
        var pause = Map.of("suspended", true, "reason", "Pending follow-up with the worker.");
        String matching = detail + "/matching";
        var paused = admin.request("POST", matching, pause, true);
        assertEquals(200, paused.statusCode(), paused.body());
        assertFalse(json.readTree(paused.body()).path("summary").path("matchingReady").asBoolean());
        assertEquals(409, worker.request("POST", executor + "/jobs/sample", Map.of("accountId", accountId), true).statusCode());
        assertEquals(409, worker.request("POST", job, accept, true).statusCode());
        assertEquals(200, admin.request("POST", matching, Map.of("suspended", false), true).statusCode());
        var accepted = worker.request("POST", job, accept, true);
        assertEquals(200, accepted.statusCode(), accepted.body());
        assertEquals(200, admin.request("POST", matching, pause, true).statusCode());
        var advanced = worker.request("POST", job, Map.of("accountId", accountId, "action", "advance", "step", 0), true);
        assertEquals(200, advanced.statusCode(), advanced.body());
        assertEquals("IN_PROGRESS", json.readTree(advanced.body()).path("job").path("status").asText());
    }

    @Test
    void rateCatalogSeparatesPublishedPricesAndWagesAndRequiresAnAdministrator() throws Exception {
        String path = "/api/admin/rates";
        Client customer = new Client(), admin = new Client();
        assertEquals(401, admin.request("GET", path, null, false).statusCode());
        createWorker(customer);
        assertEquals(403, customer.request("GET", path, null, false).statusCode());

        admin.refreshCsrf();
        assertEquals(200, admin.request("POST", "/api/admin/login",
                Map.of("email", ADMIN_EMAIL, "password", ADMIN_PASSWORD), true).statusCode());
        var response = admin.request("GET", path, null, false);
        assertEquals(200, response.statusCode(), response.body());
        assertEquals("no-store", response.headers().firstValue("Cache-Control").orElseThrow());

        var catalog = json.readTree(response.body());
        assertTrue(catalog.isArray());
        var categories = new java.util.HashSet<String>();
        boolean helperRateFound = false;
        for (var rate : catalog) {
            String kind = rate.path("kind").asText();
            categories.add(kind);
            assertEquals("CAD", rate.path("currency").asText());
            assertTrue(rate.path("highCents").asInt() >= rate.path("lowCents").asInt());
            if ("labor_default".equals(kind) && rate.path("lowCents").asInt() == 3500) {
                helperRateFound = true;
                assertEquals("hour", rate.path("unit").asText());
                assertEquals(3500, rate.path("highCents").asInt());
            }
            if (rate.hasNonNull("sourceUrl")) assertTrue(rate.path("sourceUrl").asText().startsWith("https://"));
        }
        assertEquals(java.util.Set.of("labor_default", "customer_benchmark", "worker_wage", "rental_benchmark"), categories);
        assertTrue(helperRateFound);
    }

    @Test
    void anAdministratorCanAddJobAndEquipmentRatesAndEditTheirPrices() throws Exception {
        String path = "/api/admin/rates";
        var job = rateInput("labor_default", "Home organization", "Test sorting visit", "visit", 4500)
                .put("operationId", UUID.randomUUID().toString());
        Client anonymous = new Client(), customer = new Client(), admin = new Client();
        anonymous.refreshCsrf();
        assertEquals(401, anonymous.request("POST", path, job, true).statusCode());
        createWorker(customer);
        assertEquals(403, customer.request("POST", path, job, true).statusCode());
        admin.refreshCsrf();
        assertEquals(200, admin.request("POST", "/api/admin/login",
                Map.of("email", ADMIN_EMAIL, "password", ADMIN_PASSWORD), true).statusCode());
        admin.refreshCsrf();
        assertEquals(403, admin.request("POST", path, job, false).statusCode());

        var response = admin.request("POST", path, job, true);
        assertEquals(201, response.statusCode(), response.body());
        var added = json.readTree(response.body());
        String jobId = added.path("id").asText();
        String version = added.path("version").asText();
        assertFalse(jobId.isBlank());
        assertFalse(version.isBlank());
        assertEquals("CAD", added.path("currency").asText());
        assertEquals("visit", added.path("unit").asText());
        assertEquals(4500, added.path("highCents").asInt());
        var retried = admin.request("POST", path, job, true);
        assertEquals(201, retried.statusCode(), retried.body());
        assertEquals(jobId, json.readTree(retried.body()).path("id").asText());
        assertEquals(409, admin.request("POST", path, job.deepCopy().put("lowCents", 4900), true).statusCode());

        var equipment = rateInput("rental_benchmark", "Moving equipment", "Test furniture dolly", "week", 3000)
                .put("highCents", 4800).put("sourceName", "Test supplier")
                .put("sourceUrl", "https://example.test/rental-prices");
        assertEquals(400, admin.request("POST", path,
                equipment.deepCopy().put("sourceUrl", "http://example.test/rental-prices"), true).statusCode());
        var equipmentResponse = admin.request("POST", path, equipment, true);
        assertEquals(201, equipmentResponse.statusCode(), equipmentResponse.body());
        var addedEquipment = json.readTree(equipmentResponse.body());
        String equipmentId = addedEquipment.path("id").asText();
        assertEquals(4800, addedEquipment.path("highCents").asInt());
        var revisedEquipment = equipment.deepCopy().put("version", addedEquipment.path("version").asText())
                .put("unit", "day").put("lowCents", 1400);
        revisedEquipment.remove("highCents");
        var savedEquipment = admin.request("POST", path + "/" + equipmentId, revisedEquipment, true);
        assertEquals(200, savedEquipment.statusCode(), savedEquipment.body());

        String jobPath = path + "/" + jobId;
        var update = rateInput("labor_default", "Home organization", "Test sorting visit", "hour", 3800)
                .put("version", version).put("minimumMinutes", 60);
        assertEquals(403, customer.request("POST", jobPath, update, true).statusCode());
        assertEquals(403, admin.request("POST", jobPath, update, false).statusCode());
        assertEquals(400, admin.request("POST", jobPath, update.deepCopy().put("highCents", 3700), true).statusCode());
        assertEquals(400, admin.request("POST", jobPath, update.deepCopy().put("lowCents", 3800.25), true).statusCode());
        var editedResponse = admin.request("POST", jobPath, update, true);
        assertEquals(200, editedResponse.statusCode(), editedResponse.body());
        var edited = json.readTree(editedResponse.body());
        assertNotEquals(version, edited.path("version").asText());
        assertEquals(409, admin.request("POST", jobPath, update.deepCopy().put("lowCents", 4200), true).statusCode());

        var current = admin.request("GET", path, null, false);
        assertEquals(200, current.statusCode(), current.body());
        var rates = new java.util.HashMap<String, JsonNode>();
        for (var rate : json.readTree(current.body())) rates.put(rate.path("id").asText(), rate);
        assertEquals(edited, rates.get(jobId));
        assertEquals(3800, rates.get(jobId).path("lowCents").asInt());
        assertEquals(60, rates.get(jobId).path("minimumMinutes").asInt());
        assertEquals("day", rates.get(equipmentId).path("unit").asText());
        assertEquals(1400, rates.get(equipmentId).path("highCents").asInt());
        assertEquals(2, database.queryForObject("SELECT COUNT(*) FROM admin_activity WHERE target_label=?",
                Integer.class, "Test sorting visit"));
    }

    private ObjectNode rateInput(String kind, String category, String label, String unit, int lowCents) {
        return json.createObjectNode().put("kind", kind).put("category", category).put("label", label)
                .put("region", "Montréal").put("unit", unit).put("lowCents", lowCents).put("observedOn", "2026-12-09");
    }

    @Test
    void rentalDispatchRanksAvailableSitesByRoadOrDetourAndKeepsUnroutedStock() throws Exception {
        Client visitor = new Client(), staff = new Client();
        createWorker(visitor);
        staff.refreshCsrf();
        assertEquals(200, staff.request("POST", "/api/admin/login",
                Map.of("email", ADMIN_EMAIL, "password", ADMIN_PASSWORD), true).statusCode());
        staff.refreshCsrf();
        String base = "/api/admin/rentals";
        String name = "Dispatch test wet vacuum";
        String depot = makeDispatchListing(staff, name, "owned", "30 Dispatch Test Depot", 2700, true);
        String branch = makeDispatchListing(staff, name, "partner", "40 Dispatch Test Branch", 1800, true);
        String unknown = makeDispatchListing(staff, name, "partner", "60 Dispatch Test Unknown", 900, true);
        makeDispatchListing(staff, name, "partner", "50 Dispatch Test Job Site", 500, false);
        var pickup = java.time.Instant.now().plusSeconds(3600);
        var search = json.createObjectNode().put("name", name).put("quantity", 1).put("pickupAt", pickup.toString())
                .put("returnAt", pickup.plusSeconds(86400).toString()).put("startAddress", "10 Dispatch Test Avenue");
        String path = base + "/search-nearby";
        assertEquals(403, visitor.request("POST", path, search, true).statusCode());
        var response = staff.request("POST", path, search, true);
        assertEquals(200, response.statusCode(), response.body());
        var nearby = json.readTree(response.body());
        var matches = nearby.path("matches");
        assertEquals("partial", nearby.path("routingStatus").asText());
        assertEquals(2, nearby.path("comparedCount").asInt());
        assertEquals(3, matches.size());
        assertEquals(depot, matches.path(0).path("listing").path("id").asText());
        assertEquals(3, matches.path(0).path("driveDistanceKm").asInt());
        assertEquals(branch, matches.path(1).path("listing").path("id").asText());
        assertEquals(unknown, matches.path(2).path("listing").path("id").asText());
        assertTrue(matches.path(2).path("driveDistanceKm").isNull());

        search.put("destinationAddress", "50 Dispatch Test Job Site");
        var detours = json.readTree(staff.request("POST", path, search, true).body()).path("matches");
        assertEquals(branch, detours.path(0).path("listing").path("id").asText());
        assertEquals(3, detours.path(0).path("extraMinutes").asInt());
        assertEquals(1, detours.path(0).path("addedKm").asInt());
        assertEquals(6, detours.path(0).path("driveDistanceKm").asInt());
        assertEquals(depot, detours.path(1).path("listing").path("id").asText());

        search.put("startAddress", "Unroutable Test Avenue");
        var unavailable = json.readTree(staff.request("POST", path, search, true).body());
        assertEquals("unavailable", unavailable.path("routingStatus").asText());
        assertEquals(3, unavailable.path("matches").size());
        var empty = json.readTree(staff.request("POST", path, search.put("quantity", 2), true).body());
        assertEquals("no_matches", empty.path("routingStatus").asText());
        assertTrue(empty.path("matches").isEmpty());
    }

    private String makeDispatchListing(Client staff, String name, String type, String pickup, int rate, boolean enabled) throws Exception {
        String base = "/api/admin/rentals";
        var site = staff.request("POST", base + "/suppliers",
                Map.of("name", pickup, "type", type, "address", pickup, "active", enabled), true);
        assertEquals(201, site.statusCode(), site.body());
        var listing = staff.request("POST", base + "/listings", Map.of("name", name, "category", "Cleaning",
                "condition", "ready", "quantity", 1, "rateCents", rate, "rateUnit", "day",
                "supplierId", json.readTree(site.body()).path("id").asText(), "active", true), true);
        assertEquals(201, listing.statusCode(), listing.body());
        return json.readTree(listing.body()).path("id").asText();
    }

    @Test
    void signedInEquipmentOwnersCanListWithoutAWorkerProfileAndOnlyManageTheirOwnInventory() throws Exception {
        Client owner = new Client(), other = new Client();
        String base = "/api/rentals/owner";
        assertEquals(401, owner.request("GET", base, null, false).statusCode());
        String ownerId = createWorker(owner);
        String otherId = createWorker(other);
        assertEquals(0, database.queryForObject("SELECT COUNT(*) FROM executor_profiles WHERE account_id=?", Integer.class, ownerId));

        var draft = json.createObjectNode().put("name", "Owner test orbital sander").put("category", "Power tools")
                .put("condition", "ready").put("quantity", 2).put("rateUnit", "day").put("rateCents", 2200)
                .put("pickupAddress", "112 Owner Test Avenue, Montréal, QC").put("area", "Montréal")
                .put("pickupContact", "Use the side entrance").put("ownerAccountId", otherId).put("active", true);
        var available = java.time.Instant.now().plusSeconds(3600);
        draft.put("availableFrom", available.toString()).put("availableUntil", available.plusSeconds(604800).toString());
        draft.putArray("blackouts").addObject().put("start", available.plusSeconds(172800).toString())
                .put("end", available.plusSeconds(259200).toString());
        assertEquals(403, owner.request("POST", base + "/listings", draft, false).statusCode());
        var created = owner.request("POST", base + "/listings", draft, true);
        assertEquals(201, created.statusCode(), created.body());
        var listing = json.readTree(created.body());
        assertEquals(ownerId, listing.path("ownerAccountId").asText());
        assertEquals("112 Owner Test Avenue, Montréal, QC", listing.path("pickupAddress").asText());
        assertEquals("Use the side entrance", listing.path("pickupContact").asText());
        assertEquals(1, listing.path("blackouts").size());
        assertEquals(2200, listing.path("rateCents").asInt());
        String path = base + "/listings/" + listing.path("id").asText();
        assertEquals(404, other.request("POST", path, draft, true).statusCode());
        assertTrue(json.readTree(other.request("GET", base, null, false).body()).path("listings").isEmpty());

        var updated = owner.request("POST", path, draft.put("active", false).put("rateCents", 2500), true);
        assertEquals(200, updated.statusCode(), updated.body());
        var saved = json.readTree(owner.request("GET", base, null, false).body()).path("listings").path(0);
        assertFalse(saved.path("active").asBoolean());
        assertEquals(2500, saved.path("rateCents").asInt());
        assertEquals(403, owner.request("GET", "/api/admin/rentals", null, false).statusCode());
    }

    @Test
    void rentalsReserveStockAndShareHandoffOnlyWithConfirmedCollectors() throws Exception {
        Client owner = new Client(), collector = new Client(), visitor = new Client(), operator = new Client();
        String ownerId = createWorker(owner), collectorId = createWorker(collector);
        createWorker(visitor);
        for (String account : java.util.List.of(ownerId, collectorId)) {
            database.update("INSERT INTO executor_profiles(account_id,profile_json) VALUES (?,?)",
                    account, "{\"role\":\"helper\"}");
        }
        String caseId = "WC-rental-" + UUID.randomUUID(), reference = "DN-rental-" + UUID.randomUUID();
        database.update("INSERT INTO customer_workspaces(work_case_id,account_id,job_order_id,planner_result,updated_at) VALUES (?,?,?,?,?)",
                caseId, ownerId, "JOB-test", "{}", java.time.Instant.now().toString());
        database.update("INSERT INTO customer_work_orders(public_reference,account_id,work_case_id) VALUES (?,?,?)", reference, ownerId, caseId);

        String title = "Rental test panel cart";
        var listing = json.createObjectNode().put("name", title).put("category", "Handling").put("specs", "Loaded panel transport")
                .put("condition", "ready").put("quantity", 1).put("rateCents", 1500).put("rateUnit", "hour")
                .put("depositCents", 5000).put("pickupAddress", "200 Preview Equipment Road")
                .put("pickupContact", "Preview desk").put("area", "Montréal").put("active", true);
        var created = owner.request("POST", "/api/executor/rentals/listings", listing, true);
        assertEquals(201, created.statusCode(), created.body());
        String listingId = json.readTree(created.body()).path("id").asText();
        assertEquals(404, collector.request("POST", "/api/executor/rentals/listings/" + listingId, listing, true).statusCode());
        assertEquals(403, owner.request("GET", "/api/admin/rentals", null, false).statusCode());

        operator.refreshCsrf();
        assertEquals(200, operator.request("POST", "/api/admin/login", Map.of("email", ADMIN_EMAIL, "password", ADMIN_PASSWORD), true).statusCode());
        operator.refreshCsrf();
        String base = "/api/admin/rentals";
        var route = operator.request("POST", base + "/route-preview", Map.of("startAddress", "101 Rental Test Avenue",
                "destinationAddress", "205 Rental Test Road", "listingIds", java.util.List.of(listingId)), true);
        assertEquals(200, route.statusCode(), route.body());
        assertEquals(7, json.readTree(route.body()).path(0).path("extraMinutes").asInt());

        var start = java.time.Instant.now().plusSeconds(3_600);
        var end = start.plusSeconds(5_400);
        var search = Map.of("name", title, "quantity", 1, "pickupAt", start.toString(), "returnAt", end.toString());
        var result = operator.request("POST", base + "/search", search, true);
        assertEquals(200, result.statusCode(), result.body());
        assertEquals(3000, json.readTree(result.body()).path(0).path("rateTotalCents").asInt());
        var hold = Map.of("compatibilityVerified", true, "equipmentItemId", "cart", "workCaseId", caseId, "listingId", listingId, "quantity", 1,
                "pickupAt", start.toString(), "returnAt", end.toString(), "collectorAccountId", collectorId);
        assertEquals(409, operator.request("POST", base + "/bookings", hold, true).statusCode());
        String customerOrders = "/api/workspace/orders?workCaseId=" + caseId;
        var savedPlan = json.createObjectNode().put("executionStatus", "assignment_pending").put("schedule", "Thursday morning");
        savedPlan.putObject("pricing").put("currency", "CAD").put("total", 146.75);
        savedPlan.putObject("proposedTeam").put("name", "Selected sample team").put("sample", true);
        savedPlan.putArray("tasks").addObject().put("title", "Move two panels");
        var equipment = savedPlan.putArray("equipment");
        equipment.addObject().put("id","cart").put("name",title).put("source","Rental")
                .put("quantity",1).put("approved",true).put("cost",25);
        equipment.insertObject(0).put("name", "Protective blankets").put("quantity", 2)
                .put("source", "Customer").put("customerSupplied", true);
        database.update("INSERT INTO customer_work_order_snapshots(public_reference,snapshot_json) VALUES (?,?)",
                reference, json.writeValueAsString(savedPlan));
        var response = operator.request("POST", base + "/bookings", hold, true);
        assertEquals(201, response.statusCode(), response.body());
        var booked = json.readTree(response.body());
        String bookingId = booked.path("id").asText(), path = base + "/bookings/" + bookingId;
        var customerPlan = json.readTree(owner.request("GET", customerOrders, null, false).body()).path(0);
        assertEquals(reference, customerPlan.path("reference").asText());
        assertEquals("Move two panels", customerPlan.path("tasks").path(0).asText());
        assertEquals(146.75, customerPlan.path("estimatedTotal").asDouble());
        assertTrue(customerPlan.path("equipment").path(0).path("customerSupplied").asBoolean());
        assertTrue(customerPlan.path("rentals").isEmpty(), "Internal holds stay on the staff side.");
        assertTrue(json.readTree(collector.request("GET", customerOrders, null, false).body()).isEmpty());
        assertEquals(5000, booked.path("depositTotalCents").asInt());
        assertEquals(bookingId, json.readTree(operator.request("POST", base + "/bookings", hold, true).body()).path("id").asText());
        String providerEquipment = "/api/admin/providers/" + ownerId + "/equipment";
        String providerListing = providerEquipment + "/" + listingId;
        var stock = Map.of("quantity", 0, "condition", "ready", "active", false);
        assertEquals(409, operator.request("POST", providerListing, stock, true).statusCode());
        assertEquals(404, operator.request("POST", "/api/admin/providers/" + collectorId + "/equipment/" + listingId,
                Map.of("quantity", 2, "condition", "ready", "active", true), true).statusCode());
        assertEquals(403, collector.request("GET", providerEquipment, null, false).statusCode());
        var overlapping = Map.of("compatibilityVerified", true, "equipmentItemId", "cart", "workCaseId", caseId, "listingId", listingId, "quantity", 1,
                "pickupAt", start.toString(), "returnAt", end.toString(), "collector", "Different collector");
        assertEquals(409, operator.request("POST", base + "/bookings", overlapping, true).statusCode());
        assertTrue(json.readTree(operator.request("POST", base + "/search", search, true).body()).isEmpty());

        var held = json.readTree(collector.request("GET", "/api/executor/rentals", null, false).body());
        assertEquals("held", held.path("bookings").path(0).path("status").asText());
        assertTrue(held.path("bookings").path(0).path("pickupAddress").isNull());
        assertTrue(held.path("bookings").path(0).path("sourceName").isNull());
        assertTrue(held.path("bookings").path(0).path("sourceType").isNull());
        assertTrue(json.readTree(visitor.request("GET", "/api/executor/rentals", null, false).body()).path("bookings").isEmpty());
        String proposals = "/api/workspace/orders/" + reference + "/rental-proposals";
        var offer = owner.request("GET", proposals, null, false);
        assertEquals(200, offer.statusCode(), offer.body());
        assertEquals(3000, json.readTree(offer.body()).path(0).path("rateTotalCents").asInt());
        assertFalse(offer.body().contains("Preview Equipment Road"));
        assertEquals(404, collector.request("GET", proposals, null, false).statusCode());
        assertEquals(409, operator.request("POST", path, Map.of("action", "confirm"), true).statusCode());
        String accept = proposals + "/" + bookingId + "/approve";
        assertEquals(404, collector.request("POST", accept, Map.of(), true).statusCode());
        assertEquals(200, owner.request("POST", accept, Map.of(), true).statusCode());
        database.update("UPDATE rental_listings SET deposit_cents=6000 WHERE id=?", listingId);
        assertEquals(409, operator.request("POST", path, Map.of("action", "confirm"), true).statusCode());
        assertEquals(409, owner.request("POST", accept, Map.of(), true).statusCode());
        database.update("UPDATE rental_listings SET deposit_cents=5000 WHERE id=?", listingId);
        savedPlan.put("requirementContractRef", "updated-order");
        database.update("UPDATE customer_work_order_snapshots SET snapshot_json=? WHERE public_reference=?",
                json.writeValueAsString(savedPlan), reference);
        assertEquals(409, operator.request("POST", path, Map.of("action", "confirm"), true).statusCode());
        savedPlan.remove("requirementContractRef");
        database.update("UPDATE customer_work_order_snapshots SET snapshot_json=? WHERE public_reference=?",
                json.writeValueAsString(savedPlan), reference);
        assertEquals(200, operator.request("POST", path,
                Map.of("action", "confirm", "note", "Private handoff instructions"), true).statusCode());
        String customerResponse = owner.request("GET", customerOrders, null, false).body();
        var customerRental = json.readTree(customerResponse).path(0).path("rentals").path(0);
        assertEquals("confirmed", customerRental.path("status").asText());
        assertEquals(title, customerRental.path("name").asText());
        assertFalse(customerResponse.contains("200 Preview Equipment Road"));
        assertFalse(customerResponse.contains("Preview desk"));
        assertFalse(customerResponse.contains("Private handoff instructions"));
        var confirmed = json.readTree(collector.request("GET", "/api/executor/rentals", null, false).body()).path("bookings").path(0);
        assertEquals("200 Preview Equipment Road", confirmed.path("pickupAddress").asText());
        assertEquals("Preview desk", confirmed.path("pickupContact").asText());
        assertEquals("individual", confirmed.path("sourceType").asText());
        assertEquals(json.readTree(created.body()).path("ownerName").asText(), confirmed.path("sourceName").asText());
        assertTrue(collector.request("GET", "/api/executor/workspace", null, false).body().contains("Equipment pickup confirmed"));
        assertEquals(400, operator.request("POST", path, Map.of("action", "pick_up"), true).statusCode());
        assertEquals(200, operator.request("POST", path, Map.of("action", "pick_up", "condition", "Wheels checked"), true).statusCode());
        assertEquals(200, operator.request("POST", path, Map.of("action", "return", "condition", "Brake damaged", "inspectionRequired", true), true).statusCode());
        var customerReturn = json.readTree(owner.request("GET", customerOrders, null, false).body()).path(0).path("rentals").path(0);
        assertEquals("returned", customerReturn.path("status").asText());
        assertFalse(customerReturn.path("returnedAt").asText("").isBlank());
        var recorded = json.readTree(operator.request("GET", base + "/bookings?workCaseId=" + caseId, null, false).body()).path(0);
        assertEquals("returned", recorded.path("status").asText());
        assertEquals("Brake damaged", recorded.path("returnCondition").asText());
        var history = json.readTree(collector.request("GET", "/api/executor/rentals", null, false).body()).path("bookings").path(0);
        assertEquals("individual", history.path("sourceType").asText());
        assertTrue(history.path("pickupAddress").isNull());
        assertEquals("inspection_due", json.readTree(owner.request("GET", "/api/executor/rentals", null, false).body())
                .path("listings").path(0).path("condition").asText());
        assertTrue(json.readTree(operator.request("POST", base + "/search", search, true).body()).isEmpty());
        var updated = operator.request("POST", providerListing, Map.of("quantity", 2, "condition", "ready", "active", false), true);
        assertEquals(200, updated.statusCode(), updated.body());
        var saved = json.readTree(operator.request("GET", providerEquipment, null, false).body()).path(0);
        assertEquals(2, saved.path("quantity").asInt());
        assertFalse(saved.path("active").asBoolean());
        assertEquals("ready", saved.path("condition").asText());
        assertEquals("200 Preview Equipment Road", saved.path("pickupAddress").asText());
        assertEquals(1500, saved.path("rateCents").asInt());
        assertTrue(json.readTree(operator.request("POST", base + "/search", search, true).body()).isEmpty());
        assertEquals(200, operator.request("POST", providerListing, Map.of("quantity", 2, "condition", "ready", "active", true), true).statusCode());
        assertEquals(2, json.readTree(operator.request("POST", base + "/search", search, true).body()).path(0).path("availableQuantity").asInt());
        listing.put("name", "Spare panel cart");
        assertEquals(400, operator.request("POST", providerEquipment, listing, true).statusCode());
        var draft = operator.request("POST", providerEquipment, listing.put("active", false), true);
        assertEquals(201, draft.statusCode(), draft.body());
        assertFalse(json.readTree(draft.body()).path("active").asBoolean());
    }

    @Test
    void providerProximityRequiresStaffAndRespectsCoverageAndCalendar() throws Exception {
        var zone = java.time.ZoneId.of("America/Toronto");
        var start = java.time.LocalDate.now(zone).plusDays(2).atTime(10, 0).atZone(zone);
        var end = start.plusHours(2);
        String nearby = seedProximityProvider(10, start, false);
        String farther = seedProximityProvider(20, start, false);
        String outside = seedProximityProvider(30, start, false);
        String jobAddress = "15 Job Test Street, Montréal, QC, H2X 1X1";
        var query = Map.of("jobAddress", jobAddress, "accountIds", java.util.List.of(outside, farther, nearby),
                "startAt", start.toInstant().toString(), "endAt", end.toInstant().toString());
        String path = "/api/admin/providers/compare-proximity";

        Client customer = new Client();
        createWorker(customer);
        assertEquals(403, customer.request("POST", path, query, true).statusCode());

        Client admin = new Client();
        admin.refreshCsrf();
        assertEquals(200, admin.request("POST", "/api/admin/login", Map.of("email", ADMIN_EMAIL,
                "password", ADMIN_PASSWORD), true).statusCode());
        admin.refreshCsrf();
        var comparison = admin.request("POST", path, query, true);
        assertEquals(200, comparison.statusCode(), comparison.body());
        var ranked = json.readTree(comparison.body());
        assertEquals(nearby, ranked.path(0).path("accountId").asText());
        assertEquals("eligible", ranked.path(0).path("status").asText());
        assertEquals(10, ranked.path(0).path("distanceKm").asInt());
        assertEquals(15, ranked.path(0).path("driveMinutes").asInt());
        assertEquals(farther, ranked.path(1).path("accountId").asText());
        assertEquals("outside_radius", ranked.path(2).path("status").asText());
        assertFalse(comparison.body().contains("Proximity Test Avenue"), "The API does not echo the private origin.");

        database.update("""
                INSERT INTO executor_jobs (id,account_id,start_at,end_at,status,progress,equipment_hold,plan_json)
                VALUES (?,?,?,?, 'UPCOMING',0,0,'{}')
                """, UUID.randomUUID().toString(), nearby, start.toInstant().toEpochMilli(), end.toInstant().toEpochMilli());
        database.update("INSERT INTO admin_provider_controls (account_id,suspended,note,updated_at) VALUES (?,1,'',0)", outside);
        var unavailable = admin.request("POST", path, query, true);
        assertEquals(200, unavailable.statusCode(), unavailable.body());
        var remaining = json.readTree(unavailable.body());
        assertEquals(farther, remaining.path(0).path("accountId").asText());
        var statuses = new java.util.HashMap<String, String>();
        for (var result : remaining) statuses.put(result.path("accountId").asText(), result.path("status").asText());
        assertEquals("unavailable", statuses.get(nearby));
        assertEquals("not_eligible", statuses.get(outside));

        var failedRoute = admin.request("POST", path, Map.of("jobAddress", "1 Route Not Configured Avenue",
                "accountIds", java.util.List.of(farther)), true);
        assertEquals(200, failedRoute.statusCode(), failedRoute.body());
        var unknownDistance = json.readTree(failedRoute.body()).path(0);
        assertEquals("route_unavailable", unknownDistance.path("status").asText());
        assertTrue(unknownDistance.path("distanceKm").isNull());
    }

    @Test
    void jobPhotosArePrivateNormalizedLimitedAndSafeToRetry() throws Exception {
        Client owner = new Client(), other = new Client(), anonymous = new Client();
        String ownerId = createWorker(owner), otherId = createWorker(other);
        String caseId = "WC-photos-" + UUID.randomUUID(), otherCase = "WC-photos-" + UUID.randomUUID();
        for (var entry : Map.of(caseId, ownerId, otherCase, otherId).entrySet()) {
            database.update("INSERT INTO customer_workspaces(work_case_id,account_id,job_order_id,planner_result,updated_at) VALUES (?,?,?,?,?)",
                    entry.getKey(), entry.getValue(), "JOB-photo", "{}", java.time.Instant.now().toString());
        }

        String base = "/api/customer/workspace/photos", query = "?caseId=" + caseId, path = base + query;
        var image = new BufferedImage(40, 20, BufferedImage.TYPE_INT_ARGB);
        var output = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(image, "png", output));
        String dataUrl = "data:image/png;base64," + Base64.getEncoder().encodeToString(output.toByteArray());
        var upload = Map.of("dataUrl", dataUrl, "fileName", "stairway.png", "taskId", "task-1", "questionId", "access");

        assertEquals(401, anonymous.request("GET", path, null, false).statusCode());
        assertEquals(404, other.request("GET", path, null, false).statusCode());
        assertEquals(404, other.request("POST", path, upload, true).statusCode());
        assertEquals(403, owner.request("POST", path, upload, false).statusCode());
        assertEquals(400, owner.request("POST", path, Map.of("dataUrl", dataUrl.replace("image/png", "image/jpeg"),
                "fileName", "forged.jpg"), true).statusCode());

        var submitted = owner.request("POST", path, upload, true);
        assertEquals(201, submitted.statusCode(), submitted.body());
        var photo = json.readTree(submitted.body());
        String id = photo.path("id").asText(), file = base + "/" + id + query;
        assertEquals("stairway.png", photo.path("fileName").asText());
        assertEquals("image/jpeg", photo.path("contentType").asText());
        assertEquals("task-1", photo.path("taskId").asText());
        assertEquals("access", photo.path("questionId").asText());
        assertEquals(40, photo.path("width").asInt());
        assertEquals(20, photo.path("height").asInt());
        assertEquals(photo, json.readTree(owner.request("POST", path, upload, true).body()));

        var readable = owner.image(file);
        assertEquals(200, readable.statusCode());
        assertEquals("image/jpeg", readable.headers().firstValue("Content-Type").orElseThrow());
        assertTrue(readable.headers().firstValue("Cache-Control").orElseThrow().contains("no-store"));
        assertNotNull(ImageIO.read(new ByteArrayInputStream(readable.body())));
        assertEquals(photo.path("sizeBytes").asInt(), readable.body().length);
        byte[] encrypted = database.queryForObject("SELECT encrypted_content FROM customer_job_photos WHERE id=?", byte[].class, id);
        assertFalse(Arrays.equals(readable.body(), encrypted));
        assertEquals(404, other.request("GET", file, null, false).statusCode());
        assertEquals(404, other.request("GET", base + "/" + id + "?caseId=" + otherCase, null, false).statusCode());
        assertEquals(404, other.request("DELETE", file, null, true).statusCode());

        for (String task : java.util.List.of("task-2", "task-3")) {
            assertEquals(201, owner.request("POST", path, Map.of("dataUrl", dataUrl, "fileName", "photo.png", "taskId", task), true).statusCode());
        }
        var limit = owner.request("POST", path, Map.of("dataUrl", dataUrl, "fileName", "fourth.png"), true);
        assertEquals(409, limit.statusCode(), limit.body());
        assertEquals(3, json.readTree(owner.request("GET", path, null, false).body()).path("photos").size());
        assertEquals(201, owner.request("POST", path, upload, true).statusCode());
        assertEquals(204, owner.request("DELETE", file, null, true).statusCode());
        assertEquals(404, owner.request("GET", file, null, false).statusCode());
        assertEquals(2, json.readTree(owner.request("GET", path, null, false).body()).path("photos").size());

        var large = owner.request("POST", path, Map.of("dataUrl", "data:image/png;base64," + "A".repeat(3 * 1024 * 1024),
                "fileName", "large.png"), true);
        assertEquals(413, large.statusCode(), large.body());
    }

    private String seedProximityProvider(int distance, java.time.ZonedDateTime jobStart, boolean blocked) {
        String account = UUID.randomUUID().toString();
        database.update("INSERT INTO customer_accounts (id,email,display_name,password_hash) VALUES (?,?,?,?)",
                account, account + "@example.test", "Proximity QA " + distance, "test-only");
        var profile = json.createObjectNode().put("role", "helper").put("serviceArea", "Test service area").put("timeZone", "America/Toronto");
        profile.putArray("availability").addObject().put("day", jobStart.getDayOfWeek().name()).put("start", "08:00").put("end", "17:00");
        var setup = profile.putObject("setup").put("radiusKm", 25).put("driverLicensed", false);
        setup.putObject("address").put("street", distance + " Proximity Test Avenue").put("unit", "11").put("city", "Montréal")
                .put("region", "QC").put("postalCode", "H2X 1X1").put("country", "Canada");
        var dates = setup.putArray("blockedDates");
        if (blocked) dates.add(jobStart.toLocalDate().toString());
        database.update("INSERT INTO executor_profiles (account_id,profile_json) VALUES (?,?)", account, json.writeValueAsString(profile));
        database.update("""
                INSERT INTO executor_assets (account_id,kind,content_type,status,note,revision)
                VALUES (?,'identity','application/pdf','VERIFIED','',?)
                """, account, UUID.randomUUID().toString());
        return account;
    }

    private String createWorker(Client client) throws Exception {
        client.refreshCsrf();
        var registration=client.request("POST","/api/auth/register",Map.of("name","Sample worker","email",UUID.randomUUID()+"@example.test","password","test-worker-only-2026"),true);
        assertEquals(200,registration.statusCode(),registration.body());
        client.refreshCsrf();
        return json.readTree(registration.body()).path("id").asText();
    }

    private class Client {
        private final HttpClient client = HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL)).build();
        private String csrfToken;
        private String csrfHeader;

        void refreshCsrf() throws Exception {
            var session = json.readTree(request("GET", "/api/auth/session", null, false).body());
            csrfToken = session.path("csrfToken").asText();
            csrfHeader = session.path("csrfHeader").asText();
        }

        HttpResponse<String> request(String method, String path, Object body, boolean includeCsrf) throws Exception {
            var builder = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
            if (includeCsrf) builder.header(csrfHeader, csrfToken);
            if (body == null) builder.method(method, HttpRequest.BodyPublishers.noBody());
            else builder.header("Content-Type", "application/json")
                    .method(method, HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
            return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        }

        HttpResponse<byte[]> image(String path) throws Exception {
            var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).GET().build();
            return client.send(request, HttpResponse.BodyHandlers.ofByteArray());
        }
    }
}

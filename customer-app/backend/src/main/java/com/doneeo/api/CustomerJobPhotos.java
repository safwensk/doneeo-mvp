package com.doneeo.api;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.Principal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/customer/workspace/photos")
public class CustomerJobPhotos {
    private static final int MAX_PHOTOS = 3;
    private static final int MAX_REQUEST_BYTES = 3 * 1024 * 1024;
    private static final int MAX_IMAGE_BYTES = 2 * 1024 * 1024;
    private static final int MAX_NORMALIZED_SIDE = 1600;
    private static final String JPEG = "image/jpeg";
    private static final String JPEG_HEADER = "data:image/jpeg;base64,";
    private static final String PNG_HEADER = "data:image/png;base64,";
    private static final long LEASE_MILLIS = 75_000;
    private static final Map<String, String> PURPOSES = Map.of(
            "access", "Describe visible features of the carrying or access path, such as stairs, a doorway or a turn.",
            "appliance", "Describe visible appliance details relevant to the job.",
            "appliance-model", "Read the appliance model label if legible. Omit serial numbers.",
            "appliance-hookup", "Describe relevant visible appliance connections and what still needs checking.",
            "damage", "Describe visible damage to the affected item or surface.",
            "fixture", "Describe visible details of the fixture, hardware or mounting area.",
            "general", "Describe the item or area relevant to planning household work.");
    private static final Pattern PRIVATE_QUESTION = Pattern.compile(
            "(?:^|_)(?:address|location|contact|postal|postcode|phone|email|name|password|access_code|entry_code|unit_number|lockbox)(?:_|$)");
    private static final Pattern CONTACT_TEXT = Pattern.compile(
            "(?iu)\\b[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}\\b|(?:\\+?1[ .()-]*)?(?:\\(?\\d{3}\\)?[ .-]*)\\d{3}[ .-]*\\d{4}\\b|\\b[A-Z]\\d[A-Z][ \\-]?\\d[A-Z]\\d\\b");
    private static final Pattern STREET_TEXT = Pattern.compile(
            "(?iu)\\b\\d{1,6}\\s+(?:(?:rue|avenue|boulevard|chemin|place|ch|av|blvd)\\.?\\s+[\\p{L}\\d'’ -]+|[\\p{L}\\d'’ -]+\\s+(?:street|avenue|boulevard|drive|road|lane|court|st|ave|rd|blvd|dr|ln|ct)\\.?)\\b");
    private static final String SELECT = """
            SELECT p.id,p.file_name,p.content_type,p.size_bytes,p.width,p.height,p.task_id,p.question_id,p.created_at,
                a.question_id AS analysis_question_id,a.observation,a.suggested_answer,a.needs_confirmation
            FROM customer_job_photos p
            LEFT JOIN customer_job_photo_analyses a ON a.photo_id=p.id AND a.context_hash=(
                SELECT context_hash FROM customer_job_photo_analyses WHERE photo_id=p.id AND completed_at IS NOT NULL
                ORDER BY completed_at DESC,context_hash LIMIT 1
            )
            WHERE p.work_case_id=?
            """;

    public record JobPhoto(String id, String fileName, String contentType, int sizeBytes, int width,
                           int height, String taskId, String questionId, String createdAt, PhotoAnalysis analysis) {}
    public record Gallery(List<JobPhoto> photos) {}
    public record Upload(String dataUrl, String fileName, String taskId, String questionId) {}
    public record Analyze(String purpose, String questionId) {}
    public record PhotoAnalysis(String observation, String suggestedAnswer, String needsConfirmation, String questionId) {}

    private record PhotoQuestion(String id, String label, String type, List<String> options) {}
    private record AnalysisLease(long expiresAt, PhotoAnalysis result) {}

    private final JdbcTemplate database;
    private final ObjectMapper json;
    private final ExecutorAssets privateAssets;
    private final TransactionTemplate transaction;
    private final PlannerGateway planner;

    public CustomerJobPhotos(JdbcTemplate database, ObjectMapper json, ExecutorAssets privateAssets, PlannerGateway planner,
                             PlatformTransactionManager transactions) {
        this.database = database;
        this.json = json;
        this.privateAssets = privateAssets;
        this.transaction = new TransactionTemplate(transactions);
        this.planner = planner;
    }

    @GetMapping
    public ResponseEntity<Gallery> list(Principal principal, @RequestParam String caseId) {
        requireOwner(principal.getName(), caseId);
        var photos = database.query(SELECT + " ORDER BY p.created_at,p.id", CustomerJobPhotos::read, caseId);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate()).body(new Gallery(photos));
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<JobPhoto> upload(Principal principal, @RequestParam String caseId, HttpServletRequest request) {
        String account = principal.getName();
        requireOwner(account, caseId);
        Upload input = readUpload(request);
        String fileName = text(input.fileName(), "file name", 250);
        if (fileName.isEmpty() || fileName.contains("/") || fileName.contains("\\")) {
            throw bad("Choose a valid photo file name.");
        }
        String task = text(input.taskId(), "task reference", 160);
        String question = text(input.questionId(), "question reference", 160);
        byte[] original = sourcePhoto(input.dataUrl());
        String contentHash = hash(original);
        var duplicate = duplicate(caseId, task, question, contentHash);
        if (duplicate != null) return created(duplicate);

        ExecutorAssets.NormalizedPhoto normalized;
        try {
            normalized = ExecutorAssets.normalizePhoto(original, MAX_NORMALIZED_SIDE);
        } catch (IOException | IllegalArgumentException e) {
            throw bad("Choose a readable JPEG or PNG photo.");
        }
        if (normalized.content().length > MAX_IMAGE_BYTES) {
            throw bad("Choose a smaller photo up to 2 MB.");
        }
        return created(transaction.execute(status -> {
            // Acquire the write lock before checking the case limit and concurrent retries.
            if (database.update("UPDATE customer_workspaces SET updated_at=updated_at WHERE work_case_id=? AND account_id=?",
                    caseId, account) == 0) throw missing();
            var replay = duplicate(caseId, task, question, contentHash);
            if (replay != null) return replay;
            int count = database.queryForObject("SELECT COUNT(*) FROM customer_job_photos WHERE work_case_id=?",
                    Integer.class, caseId);
            if (count >= MAX_PHOTOS) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "You can add up to 3 photos to this request.");
            }
            String id = UUID.randomUUID().toString();
            String timestamp = Instant.now().toString();
            database.update("""
                    INSERT INTO customer_job_photos (id,work_case_id,file_name,content_type,size_bytes,width,height,
                        task_id,question_id,created_at,content_hash,encrypted_content) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                    """, id, caseId, fileName, JPEG, normalized.content().length, normalized.width(), normalized.height(),
                    task, question, timestamp, contentHash, privateAssets.encrypt(normalized.content()));
            return new JobPhoto(id, fileName, JPEG, normalized.content().length, normalized.width(), normalized.height(),
                    optional(task), optional(question), timestamp, null);
        }));
    }

    @GetMapping("/{id}")
    public ResponseEntity<byte[]> view(Principal principal, @RequestParam String caseId, @PathVariable String id) {
        requireOwner(principal.getName(), caseId);
        byte[] encrypted = photoBytes(caseId, id);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Disposition", "inline; filename=\"job-photo.jpg\"")
                .contentType(MediaType.IMAGE_JPEG).body(privateAssets.decrypt(encrypted));
    }

    @PostMapping(value = "/{id}/analyze", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<PhotoAnalysis> analyze(Principal principal, @RequestParam String caseId,
                                                 @PathVariable String id, @RequestBody Analyze input) {
        String account = principal.getName();
        requireOwner(account, caseId);
        String kind = text(input.purpose(), "photo purpose", 30).toLowerCase(Locale.ROOT);
        String purpose = PURPOSES.get(kind.isEmpty() ? "general" : kind);
        if (purpose == null) throw bad("Choose a valid purpose for this photo.");
        PhotoQuestion question = photoQuestion(caseId, account, text(input.questionId(), "question reference", 160));
        var payload = json.createObjectNode().put("purpose", purpose);
        if (!question.label().isBlank()) {
            payload.put("question", question.label());
            if (!question.options().isEmpty()) question.options().forEach(payload.putArray("answerOptions")::add);
        }
        String context = hash((question.id() + "\n" + payload).getBytes(StandardCharsets.UTF_8));
        String lease = UUID.randomUUID().toString();
        PhotoAnalysis cached = claimAnalysis(caseId, account, id, context, question.id(), lease);
        if (cached != null) return privateAnalysis(cached);

        try {
            byte[] bytes = privateAssets.decrypt(photoBytes(caseId, id));
            payload.put("imageDataUrl", JPEG_HEADER + Base64.getEncoder().encodeToString(bytes));
            PhotoAnalysis result = trustedAnalysis(planner.analyzePhoto(payload), question);
            int stored = database.update("""
                    UPDATE customer_job_photo_analyses SET completed_at=?,observation=?,suggested_answer=?,needs_confirmation=?
                    WHERE photo_id=? AND context_hash=? AND lease_id=?
                    """, Instant.now().toEpochMilli(), result.observation(), result.suggestedAnswer(),
                    result.needsConfirmation(), id, context, lease);
            if (stored == 0) throw missing();
            return privateAnalysis(result);
        } catch (RuntimeException failure) {
            try {
                database.update("""
                        DELETE FROM customer_job_photo_analyses
                        WHERE photo_id=? AND context_hash=? AND lease_id=? AND completed_at IS NULL
                        """, id, context, lease);
            } catch (RuntimeException storageFailure) {
                failure.addSuppressed(storageFailure);
            }
            throw failure;
        }
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(Principal principal, @RequestParam String caseId, @PathVariable String id) {
        requireOwner(principal.getName(), caseId);
        if (database.update("DELETE FROM customer_job_photos WHERE id=? AND work_case_id=?", id, caseId) == 0) throw missing();
        return ResponseEntity.noContent().build();
    }

    private void requireOwner(String account, String caseId) {
        if (caseId.isBlank() || caseId.length() > 100 || database.query("""
                SELECT work_case_id FROM customer_workspaces WHERE work_case_id=? AND account_id=?
                """, (row, index) -> row.getString(1), caseId, account).isEmpty()) throw missing();
    }

    private byte[] photoBytes(String caseId, String id) {
        return database.query("SELECT encrypted_content FROM customer_job_photos WHERE id=? AND work_case_id=?",
                (row, index) -> row.getBytes(1), id, caseId).stream().findFirst().orElseThrow(CustomerJobPhotos::missing);
    }

    private PhotoAnalysis claimAnalysis(String caseId, String account, String id, String context, String question, String lease) {
        return transaction.execute(status -> {
            // Hold the case write lock only while claiming the receipt, never during a model call.
            if (database.update("UPDATE customer_workspaces SET updated_at=updated_at WHERE work_case_id=? AND account_id=?",
                    caseId, account) == 0 || database.query("SELECT id FROM customer_job_photos WHERE id=? AND work_case_id=?",
                    (row, index) -> row.getString(1), id, caseId).isEmpty()) throw missing();
            var prior = database.query("""
                    SELECT question_id AS analysis_question_id,lease_expires_at,observation,suggested_answer,needs_confirmation
                    FROM customer_job_photo_analyses WHERE photo_id=? AND context_hash=?
                    """, (row, index) -> new AnalysisLease(row.getLong("lease_expires_at"), readAnalysis(row)), id, context)
                    .stream().findFirst().orElse(null);
            long now = Instant.now().toEpochMilli();
            if (prior == null) {
                database.update("""
                        INSERT INTO customer_job_photo_analyses(photo_id,context_hash,question_id,lease_id,lease_expires_at)
                        VALUES (?,?,?,?,?)
                        """, id, context, question, lease, now + LEASE_MILLIS);
                return null;
            }
            if (prior.result() != null) return prior.result();
            if (prior.expiresAt() > now) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Doneeo is already reviewing this photo. Try again shortly.");
            }
            database.update("""
                    UPDATE customer_job_photo_analyses SET lease_id=?,lease_expires_at=? WHERE photo_id=? AND context_hash=?
                    """, lease, now + LEASE_MILLIS, id, context);
            return null;
        });
    }

    private PhotoQuestion photoQuestion(String caseId, String account, String id) {
        if (id.isEmpty()) return new PhotoQuestion("", "", "", List.of());
        String stored = database.query("SELECT planner_result FROM customer_workspaces WHERE work_case_id=? AND account_id=?",
                (row, index) -> row.getString(1), caseId, account).stream().findFirst().orElseThrow(CustomerJobPhotos::missing);
        JsonNode analysis = json.readTree(stored).path("analysis");
        for (String collection : List.of("questions", "answeredQuestions")) {
            for (JsonNode question : analysis.path(collection)) {
                if (!id.equals(question.path("id").asText())) continue;
                String type = question.path("type").asText("");
                if (PRIVATE_QUESTION.matcher(id.toLowerCase(Locale.ROOT)).find()
                        || !List.of("text", "choice").contains(type)) {
                    return new PhotoQuestion(id, "", "", List.of());
                }
                String label = safeQuestionText(question.path("label").asText(), analysis, 300);
                var options = new ArrayList<String>();
                if (type.equals("choice")) {
                    for (JsonNode option : question.path("options")) {
                        if (options.size() == 10) break;
                        String value = option.asText();
                        if (!value.isBlank() && value.equals(safeQuestionText(value, analysis, 120))) options.add(value);
                    }
                }
                return new PhotoQuestion(id, label, type, List.copyOf(options));
            }
        }
        throw new ResponseStatusException(HttpStatus.CONFLICT, "That planning question has changed. Review the photo on its own or choose the current question.");
    }

    private static String safeQuestionText(String value, JsonNode analysis, int length) {
        String cleaned = limitedText(value, length);
        for (JsonNode stop : analysis.path("routeNodes")) {
            for (String field : List.of("location", "address")) {
                String privateLocation = stop.path(field).asText("").strip();
                if (privateLocation.length() > 4) {
                    cleaned = cleaned.replaceAll("(?iu)" + Pattern.quote(privateLocation), "the job location");
                }
            }
        }
        return limitedText(STREET_TEXT.matcher(CONTACT_TEXT.matcher(cleaned).replaceAll("[private detail]")).replaceAll("the job location"), length);
    }

    private static PhotoAnalysis trustedAnalysis(JsonNode response, PhotoQuestion question) {
        if (!response.path("observation").isTextual() || !response.path("suggestedAnswer").isTextual()
                || !response.path("needsConfirmation").isTextual()) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Doneeo could not read the photo result. You can describe what it shows instead.");
        }
        String observation = limitedText(response.path("observation").asText(), 650);
        String confirmation = limitedText(response.path("needsConfirmation").asText(), 400);
        String answer = limitedText(response.path("suggestedAnswer").asText(), 300);
        if (question.label().isBlank() || question.type().equals("choice") && !question.options().contains(answer)) answer = "";
        return new PhotoAnalysis(observation, answer, confirmation, optional(question.id()));
    }

    private static String limitedText(String value, int max) {
        String cleaned = value.replaceAll("[\\p{Cntrl}\\s]+", " ").strip();
        return cleaned.length() <= max ? cleaned : cleaned.substring(0, max).stripTrailing();
    }

    private static ResponseEntity<PhotoAnalysis> privateAnalysis(PhotoAnalysis analysis) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate()).body(analysis);
    }

    private JobPhoto duplicate(String caseId, String task, String question, String hash) {
        return database.query(SELECT + " AND p.task_id=? AND p.question_id=? AND p.content_hash=?",
                CustomerJobPhotos::read, caseId, task, question, hash).stream().findFirst().orElse(null);
    }

    private static JobPhoto read(ResultSet row, int index) throws SQLException {
        return new JobPhoto(row.getString("id"), row.getString("file_name"), row.getString("content_type"),
                row.getInt("size_bytes"), row.getInt("width"), row.getInt("height"),
                optional(row.getString("task_id")), optional(row.getString("question_id")), row.getString("created_at"), readAnalysis(row));
    }

    private static PhotoAnalysis readAnalysis(ResultSet row) throws SQLException {
        String observation = row.getString("observation");
        if (observation == null) return null;
        return new PhotoAnalysis(observation, row.getString("suggested_answer"), row.getString("needs_confirmation"),
                optional(row.getString("analysis_question_id")));
    }

    private Upload readUpload(HttpServletRequest request) {
        try {
            byte[] jsonBytes = request.getInputStream().readNBytes(MAX_REQUEST_BYTES + 1);
            if (jsonBytes.length > MAX_REQUEST_BYTES) throw tooLarge();
            Upload upload = json.readValue(jsonBytes, Upload.class);
            if (upload != null) return upload;
        } catch (IOException | JacksonException e) {
            throw bad("Choose a JPEG or PNG photo to upload.");
        }
        throw bad("Choose a JPEG or PNG photo to upload.");
    }

    private static byte[] sourcePhoto(String dataUrl) {
        String header = dataUrl != null && dataUrl.startsWith(JPEG_HEADER) ? JPEG_HEADER : PNG_HEADER;
        if (dataUrl == null || !dataUrl.startsWith(header)) throw bad("Choose a JPEG or PNG photo.");
        byte[] bytes = ExecutorAssets.decode(dataUrl.substring(header.length()));
        String expected = header.equals(JPEG_HEADER) ? JPEG : "image/png";
        if (!expected.equals(ExecutorAssets.contentType(bytes))) throw bad("Choose a JPEG or PNG photo.");
        return bytes;
    }

    private static String hash(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String text(String value, String field, int max) {
        if (value == null) return "";
        String trimmed = value.strip();
        if (trimmed.length() > max || trimmed.chars().anyMatch(Character::isISOControl)) {
            throw bad("Enter a valid " + field + ".");
        }
        return trimmed;
    }

    private static String optional(String value) { return value.isEmpty() ? null : value; }

    private static ResponseEntity<JobPhoto> created(JobPhoto photo) {
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore().cachePrivate()).body(photo);
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Photo or work request not found.");
    }

    private static ResponseStatusException tooLarge() {
        return new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Choose a photo up to 2 MB.");
    }
}

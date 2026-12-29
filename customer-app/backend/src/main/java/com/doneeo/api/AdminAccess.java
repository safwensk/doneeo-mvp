package com.doneeo.api;

import java.io.Console;
import java.nio.CharBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class AdminAccess {
    static final String AUTHORITY = "ROLE_ADMIN";
    static final int PASSWORD_COST = 12;
    private static final Pattern EMAIL = Pattern.compile("[^\\s@]+@[^\\s@]+\\.[^\\s@]+");
    private static final Pattern HASH = Pattern.compile("\\$2[aby]\\$(?:1[0-6])\\$[./A-Za-z0-9]{53}");

    public record Credentials(String email, String password) {}

    private final PasswordEncoder passwords;
    private final SecurityContextRepository contexts;
    private final String email;
    private final String passwordHash;

    public AdminAccess(PasswordEncoder passwords, SecurityContextRepository contexts,
                       @Value("${DONEEO_ADMIN_EMAIL:}") String email,
                       @Value("${DONEEO_ADMIN_PASSWORD_HASH:}") String passwordHash) {
        this.passwords = passwords;
        this.contexts = contexts;
        this.email = normalizeEmail(email);
        this.passwordHash = passwordHash.strip();
    }

    static boolean isAdmin(Authentication authentication) {
        return authentication != null && authentication.getAuthorities().stream()
                .anyMatch(authority -> AUTHORITY.equals(authority.getAuthority()));
    }

    @PostMapping("/api/admin/login")
    public Map<String, Boolean> login(@RequestBody Credentials credentials,
                                      HttpServletRequest request, HttpServletResponse response) {
        if (email.length() > 254 || !EMAIL.matcher(email).matches() || !HASH.matcher(passwordHash).matches()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Administrator sign-in is awaiting server configuration.");
        }
        String password = credentials.password();
        boolean validPassword = password != null && password.length() <= 72
                && password.getBytes(StandardCharsets.UTF_8).length <= 72
                && passwords.matches(password, passwordHash);
        if (!validPassword || !email.equals(normalizeEmail(credentials.email()))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Administrator email or password is incorrect.");
        }

        // Start the privileged session with fresh session and CSRF state.
        var previous = request.getSession(false);
        if (previous != null) previous.invalidate();
        request.getSession(true);
        var authentication = UsernamePasswordAuthenticationToken.authenticated(
                email, null, List.of(new SimpleGrantedAuthority(AUTHORITY)));
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        contexts.saveContext(context, request, response);
        return Map.of("admin", true);
    }

    private static String normalizeEmail(String value) {
        return value == null ? "" : value.strip().toLowerCase(Locale.ROOT);
    }

    static int printPasswordHash(Console console) {
        if (console == null) {
            System.err.println("Run the password setup in an interactive terminal.");
            return 1;
        }
        char[] password = console.readPassword("New administrator password: ");
        if (password == null) return 1;
        char[] confirmed = null;
        try {
            if (password.length < 16 || StandardCharsets.UTF_8.encode(CharBuffer.wrap(password)).remaining() > 72) {
                console.writer().println("Use at least 16 characters, up to 72 UTF-8 bytes.");
                return 1;
            }
            confirmed = console.readPassword("Confirm administrator password: ");
            if (!Arrays.equals(password, confirmed)) {
                console.writer().println("The passwords did not match.");
                return 1;
            }
            console.writer().println(new BCryptPasswordEncoder(PASSWORD_COST).encode(CharBuffer.wrap(password)));
            return 0;
        } finally {
            Arrays.fill(password, '\0');
            if (confirmed != null) Arrays.fill(confirmed, '\0');
        }
    }
}

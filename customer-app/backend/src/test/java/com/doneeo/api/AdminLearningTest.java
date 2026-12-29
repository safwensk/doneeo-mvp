package com.doneeo.api;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import javax.net.ssl.SSLSession;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(AdminLearning.class)
@Import({CustomerSecurity.class, AdminLearningTest.Fixture.class})
class AdminLearningTest {
    private static final String TOKEN = UUID.randomUUID().toString();
    private static final String ENDPOINT = "/api/admin/learning";
    private static final String BASE_URL = "http://localhost:5174";
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired StubGateway planner;

    @Test
    void onlyStaffWithCsrfCanForwardActionsAndUseThePrivateTransport() throws Exception {
        var anonymous = new MockHttpSession();
        var customer = session("ROLE_CUSTOMER");
        var staff = session("ROLE_ADMIN");
        var staffCsrf = csrf(staff);

        mvc.perform(post(ENDPOINT).session(anonymous).header("X-CSRF-TOKEN", csrf(anonymous))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"list\"}")).andExpect(status().isUnauthorized());
        mvc.perform(post(ENDPOINT).session(customer).header("X-CSRF-TOKEN", csrf(customer))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"review\"}")).andExpect(status().isForbidden());
        mvc.perform(post(ENDPOINT).session(staff)
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"list\"}")).andExpect(status().isForbidden());
        mvc.perform(post(ENDPOINT).session(staff).header("X-CSRF-TOKEN", staffCsrf)
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"publish\"}")).andExpect(status().isBadRequest());
        assertNull(planner.sent, "Unauthorized or unsupported requests must never reach the planner");

        var response = mvc.perform(post(ENDPOINT).session(staff).header("X-CSRF-TOKEN", staffCsrf)
                .header("X-Doneeo-Planner-Token", "client-value")
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"list\"}")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn().getResponse();
        assertFalse(response.getContentAsString().contains(TOKEN));
        assertEquals(URI.create(BASE_URL + "/api/internal/learning"), planner.sent.uri());
        assertEquals("POST", planner.sent.method());
        assertEquals(Optional.of(TOKEN), planner.sent.headers().firstValue("X-Doneeo-Planner-Token"));

        planner.call("/api/operations", json.createObjectNode().put("action", "quote_work_order"));
        assertTrue(planner.sent.headers().firstValue("X-Doneeo-Planner-Token").isEmpty());
    }

    @Test
    void missingInternalTokenFailsClosed() {
        var gateway = new PlannerGateway(BASE_URL, json, "");
        assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> gateway.learning(json.createObjectNode().put("action", "list")));
    }

    private String csrf(MockHttpSession session) throws Exception {
        return json.readTree(mvc.perform(get("/api/health").session(session))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("token").asText();
    }

    private MockHttpSession session(String authority) {
        var session = new MockHttpSession();
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                "tester@example.test", null, AuthorityUtils.createAuthorityList(authority)));
        session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, context);
        return session;
    }

    @RestController
    static class SessionEndpoint {
        @GetMapping("/api/health")
        Map<String, String> session(CsrfToken csrf) {
            return Map.of("token", csrf.getToken());
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    @EnableWebSecurity
    static class Fixture {
        @Bean
        SessionEndpoint sessionEndpoint() {
            return new SessionEndpoint();
        }

        @Bean
        StubGateway plannerGateway(ObjectMapper json) {
            return new StubGateway(json);
        }
    }

    private static class StubGateway extends PlannerGateway {
        HttpRequest sent;

        StubGateway(ObjectMapper json) {
            super(BASE_URL, json, TOKEN);
        }

        @Override
        HttpResponse<String> send(HttpRequest request) {
            sent = request;
            return new Reply(request);
        }
    }

    private record Reply(HttpRequest request) implements HttpResponse<String> {
        public int statusCode() { return 200; }
        public Optional<HttpResponse<String>> previousResponse() { return Optional.empty(); }
        public HttpHeaders headers() { return HttpHeaders.of(Map.of(), (name, value) -> true); }
        public String body() { return "{\"ok\":true}"; }
        public Optional<SSLSession> sslSession() { return Optional.empty(); }
        public URI uri() { return request.uri(); }
        public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }
    }
}

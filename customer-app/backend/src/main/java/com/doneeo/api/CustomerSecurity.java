package com.doneeo.api;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;

@Configuration
public class CustomerSecurity {
    @Bean
    SecurityContextRepository securityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(AdminAccess.PASSWORD_COST);
    }

    @Bean
    SecurityFilterChain customerFilterChain(
            HttpSecurity http, SecurityContextRepository repository) throws Exception {
        return http
                .csrf(Customizer.withDefaults())
                .securityContext(context -> context.securityContextRepository(repository))
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers("/api/health", "/api/auth/session",
                                "/api/auth/login", "/api/auth/register", "/error").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/admin/login").permitAll()
                        .requestMatchers("/api/admin", "/api/admin/**").hasAuthority(AdminAccess.AUTHORITY)
                        .anyRequest().hasRole("CUSTOMER"))
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, exception) -> {
                            response.setStatus(401);
                            response.setContentType("application/json");
                            response.getWriter().write("{\"error\":\"Please log in to continue your request.\"}");
                        })
                        .accessDeniedHandler((request, response, exception) -> {
                            response.setStatus(403);
                            response.setContentType("application/json");
                            String path = request.getRequestURI().substring(request.getContextPath().length());
                            String message = path.equals("/api/admin") || path.startsWith("/api/admin/")
                                    ? "Administrator access or a fresh sign-in is required."
                                    : "Refresh the page and try again.";
                            response.getWriter().write("{\"error\":\"" + message + "\"}");
                        }))
                .logout(logout -> logout
                        .logoutUrl("/api/auth/logout")
                        .logoutSuccessHandler((request, response, authentication) ->
                                response.setStatus(204)))
                .build();
    }
}

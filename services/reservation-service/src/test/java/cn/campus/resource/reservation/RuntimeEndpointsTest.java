package cn.campus.resource.reservation;

import static org.assertj.core.api.Assertions.assertThat;

import cn.campus.resource.testing.DatabaseTestSupport;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.info.BuildProperties;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "CAMPUS_CORS_ORIGINS=https://member1.example.edu,https://member1-alt.example.edu")
class RuntimeEndpointsTest {
    @Container
    private static final PostgreSQLContainer<?> DATABASE = DatabaseTestSupport.newContainer();

    @DynamicPropertySource
    static void databaseProperties(DynamicPropertyRegistry properties) {
        DatabaseTestSupport.register(properties, DATABASE, "reservation");
    }

    @Autowired
    private DataSource dataSource;

    @Autowired
    private Flyway flyway;

    @Autowired
    private TestRestTemplate http;

    @Autowired
    private BuildProperties build;

    @Test
    void migratesItsSchemaAndEnforcesDatabaseOwnership() throws SQLException {
        DatabaseTestSupport.assertMigratedAndIsolated(dataSource, flyway, DATABASE, "reservation");
    }

    @Test
    void exposesHealthWithoutLeakingDetails() {
        var response = http.getForEntity("/actuator/health", Map.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).containsExactlyEntriesOf(Map.of("status", "UP"));
    }

    @Test
    void exposesFlatMetadataFromTheActualBuild() {
        var response = http.getForEntity("/actuator/info", Map.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).containsExactlyInAnyOrderEntriesOf(Map.of(
                "service", "reservation-service",
                "version", build.getVersion(),
                "gitCommit", build.get("gitCommit"),
                "buildTime", build.getTime().toString()));
        assertThat(build.get("gitCommit")).matches("[0-9a-f]{40}([0-9a-f]{24})?(-dirty)?");
        assertThat(Instant.parse((String) response.getBody().get("buildTime")))
                .isBeforeOrEqualTo(Instant.now());
    }

    @Test
    void deniesUnimplementedAndSensitivePaths() {
        for (String path : new String[] {"/actuator/env", "/actuator", "/api/v1/users",
                "/login", "/actuator/health/liveness"}) {
            assertThat(http.getForEntity(path, String.class).getStatusCode())
                    .as(path).isEqualTo(HttpStatus.FORBIDDEN);
        }
        assertThat(http.getForEntity("/internal/v1/room-blocks", String.class).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void allowsConfiguredCloudOriginsAndRejectsOriginsOutsideTheEnvironmentAllowlist() throws Exception {
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build()) {
            for (String origin : new String[] {"https://member1.example.edu", "https://member1-alt.example.edu",
                    "https://unlisted.example.edu", "http://localhost:5173"}) {
                var request = HttpRequest.newBuilder(URI.create(http.getRootUri() + "/api/v1/reservations"))
                        .timeout(Duration.ofSeconds(5))
                        .header("Origin", origin)
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "Authorization,Content-Type")
                        .method("OPTIONS", HttpRequest.BodyPublishers.noBody()).build();
                var response = client.send(request, HttpResponse.BodyHandlers.ofString());
                if (origin.equals("https://member1.example.edu") || origin.equals("https://member1-alt.example.edu")) {
                    assertThat(response.statusCode()).as(origin).isEqualTo(200);
                    assertThat(response.headers().firstValue("Access-Control-Allow-Origin")).contains(origin);
                    assertThat(response.headers().firstValue("Access-Control-Allow-Methods").orElseThrow())
                            .contains("POST");
                    assertThat(response.headers().firstValue("Access-Control-Allow-Credentials")).isEmpty();
                } else {
                    assertThat(response.statusCode()).as(origin).isEqualTo(403);
                    assertThat(response.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();
                }
            }
        }
    }

    @Test
    void doesNotAllowWritesToPublicReadOnlyEndpoints() {
        assertThat(http.postForEntity("/actuator/info", Map.of(), String.class).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(http.postForEntity("/actuator/health", Map.of(), String.class).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }
}

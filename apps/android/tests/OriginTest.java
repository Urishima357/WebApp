package id.garasihobby.gaby;

/** Stand-alone JVM regression tests; no Android runtime or live endpoint is required. */
public final class OriginTest {
    private static int checks;

    public static void main(String[] args) {
        AppOrigin app = AppOrigin.parse("https://garage.example.test/");
        check(app != null);
        check("https://garage.example.test".equals(app.target()));
        check(app.allows("https://garage.example.test/pilot/api/work-orders?page=2"));
        check(app.allows("HTTPS://GARAGE.EXAMPLE.TEST:443/#/bengkel"));
        check(app.allows("https://garage.example.test:0443"));

        for (String unrelated : new String[] {
                null, "", "https://", "https:///garage.example.test", "//garage.example.test",
                "http://garage.example.test", "https://garage.example.test:8443",
                "https://www.garage.example.test", "https://garage.example.test.example.net",
                "https://garage.example.test@other.test", "https://other.test@garage.example.test",
                "https://garage.example.test%40other.test", "https://garage.example.test\\@other.test",
                "https://garage.example.test:", "https://garage.example.test:0", "https://garage.example.test:-1",
                "https://garage.example.test:65536", "https://gar age.example.test", "https://garage.example.test\n",
                "data:text/html,print()", "file:///data/local/test.jpg", "intent://garage.example.test",
                "javascript:void(0)", "blob:https://garage.example.test/123"
        }) {
            check(!app.allows(unrelated));
        }

        AppOrigin explicit = AppOrigin.parse("https://garage.example.test:8443/path");
        check(explicit != null);
        check("https://garage.example.test:8443".equals(explicit.target()));
        check(explicit.allows("https://GARAGE.example.test:8443/next"));
        check(!explicit.allows("https://garage.example.test:443"));

        AppOrigin ipv6 = AppOrigin.parse("https://[2001:db8::1]:8443/");
        check(ipv6 != null && "https://[2001:db8::1]:8443".equals(ipv6.target()));
        check(!ipv6.allows("https://[2001:db8::2]:8443/"));
        check(AppOrigin.parse("https://user:secret@garage.example.test/") == null);
        check(AppOrigin.parse("http://garage.example.test/") == null);
        check(AppOrigin.parse("https://garage.example.test:70000/") == null);

        System.out.printf("Origin policy: %d checks passed%n", checks);
    }

    private static void check(boolean condition) {
        checks++;
        if (!condition) {
            throw new AssertionError("Origin check failed: " + checks);
        }
    }
}

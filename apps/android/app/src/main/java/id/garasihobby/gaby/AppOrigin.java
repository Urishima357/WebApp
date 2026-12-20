package id.garasihobby.gaby;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** The one HTTPS origin allowed inside the shell. */
final class AppOrigin {
    private static final int HTTPS_PORT = 443;

    private final String host;
    private final int port;

    private AppOrigin(String host, int port) {
        this.host = host;
        this.port = port;
    }

    static AppOrigin parse(String url) {
        if (url == null) {
            return null;
        }
        try {
            URI uri = new URI(url);
            String host = uri.getHost();
            String authority = uri.getRawAuthority();
            int port = uri.getPort();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null
                    || uri.getRawUserInfo() != null || authority.endsWith(":")
                    || port == 0 || port > 65535) {
                return null;
            }
            // Retain an explicit non-default port in the origin itself. User-info and ambiguous
            // authorities are not needed for the web application and never belong in its URL.
            return new AppOrigin(host.toLowerCase(Locale.ROOT), port == -1 ? HTTPS_PORT : port);
        } catch (URISyntaxException invalid) {
            return null;
        }
    }

    boolean allows(String url) {
        AppOrigin other = parse(url);
        return other != null && host.equals(other.host) && port == other.port;
    }

    String target() {
        return "https://" + host + (port == HTTPS_PORT ? "" : ":" + port);
    }
}

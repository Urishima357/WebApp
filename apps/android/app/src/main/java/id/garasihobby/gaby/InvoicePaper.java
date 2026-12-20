package id.garasihobby.gaby;

import android.text.TextUtils;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Only plain text from the selected receipt is allowed in this short-lived A4 document. */
final class InvoicePaper {
    private InvoicePaper() {}

    static String render(String payload) throws JSONException {
        if (payload == null || payload.length() > 64000) throw new JSONException("Invalid invoice");
        JSONObject data = new JSONObject(payload);
        JSONArray meta = data.getJSONArray("meta");
        JSONArray rows = data.getJSONArray("rows");
        JSONArray totals = data.getJSONArray("totals");
        if (meta.length() != 2 || rows.length() < 1 || rows.length() > 50 || totals.length() < 2 || totals.length() > 6) {
            throw new JSONException("Incomplete invoice");
        }
        StringBuilder html = new StringBuilder("""
                <!doctype html><html lang="id"><head><meta charset="utf-8">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
                <title>Nota servis</title><style>
                @page { size: A4; margin: 16mm; }
                body { font: 11pt/1.45 sans-serif; color: #111; background: white; overflow-wrap: anywhere; }
                h1 { font-size: 18pt; } table { width:100%; border-collapse:collapse; }
                th,td { text-align:right; padding:6pt 3pt; border-bottom:1px solid #bbb; white-space:nowrap; }
                th:first-child,td:first-child { text-align:left; white-space:normal; }
                tr { break-inside:avoid; } thead { display:table-header-group; }
                .totals { margin-top: 12pt; break-inside:avoid; } .totals tr:first-child { font-weight:bold; }
                .totals td { white-space:normal; } .totals td:first-child { width:35%; }
                </style></head><body><h1>""");
        html.append(escape(data.getString("title"))).append("</h1>");
        for (int i = 0; i < meta.length(); i++) html.append("<p>").append(escape(meta.getString(i))).append("</p>");
        html.append("<table><thead>");
        appendRow(html, data.getJSONArray("columns"), 4, "th");
        html.append("</thead><tbody>");
        for (int i = 0; i < rows.length(); i++) appendRow(html, rows.getJSONArray(i), 4, "td");
        html.append("</tbody></table><table class=\"totals\"><tbody>");
        for (int i = 0; i < totals.length(); i++) appendRow(html, totals.getJSONArray(i), 2, "td");
        return html.append("</tbody></table></body></html>").toString();
    }

    private static void appendRow(StringBuilder html, JSONArray cells, int count, String tag) throws JSONException {
        if (cells.length() != count) throw new JSONException("Invalid column count");
        html.append("<tr>");
        for (int i = 0; i < count; i++) {
            html.append('<').append(tag).append('>').append(escape(cells.getString(i)))
                    .append("</").append(tag).append('>');
        }
        html.append("</tr>");
    }

    private static String escape(String value) throws JSONException {
        if (value.length() > 1024) throw new JSONException("Invalid cell");
        return TextUtils.htmlEncode(value);
    }
}
